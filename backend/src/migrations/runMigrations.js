import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { pool } from "../config/db.js";
import { logger } from "../utils/logger.js";
import { loadMigrationCatalog, migrationError, validateMigrationHistory } from "./migrationCatalog.js";
import { isCompatibleLegacyColumn } from "./legacyCompatibility.js";

const MIGRATIONS_TABLE = "schema_migrations";

const DEFAULT_MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "sql", "migrations");
const LEDGER_COLUMNS = {
  checksum: "CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL",
  status: "VARCHAR(16) NOT NULL DEFAULT 'applied'",
  failed_statement: "INT UNSIGNED NULL",
};

async function ensureMigrationsTable(connection) {
  await connection.query(
    `CREATE TABLE IF NOT EXISTS ${MIGRATIONS_TABLE} (
      id INT AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(255) NOT NULL UNIQUE,
      applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      checksum ${LEDGER_COLUMNS.checksum},
      status ${LEDGER_COLUMNS.status},
      failed_statement ${LEDGER_COLUMNS.failed_statement}
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  );
  const [columns] = await connection.query(`SHOW COLUMNS FROM ${MIGRATIONS_TABLE}`);
  const existing = new Set(columns.map((column) => column.Field));
  for (const [name, definition] of Object.entries(LEDGER_COLUMNS)) {
    if (!existing.has(name)) await connection.query(`ALTER TABLE ${MIGRATIONS_TABLE} ADD COLUMN ${name} ${definition}`);
  }
}

async function applyMigration(connection, migration) {
  const { name, checksum, statements } = migration;
  // Persist before DDL: a crash must leave a marker that prevents unsafe replay.
  try {
    await connection.query(`INSERT INTO ${MIGRATIONS_TABLE} (name, checksum, status) VALUES (?, ?, 'running')`, [name, checksum]);
    await connection.commit();
  } catch (cause) {
    throw Object.assign(migrationError("MIGRATION_JOURNAL_FAILED", `Could not confirm the running marker for ${name}; no script statements were executed`, cause), { discardConnection: true });
  }
  let statementIndex = 0;
  try {
    logger.info(`Applying migration ${name}`);
    await connection.beginTransaction();
    for (const statement of statements) {
      statementIndex += 1;
      try {
        await connection.query(statement);
      } catch (error) {
        if (!await isCompatibleLegacyColumn(connection, migration, statement, error)) throw error;
        logger.warn(`Verified existing legacy column in ${name}`, { statement: statementIndex });
      }
    }
    await connection.query(`UPDATE ${MIGRATIONS_TABLE} SET status = 'applied', applied_at = CURRENT_TIMESTAMP, failed_statement = NULL WHERE name = ?`, [name]);
    await connection.commit();
  } catch (cause) {
    const error = migrationError("MIGRATION_EXECUTION_FAILED",
      `Migration ${name} failed at statement ${statementIndex} (${cause.code || "unknown error"}). Earlier DDL may remain; manual recovery is required.`, cause);
    try { await connection.rollback(); }
    catch {
      // A later journal COMMIT must never commit unrolled-back application data.
      error.discardConnection = true;
      logger.error(`Rollback could not be confirmed for ${name}; retaining its running marker`);
      throw error;
    }
    try {
      await connection.query(`UPDATE ${MIGRATIONS_TABLE} SET status = 'failed', failed_statement = ? WHERE name = ?`, [statementIndex || null, name]);
      await connection.commit();
    } catch {
      error.discardConnection = true;
      logger.error(`Failure journal could not be updated for ${name}; inspect its running marker`);
    }
    throw error;
  }
}

export async function runMigrations({
  connection: suppliedConnection,
  migrationsDir = DEFAULT_MIGRATIONS_DIR,
  lockTimeoutSeconds = 30,
  adoptLegacyChecksums = false,
} = {}) {
  if (!Number.isInteger(lockTimeoutSeconds) || lockTimeoutSeconds < 0 || lockTimeoutSeconds > 3600) {
    throw new Error("Migration lock timeout must be an integer between 0 and 3600 seconds");
  }
  if (typeof adoptLegacyChecksums !== "boolean") throw new Error("adoptLegacyChecksums must be a boolean");
  const migrations = await loadMigrationCatalog(migrationsDir);
  const connection = suppliedConnection || await pool.getConnection();
  let lockName;
  let failure;
  const appliedNow = [];
  let destroyed = false;
  try {
    const [[{ db }]] = await connection.query("SELECT DATABASE() AS db");
    if (!db) throw migrationError("MIGRATION_DATABASE_REQUIRED", "Select a database before running migrations");
    const name = `bc:migrate:${createHash("sha256").update(db.toLowerCase()).digest("hex").slice(0, 48)}`;
    const [[{ acquired }]] = await connection.query("SELECT GET_LOCK(?, ?) AS acquired", [name, lockTimeoutSeconds]);
    if (acquired !== 1) throw migrationError("MIGRATION_LOCK_UNAVAILABLE", "Could not acquire the migration lock; no migrations were executed");
    lockName = name;
    await ensureMigrationsTable(connection);
    const [rows] = await connection.query(`SELECT name, checksum, status, failed_statement FROM ${MIGRATIONS_TABLE} ORDER BY name ASC`);
    const legacy = validateMigrationHistory(rows, migrations, adoptLegacyChecksums);
    if (adoptLegacyChecksums) {
      await connection.beginTransaction();
      try {
        for (const migration of legacy) {
          await connection.query(`UPDATE ${MIGRATIONS_TABLE} SET checksum = ? WHERE name = ? AND checksum IS NULL AND status = 'applied'`, [migration.checksum, migration.name]);
        }
        await connection.commit();
      } catch (error) {
        try { await connection.rollback(); } catch { error.discardConnection = true; }
        throw error;
      }
      logger.warn("Legacy checksum adoption completed; pending migrations were not executed", { count: legacy.length });
    } else {
      const applied = new Set(rows.map((row) => row.name));
      for (const migration of migrations.values()) {
        if (applied.has(migration.name)) continue;
        await applyMigration(connection, migration);
        appliedNow.push(migration.name);
      }
    }
  } catch (error) {
    failure = error;
    if (error.discardConnection) {
      connection.destroy();
      destroyed = true;
    }
  }
  try {
    if (lockName && !destroyed) {
      const [[{ released }]] = await connection.query("SELECT RELEASE_LOCK(?) AS released", [lockName]);
      if (released !== 1) throw new Error("Lock release was not confirmed");
    }
  } catch (cause) {
    // Preserve the original failure and never pool a possibly locked connection.
    destroyed = true;
    connection.destroy();
    failure ||= migrationError("MIGRATION_LOCK_RELEASE_FAILED", "Migration lock release failed; connection was destroyed", cause);
    logger.error("Migration lock release failed; connection was destroyed");
  } finally {
    if (!suppliedConnection && !destroyed) connection.release();
  }
  if (failure) throw failure;
  return appliedNow;
}
