import { after, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, cp, appendFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { pool } from "../../src/config/db.js";
import { runMigrations } from "../../src/migrations/runMigrations.js";
import { resetTestDatabase } from "../helpers/testDatabase.js";

const directories = [];
async function fixtureCatalog(sql) {
  const directory = await mkdtemp(join(tmpdir(), "bc-migration-integration-"));
  directories.push(directory);
  await cp(fileURLToPath(new URL("../../sql/migrations/", import.meta.url)), directory, { recursive: true });
  await writeFile(join(directory, "900_migration_probe.sql"), sql);
  return directory;
}

after(async () => {
  await pool.end();
  for (const directory of directories) await rm(directory, { recursive: true, force: true });
});

describe("MySQL migration safety", { skip: process.env.RUN_INTEGRATION_TESTS !== "true" }, () => {
  // The reset helper verifies the explicitly selected, disposable database before DDL.
  beforeEach(async () => { await resetTestDatabase(); });

  test("baseline compatibility applies every file once with a checksum", async () => {
    assert.deepEqual(await runMigrations(), []);
    const [rows] = await pool.query("SELECT checksum, status FROM schema_migrations");
    assert.ok(rows.length > 0);
    for (const row of rows) {
      assert.match(row.checksum, /^[a-f0-9]{64}$/);
      assert.equal(row.status, "applied");
    }
  });

  test("a second physical connection cannot run while the database lock is held", async () => {
    const holder = await pool.getConnection();
    let lock;
    try {
      const [[{ db }]] = await holder.query("SELECT DATABASE() AS db");
      lock = `bc:migrate:${createHash("sha256").update(db.toLowerCase()).digest("hex").slice(0, 48)}`;
      const [[{ acquired }]] = await holder.query("SELECT GET_LOCK(?, 0) AS acquired", [lock]);
      assert.equal(acquired, 1);
      await assert.rejects(runMigrations({ lockTimeoutSeconds: 0 }), { code: "MIGRATION_LOCK_UNAVAILABLE" });
    } finally {
      if (lock) await holder.query("SELECT RELEASE_LOCK(?)", [lock]);
      holder.release();
    }
    assert.deepEqual(await runMigrations({ lockTimeoutSeconds: 0 }), []);
  });

  test("a failed DDL script is recorded and never automatically replayed", async () => {
    const migrationsDir = await fixtureCatalog(`
      CREATE TABLE migration_probe (id INT PRIMARY KEY);
      INSERT INTO migration_probe (id) VALUES (1);
      INSERT INTO migration_probe_missing (id) VALUES (2);
    `);
    await assert.rejects(runMigrations({ migrationsDir }), { code: "MIGRATION_EXECUTION_FAILED" });
    const [[row]] = await pool.query("SELECT status, failed_statement FROM schema_migrations WHERE name = '900_migration_probe.sql'");
    assert.equal(row.status, "failed");
    assert.equal(row.failed_statement, 3);
    const [tables] = await pool.query("SHOW TABLES LIKE 'migration_probe'");
    assert.equal(tables.length, 1, "DDL must not be described as rolled back");
    await assert.rejects(runMigrations({ migrationsDir }), { code: "MIGRATION_RECOVERY_REQUIRED" });
  });

  test("changed history is rejected before a pending file creates a table", async () => {
    const migrationsDir = await fixtureCatalog("CREATE TABLE migration_probe (id INT PRIMARY KEY);");
    await appendFile(join(migrationsDir, "001_add_product_type.sql"), "\n-- changed after application\n");
    await assert.rejects(runMigrations({ migrationsDir }), { code: "MIGRATION_CHECKSUM_MISMATCH" });
    const [tables] = await pool.query("SHOW TABLES LIKE 'migration_probe'");
    assert.equal(tables.length, 0);
  });

  test("legacy adoption upgrades the ledger without applying pending SQL", async () => {
    const migrationsDir = await fixtureCatalog("CREATE TABLE migration_probe (id INT PRIMARY KEY); INSERT INTO migration_probe VALUES (1);");
    await pool.query("ALTER TABLE schema_migrations DROP COLUMN checksum, DROP COLUMN status, DROP COLUMN failed_statement");
    await assert.rejects(runMigrations({ migrationsDir }), { code: "MIGRATION_CHECKSUM_REQUIRED" });
    assert.deepEqual(await runMigrations({ migrationsDir, adoptLegacyChecksums: true }), []);
    const [tables] = await pool.query("SHOW TABLES LIKE 'migration_probe'");
    assert.equal(tables.length, 0);
    assert.deepEqual(await runMigrations({ migrationsDir }), ["900_migration_probe.sql"]);
    assert.deepEqual(await runMigrations({ migrationsDir }), []);
    const [[{ count }]] = await pool.query("SELECT COUNT(*) AS count FROM migration_probe");
    assert.equal(count, 1);
  });
});
