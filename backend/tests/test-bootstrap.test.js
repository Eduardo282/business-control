import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import net from "node:net";
import dotenv from "dotenv";
import { createUnitEnvironment } from "./helpers/unitEnvironment.js";
import { assertSafeTestDatabaseName, createDatabaseTestEnvironment } from "./helpers/testEnvironment.js";
import { resetTestDatabase } from "./helpers/testDatabase.js";
import { splitSqlStatements } from "../src/migrations/splitSqlStatements.js";

test("unit environment excludes inherited application credentials and integration switches", () => {
  const env = createUnitEnvironment({ PATH: "runtime", MYSQL_PASSWORD: "secret", SMTP_PASS: "secret",
    RUN_INTEGRATION_TESTS: "true", NODE_OPTIONS: "--import=unsafe", API_KEY: "secret" });
  assert.equal(env.PATH, "runtime");
  assert.equal(env.MYSQL_PORT, "1");
  assert.equal(env.MYSQL_PASSWORD, "");
  assert.equal(env.RUN_INTEGRATION_TESTS, "false");
  for (const key of ["SMTP_PASS", "NODE_OPTIONS", "API_KEY"]) assert.equal(env[key], undefined);
  assert.throws(() => net.connect(1), /Network access is disabled/);
  assert.throws(() => dotenv.config(), /Loading .env files is disabled/);
});

test("database test environment requires an explicit disposable target, with no bypass", () => {
  for (const name of [undefined, "business_control", "mysql", "test_a`;DROP DATABASE x", " test_a", "a".repeat(65) + "_test"]) {
    assert.throws(() => assertSafeTestDatabaseName(name));
  }
  assert.equal(assertSafeTestDatabaseName("test_catalog"), "test_catalog");
  assert.equal(assertSafeTestDatabaseName("business_control_test"), "business_control_test");
  assert.throws(() => createDatabaseTestEnvironment({ MYSQL_DATABASE: "business_control_test", ALLOW_NON_TEST_DATABASE: "true" }));
  const env = createDatabaseTestEnvironment({ MYSQL_TEST_DATABASE: "test_catalog", MYSQL_HOST: "localhost",
    MYSQL_USER: "tester", MYSQL_DATABASE: "production", SMTP_PASS: "secret", NODE_OPTIONS: "unsafe" });
  assert.equal(env.MYSQL_DATABASE, "test_catalog");
  assert.equal(env.SMTP_PASS, "");
  assert.equal(env.NODE_OPTIONS, undefined);
});

test("SQL parsing preserves comments and semicolons inside strings and identifiers", () => {
  const sql = "-- ignored;\nSELECT 'a;-- b', '/* keep */', 'it''s;ok', `a;b`; /* ignore; */\nSELECT 2; # trailing;\n";
  assert.deepEqual(splitSqlStatements(sql), ["SELECT 'a;-- b', '/* keep */', 'it''s;ok', `a;b`", "SELECT 2"]);
  assert.throws(() => splitSqlStatements("SELECT 'unterminated"));
  assert.throws(() => splitSqlStatements("SELECT 1 /* unterminated"));
});

test("baseline has nullable SET NULL client references and every current migration parses", async () => {
  const baseline = await readFile(new URL("../sql/baseline.sql", import.meta.url), "utf8");
  const statements = splitSqlStatements(baseline);
  for (const table of ["services", "quotes", "sales"]) {
    const statement = statements.find((sql) => sql.startsWith(`CREATE TABLE IF NOT EXISTS ${table} (`));
    assert.match(statement, /client_id INT NULL/);
    assert.match(statement, /FOREIGN KEY \(client_id\).*ON DELETE SET NULL/);
  }
  const dir = new URL("../sql/migrations/", import.meta.url);
  for (const file of await readdir(dir)) {
    if (file.endsWith(".sql")) assert.ok(splitSqlStatements(await readFile(new URL(file, dir), "utf8")).length > 0, file);
  }
});

async function withResetEnvironment(run) {
  const original = { ...process.env };
  Object.assign(process.env, { NODE_ENV: "test", RUN_INTEGRATION_TESTS: "true",
    MYSQL_DATABASE: "business_control_test", MYSQL_TEST_DATABASE: "business_control_test" });
  try { await run(); }
  finally {
    for (const key of Object.keys(process.env)) if (!(key in original)) delete process.env[key];
    Object.assign(process.env, original);
  }
}

test("reset rejects mismatched actual databases before any destructive query", async () => {
  await withResetEnvironment(async () => {
    const calls = [];
    const connection = { query: async (sql) => { calls.push(sql); return [[{ db: "business_control" }]]; },
      release: () => calls.push("release") };
    await assert.rejects(resetTestDatabase({ getConnection: async () => connection }), /different database/);
    assert.deepEqual(calls, ["SELECT DATABASE() AS db", "release"]);
  });
});

test("reset pins the connection and restores foreign keys even when dropping fails", async () => {
  await withResetEnvironment(async () => {
    const calls = [];
    const connection = { async query(sql) {
      calls.push(sql);
      if (sql.startsWith("SELECT DATABASE")) return [[{ db: "business_control_test" }]];
      if (sql === "SHOW TABLES") return [[{ Tables_in_business_control_test: "clients" }]];
      if (sql.startsWith("DROP TABLE")) throw new Error("drop failed");
      return [[]];
    }, release: () => calls.push("release") };
    await assert.rejects(resetTestDatabase({ getConnection: async () => connection,
      query: () => assert.fail("Pool queries must not be used during reset") }), /drop failed/);
    assert.deepEqual(calls.slice(-2), ["SET FOREIGN_KEY_CHECKS = 1", "release"]);
  });
});

test("reset applies baseline and migration ledger using the supplied connection", async () => {
  await withResetEnvironment(async () => {
    const calls = [];
    const connection = { async query(sql) {
      calls.push(sql);
      if (sql.startsWith("SELECT DATABASE")) return [[{ db: "business_control_test" }]];
      if (sql.startsWith("SELECT GET_LOCK")) return [[{ acquired: 1 }]];
      if (sql.startsWith("SELECT RELEASE_LOCK")) return [[{ released: 1 }]];
      if (sql.startsWith("SHOW COLUMNS FROM schema_migrations")) {
        return [["id", "name", "applied_at", "checksum", "status", "failed_statement"].map((Field) => ({ Field }))];
      }
      return [[]];
    }, beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {},
    release: () => calls.push("release") };
    await resetTestDatabase({ getConnection: async () => connection });
    assert.ok(calls.some((sql) => sql.startsWith("CREATE TABLE IF NOT EXISTS products")));
    assert.ok(calls.some((sql) => sql.startsWith("INSERT INTO schema_migrations")));
    assert.equal(calls.filter((sql) => sql === "release").length, 1);
  });
});
