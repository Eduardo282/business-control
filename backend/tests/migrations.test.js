import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pool } from "../src/config/db.js";
import { runMigrations } from "../src/migrations/runMigrations.js";

const checksum = (sql) => createHash("sha256").update(sql.replace(/\r\n/g, "\n")).digest("hex");

async function fixtures(t, files = { "001.sql": "SELECT 10;", "002.sql": "SELECT 20;" }) {
  const directory = await mkdtemp(join(tmpdir(), "bc-migrations-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  for (const [name, sql] of Object.entries(files)) await writeFile(join(directory, name), sql);
  return directory;
}

function database(options = {}) {
  const calls = [];
  const rows = new Map((options.rows || []).map((row) => [row.name, { status: "applied", ...row }]));
  const columns = new Set(options.columns || ["id", "name", "applied_at", "checksum", "status", "failed_statement"]);
  const executed = [];
  const connection = {
    async query(sql, params = []) {
      calls.push({ sql, params });
      if (sql.startsWith("SELECT DATABASE()")) return [[{ db: options.db === undefined ? "test_migrations" : options.db }]];
      if (sql.startsWith("SELECT GET_LOCK")) return [[{ acquired: options.lockResult === undefined ? 1 : options.lockResult }]];
      if (sql.startsWith("SELECT RELEASE_LOCK")) {
        if (options.releaseError) throw options.releaseError;
        return [[{ released: options.releaseResult === undefined ? 1 : options.releaseResult }]];
      }
      if (sql.startsWith("CREATE TABLE IF NOT EXISTS schema_migrations")) return [[]];
      if (sql.startsWith("SHOW COLUMNS FROM schema_migrations")) return [[...columns].map((Field) => ({ Field }))];
      if (sql.startsWith("ALTER TABLE schema_migrations ADD COLUMN")) {
        columns.add(sql.split(" ")[5]);
        return [[]];
      }
      if (sql.startsWith("SELECT name, checksum")) return [[...rows.values()].map((row) => ({ ...row }))];
      if (sql.startsWith("INSERT INTO schema_migrations")) {
        if (options.insertError) throw options.insertError;
        rows.set(params[0], { name: params[0], checksum: params[1], status: "running" });
        return [{ affectedRows: 1 }];
      }
      if (sql.startsWith("UPDATE schema_migrations SET checksum")) {
        rows.get(params[1]).checksum = params[0];
        return [{ affectedRows: 1 }];
      }
      if (sql.startsWith("UPDATE schema_migrations SET status = 'applied'")) {
        rows.get(params[0]).status = "applied";
        return [{ affectedRows: 1 }];
      }
      if (sql.startsWith("UPDATE schema_migrations SET status = 'failed'")) {
        if (options.journalError) throw options.journalError;
        Object.assign(rows.get(params[1]), { status: "failed", failed_statement: params[0] });
        return [{ affectedRows: 1 }];
      }
      executed.push(sql);
      await options.beforeStatement?.(sql, rows, calls);
      if (options.failSql === sql) throw options.sqlError || Object.assign(new Error("SQL failure"), { code: "ER_PARSE_ERROR" });
      return [[]];
    },
    async beginTransaction() { calls.push({ sql: "BEGIN" }); },
    async commit() {
      calls.push({ sql: "COMMIT" });
      if (options.commitErrorAt === calls.filter((call) => call.sql === "COMMIT").length) throw new Error("commit result unknown");
    },
    async rollback() {
      calls.push({ sql: "ROLLBACK" });
      if (options.rollbackError) throw options.rollbackError;
    },
    release() { calls.push({ sql: "release" }); },
    destroy() { calls.push({ sql: "destroy" }); },
  };
  return { connection, calls, rows, executed, columns };
}

test("migrations lock the selected database before ledger access and use one supplied connection", async (t) => {
  const migrationsDir = await fixtures(t);
  const db = database({ beforeStatement(sql, rows, calls) {
    const name = sql === "SELECT 10" ? "001.sql" : "002.sql";
    assert.equal(rows.get(name).status, "running");
    const insert = calls.findIndex((call) => call.sql.startsWith("INSERT INTO schema_migrations") && call.params[0] === name);
    assert.ok(calls.slice(insert + 1).some((call) => call.sql === "COMMIT"));
  } });
  assert.deepEqual(await runMigrations({ connection: db.connection, migrationsDir }), ["001.sql", "002.sql"]);
  assert.equal(db.calls[0].sql, "SELECT DATABASE() AS db");
  assert.match(db.calls[1].sql, /^SELECT GET_LOCK/);
  assert.ok(db.calls[1].params[0].length <= 64);
  assert.equal(db.calls[1].params[1], 30);
  assert.match(db.calls.at(-1).sql, /^SELECT RELEASE_LOCK/);
  assert.equal(db.rows.get("001.sql").checksum, checksum("SELECT 10;"));
  assert.equal(db.rows.get("002.sql").status, "applied");
  assert.ok(!db.calls.some((call) => call.sql === "release"));
});

test("an owned connection is released after success or failure", async (t) => {
  const migrationsDir = await fixtures(t);
  for (const lockResult of [1, 0]) {
    const db = database({ lockResult });
    const stub = mock.method(pool, "getConnection", async () => db.connection);
    try {
      const work = runMigrations({ migrationsDir });
      if (lockResult) await work;
      else await assert.rejects(work, { code: "MIGRATION_LOCK_UNAVAILABLE" });
      assert.equal(db.calls.at(-1).sql, "release");
    } finally { stub.mock.restore(); }
  }
});

test("lock timeout, null result and missing database never mutate the ledger", async (t) => {
  const migrationsDir = await fixtures(t);
  for (const options of [{ lockResult: 0 }, { lockResult: null }, { db: null }]) {
    const db = database(options);
    await assert.rejects(runMigrations({ connection: db.connection, migrationsDir }));
    assert.ok(db.calls.every((call) => call.sql.startsWith("SELECT")));
    assert.ok(!db.calls.some((call) => call.sql.startsWith("SELECT RELEASE_LOCK")));
  }
});

test("lock names are database-scoped and case-normalized", async (t) => {
  const migrationsDir = await fixtures(t);
  const names = [];
  for (const name of ["test_catalog", "TEST_CATALOG", "test_another"]) {
    const db = database({ db: name, lockResult: 0 });
    await assert.rejects(runMigrations({ connection: db.connection, migrationsDir, lockTimeoutSeconds: 0 }));
    names.push(db.calls[1].params[0]);
    assert.equal(db.calls[1].params[1], 0);
  }
  assert.equal(names[0], names[1]);
  assert.notEqual(names[0], names[2]);
});

test("invalid lock timeouts and malformed SQL are rejected before connecting", async (t) => {
  const migrationsDir = await fixtures(t, { "001.sql": "SELECT 'unterminated" });
  const stub = mock.method(pool, "getConnection", () => assert.fail("Must not connect"));
  t.after(() => stub.mock.restore());
  for (const lockTimeoutSeconds of [-1, Infinity, 1.5, "10", 3601]) {
    await assert.rejects(runMigrations({ migrationsDir, lockTimeoutSeconds }));
  }
  await assert.rejects(runMigrations({ migrationsDir }), /Unterminated/);
});

test("checksums are stable across CRLF and LF and applied scripts are never replayed", async (t) => {
  const sql = "SELECT 10;\nSELECT 11;\n";
  const migrationsDir = await fixtures(t, { "001.sql": sql.replace(/\n/g, "\r\n") });
  const db = database({ rows: [{ name: "001.sql", checksum: checksum(sql) }] });
  assert.deepEqual(await runMigrations({ connection: db.connection, migrationsDir }), []);
  assert.deepEqual(db.executed, []);
});

test("changed or missing applied files stop all pending scripts", async (t) => {
  const migrationsDir = await fixtures(t);
  for (const row of [{ name: "002.sql", checksum: checksum("SELECT 999;") },
    { name: "removed.sql", checksum: checksum("SELECT 99;") }]) {
    const db = database({ rows: [row] });
    await assert.rejects(runMigrations({ connection: db.connection, migrationsDir }), /changed|missing/i);
    assert.deepEqual(db.executed, []);
    assert.ok(!db.calls.some((call) => call.sql.startsWith("INSERT INTO schema_migrations")));
  }
});

test("failed and interrupted migrations require manual recovery, even in adoption mode", async (t) => {
  const migrationsDir = await fixtures(t);
  for (const status of ["running", "failed", "invalid"]) {
    const db = database({ rows: [{ name: "001.sql", checksum: checksum("SELECT 10;"), status }] });
    await assert.rejects(runMigrations({ connection: db.connection, migrationsDir, adoptLegacyChecksums: true }),
      { code: "MIGRATION_RECOVERY_REQUIRED" });
    assert.deepEqual(db.executed, []);
  }
});

test("legacy ledgers get additive columns but need explicit checksum adoption", async (t) => {
  const migrationsDir = await fixtures(t);
  const db = database({ columns: ["id", "name", "applied_at"], rows: [{ name: "001.sql", checksum: null }] });
  await assert.rejects(runMigrations({ connection: db.connection, migrationsDir }), { code: "MIGRATION_CHECKSUM_REQUIRED" });
  for (const column of ["checksum", "status", "failed_statement"]) assert.ok(db.columns.has(column));
  assert.deepEqual(db.executed, []);
  assert.equal(db.rows.get("001.sql").checksum, null);
  assert.deepEqual(await runMigrations({ connection: db.connection, migrationsDir, adoptLegacyChecksums: true }), []);
  assert.equal(db.rows.get("001.sql").checksum, checksum("SELECT 10;"));
  assert.ok(!db.rows.has("002.sql"), "Adoption must not execute pending migrations");
  assert.deepEqual(await runMigrations({ connection: db.connection, migrationsDir }), ["002.sql"]);
});

test("adoption never overwrites a known checksum or runs before full validation", async (t) => {
  const migrationsDir = await fixtures(t);
  const db = database({ rows: [{ name: "001.sql", checksum: null }, { name: "002.sql", checksum: "bad" }] });
  await assert.rejects(runMigrations({ connection: db.connection, migrationsDir, adoptLegacyChecksums: true }), /changed/i);
  assert.equal(db.rows.get("001.sql").checksum, null);
});

test("SQL errors persist the failed statement and prevent later files and automatic replay", async (t) => {
  const migrationsDir = await fixtures(t, { "001.sql": "SELECT 10; SELECT 11; SELECT 12;", "002.sql": "SELECT 20;" });
  const db = database({ failSql: "SELECT 11" });
  await assert.rejects(runMigrations({ connection: db.connection, migrationsDir }), (error) => {
    assert.equal(error.code, "MIGRATION_EXECUTION_FAILED");
    assert.equal(error.cause.code, "ER_PARSE_ERROR");
    assert.match(error.message, /001.sql.*statement 2/);
    return true;
  });
  assert.deepEqual(db.executed, ["SELECT 10", "SELECT 11"]);
  assert.equal(db.rows.get("001.sql").status, "failed");
  assert.equal(db.rows.get("001.sql").failed_statement, 2);
  await assert.rejects(runMigrations({ connection: db.connection, migrationsDir }), { code: "MIGRATION_RECOVERY_REQUIRED" });
  assert.equal(db.executed.length, 2);
});

test("new scripts never silently ignore duplicate SQL errors", async (t) => {
  const migrationsDir = await fixtures(t, { "001.sql": "SELECT 10;" });
  for (const code of ["ER_DUP_FIELDNAME", "ER_DUP_KEYNAME", "ER_TABLE_EXISTS_ERROR", "ER_DUP_ENTRY", undefined]) {
    const db = database({ failSql: "SELECT 10", sqlError: Object.assign(new Error("already exists"), { code }) });
    await assert.rejects(runMigrations({ connection: db.connection, migrationsDir }), { code: "MIGRATION_EXECUTION_FAILED" });
  }
});

test("an unavailable failure journal leaves a durable running marker", async (t) => {
  const migrationsDir = await fixtures(t);
  const db = database({ failSql: "SELECT 10", journalError: new Error("connection lost") });
  await assert.rejects(runMigrations({ connection: db.connection, migrationsDir }), { code: "MIGRATION_EXECUTION_FAILED" });
  assert.equal(db.rows.get("001.sql").status, "running");
  assert.equal(db.calls.at(-1).sql, "destroy");
});

test("uncertain running-marker writes discard the connection before executing SQL", async (t) => {
  const migrationsDir = await fixtures(t);
  for (const options of [{ insertError: new Error("insert failed") }, { commitErrorAt: 1 }]) {
    const db = database(options);
    await assert.rejects(runMigrations({ connection: db.connection, migrationsDir }), { code: "MIGRATION_JOURNAL_FAILED" });
    assert.deepEqual(db.executed, []);
    assert.equal(db.calls.at(-1).sql, "destroy");
  }
});

test("uncertain final commits never continue to later files", async (t) => {
  const migrationsDir = await fixtures(t);
  const db = database({ commitErrorAt: 2 });
  await assert.rejects(runMigrations({ connection: db.connection, migrationsDir }), { code: "MIGRATION_EXECUTION_FAILED" });
  assert.deepEqual(db.executed, ["SELECT 10"]);
  assert.equal(db.rows.get("001.sql").status, "failed");
  assert.ok(!db.rows.has("002.sql"));
});

test("unconfirmed lock release destroys the connection instead of returning it to the pool", async (t) => {
  const migrationsDir = await fixtures(t);
  for (const options of [{ releaseError: new Error("lost connection") }, { releaseResult: null }, { releaseResult: 0 }]) {
    const db = database(options);
    const stub = mock.method(pool, "getConnection", async () => db.connection);
    try {
      await assert.rejects(runMigrations({ migrationsDir }), { code: "MIGRATION_LOCK_RELEASE_FAILED" });
      assert.equal(db.calls.at(-1).sql, "destroy");
      assert.ok(!db.calls.some((call) => call.sql === "release"));
    } finally { stub.mock.restore(); }
  }
});

test("cleanup errors do not hide the original SQL failure", async (t) => {
  const migrationsDir = await fixtures(t);
  const db = database({ failSql: "SELECT 10", rollbackError: new Error("rollback failed"), releaseError: new Error("release failed") });
  await assert.rejects(runMigrations({ connection: db.connection, migrationsDir }), (error) => {
    assert.equal(error.code, "MIGRATION_EXECUTION_FAILED");
    assert.equal(error.cause.code, "ER_PARSE_ERROR");
    return true;
  });
  assert.equal(db.calls.at(-1).sql, "destroy");
  assert.ok(!db.calls.some((call) => call.sql.startsWith("UPDATE schema_migrations")));
  const rollback = db.calls.findIndex((call) => call.sql === "ROLLBACK");
  assert.ok(!db.calls.slice(rollback + 1).some((call) => call.sql === "COMMIT"));
});
