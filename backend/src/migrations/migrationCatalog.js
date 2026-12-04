import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import { join } from "node:path";
import { splitSqlStatements } from "./splitSqlStatements.js";

export function migrationError(code, message, cause) {
  return Object.assign(new Error(message, cause ? { cause } : undefined), { code });
}

export async function loadMigrationCatalog(directory) {
  const files = (await fs.readdir(directory)).filter((file) => file.endsWith(".sql")).sort();
  const migrations = new Map();
  for (const name of files) {
    if (name.length > 255) throw new Error(`Migration filename is too long: ${name}`);
    const sql = (await fs.readFile(join(directory, name), "utf8")).replace(/\r\n/g, "\n");
    const statements = splitSqlStatements(sql);
    if (!statements.length) throw new Error(`Migration is empty: ${name}`);
    migrations.set(name, { name, statements, checksum: createHash("sha256").update(sql).digest("hex") });
  }
  return migrations;
}

export function validateMigrationHistory(rows, migrations, adoptLegacyChecksums) {
  const legacy = [];
  for (const row of rows) {
    if (row.status !== "applied") {
      throw migrationError("MIGRATION_RECOVERY_REQUIRED",
        `Migration ${row.name} has status ${row.status}. Inspect and recover it manually before retrying.`);
    }
    const migration = migrations.get(row.name);
    if (!migration) throw migrationError("MIGRATION_FILE_MISSING", `Applied migration file is missing: ${row.name}`);
    if (row.checksum === null) legacy.push(migration);
    else if (row.checksum !== migration.checksum) {
      throw migrationError("MIGRATION_CHECKSUM_MISMATCH", `Applied migration file changed: ${row.name}`);
    }
  }
  if (legacy.length && !adoptLegacyChecksums) {
    throw migrationError("MIGRATION_CHECKSUM_REQUIRED",
      "Legacy migrations have no checksum. Review the database and files, then run migrate --adopt-legacy-checksums separately.");
  }
  return legacy;
}
