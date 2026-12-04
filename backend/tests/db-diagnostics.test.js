import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readDiagnosticEnvironment, readDiagnosticArguments, runDiagnostics, summarizePlan, validateDigestMap } from "../src/diagnostics/dbPerformance.js";

const settings = {
  DB_DIAGNOSTICS_ENABLED: "true", DB_DIAGNOSTICS_HOST: "explicit-host", DB_DIAGNOSTICS_PORT: "3306",
  DB_DIAGNOSTICS_USER: "readonly", DB_DIAGNOSTICS_PASSWORD: "private-password", DB_DIAGNOSTICS_DATABASE: "explicit-database",
};

function diagnosticDouble(result) {
  const calls = [];
  const connection = {
    destroys: 0,
    async query(options, params) {
      calls.push({ ...options, params });
      return options.sql === "START TRANSACTION READ ONLY" ? [[], []] : [result, []];
    },
    release() {}, destroy() { this.destroys += 1; },
  };
  const driver = { ends: 0, getConnection: async () => connection, async end() { this.ends += 1; } };
  let options;
  return { calls, connection, driver, createPool: (config) => { options = config; return driver; }, options: () => options };
}

test("diagnostics refuse implicit app environment, partial credentials and invalid arguments before creating pool", async () => {
  const createPool = () => assert.fail("Must not create pool");
  await assert.rejects(runDiagnostics({ source: { MYSQL_HOST: "app", MYSQL_USER: "root" }, args: ["--digests"], createPool }));
  for (const key of Object.keys(settings)) {
    const source = { ...settings }; delete source[key];
    assert.throws(() => readDiagnosticEnvironment(source), /explicit/);
  }
  for (const port of ["", "0", "65536", "NaN", "1.5"]) {
    assert.throws(() => readDiagnosticEnvironment({ ...settings, DB_DIAGNOSTICS_PORT: port }));
  }
  assert.equal(readDiagnosticEnvironment({ ...settings, DB_DIAGNOSTICS_PASSWORD: "" }).password, "");
  for (const args of [[], ["--digests", "--limit", "101"], ["--digests", "--limit", "0"],
    ["--explain", "DELETE FROM clients"], ["--explain", "client-by-id", "--id", "1; DELETE"],
    ["--explain", "client-by-id", "--id", "1", "--digests"], ["--sql", "SELECT 1"],
    ["--digests", "--id", "1"], ["--explain", "toString", "--id", "1"]]) {
    await assert.rejects(runDiagnostics({ source: settings, args, createPool }));
  }
  assert.deepEqual(readDiagnosticArguments(["--digests"]), { digests: true, limit: 20 });
});

test("diagnostic help never creates a connection or reads application configuration", async () => {
  const result = await runDiagnostics({ source: {}, args: ["--help"], createPool: () => assert.fail("Must not connect") });
  assert.match(result.usage, /No .env is loaded/);
});

test("digest report uses actual server SUM_ROWS_EXAMINED, not returned rows; excludes SQL samples and secrets", async () => {
  const db = diagnosticDouble([{
    digest: "a".repeat(64), executions: "100", total_ms: "1200.25", avg_ms: "12.0025", max_ms: "200",
    rows_examined: "900000", rows_sent: "2", errors: "0",
    DIGEST_TEXT: "SELECT private SQL", QUERY_SAMPLE_TEXT: "secret password",
  }]);
  const result = await runDiagnostics({ source: settings, args: ["--digests", "--limit", "1"], createPool: db.createPool });
  assert.equal(result.digests.length, 1);
  assert.equal(result.digests[0].rows_examined, "900000");
  assert.equal(result.rowsExaminedSource, "server_measured_SUM_ROWS_EXAMINED");
  assert.match(result.scope, /cumulative/);
  assert.equal(db.calls.length, 2);
  assert.equal(db.calls[0].sql, "START TRANSACTION READ ONLY");
  assert.match(db.calls[1].sql, /SUM_ROWS_EXAMINED/);
  assert.doesNotMatch(db.calls[1].sql, /DIGEST_TEXT|QUERY_SAMPLE|TRUNCATE|ALTER|CREATE|DELETE/);
  assert.deepEqual(db.calls[1].params, ["explicit-database", 1]);
  assert.equal(db.options().connectionLimit, 1);
  assert.equal(db.options().multipleStatements, false);
  assert.equal(db.connection.destroys, 1);
  assert.equal(db.driver.ends, 1);
  assert.doesNotMatch(JSON.stringify(result), /private|password|SELECT|explicit-database/);
});

test("safe EXPLAIN is a fixed non-ANALYZE SELECT, parameterized and strips plan conditions", async () => {
  const db = diagnosticDouble([{ EXPLAIN: JSON.stringify({ query_block: { table: {
    table_name: "private_identifier", key: "private_index", access_type: "const", using_index: true,
    rows_examined_per_scan: 1, rows_produced_per_join: 1, filtered: "100.00",
    attached_condition: "email = 'private@example.invalid'", used_columns: ["secret"],
  } } }) }]);
  const result = await runDiagnostics({ source: settings, args: ["--explain", "client-by-id", "--id", "7"], createPool: db.createPool });
  assert.equal(db.calls[1].sql, "EXPLAIN FORMAT=JSON SELECT id FROM clients WHERE id = ?");
  assert.deepEqual(db.calls[1].params, ["7"]);
  assert.doesNotMatch(db.calls[1].sql, /ANALYZE/);
  assert.deepEqual(result.tables[0], {
    accessType: "const", indexUsed: true, coveringIndex: true,
    estimatedRowsExaminedPerScan: "1", estimatedRowsProducedPerJoin: "1", filteredPercent: "100.00",
  });
  assert.equal(result.source, "optimizer_estimates_not_measured_rows");
  assert.doesNotMatch(JSON.stringify(result), /private|secret|@|SELECT|7/);
  assert.equal(db.connection.destroys, 1);
});

test("plan output is bounded and rejects malformed and oversized JSON", () => {
  for (const value of [null, "bad JSON", " ".repeat(262145), JSON.stringify({ children: Array(1001).fill({}) })]) {
    assert.throws(() => summarizePlan(value));
  }
  const output = summarizePlan(JSON.stringify({ table: { access_type: "SELECT secret", rows_examined_per_scan: "secret" } }));
  assert.equal(output.tables[0].accessType, "unknown");
  assert.equal(output.tables[0].estimatedRowsExaminedPerScan, null);
});

test("sales list plans include stable ordering, bounded paging and known admin/user/portal filters", async () => {
  for (const template of ["sales-list", "sales-list-user", "sales-list-portal"]) {
    const db = diagnosticDouble([{ EXPLAIN: JSON.stringify({ ordering_operation: {
      using_filesort: true, table: { access_type: "ALL", rows_examined_per_scan: 999 },
    } }) }]);
    const scoped = template !== "sales-list";
    const args = ["--explain", template, "--limit", "50", "--offset", "500", ...(scoped ? ["--id", "7"] : [])];
    const result = await runDiagnostics({ source: settings, args, createPool: db.createPool });
    const call = db.calls[1];
    assert.match(call.sql, /ORDER BY created_at DESC, id DESC LIMIT \? OFFSET \?$/);
    assert.deepEqual(call.params, scoped ? ["7", 50, 500] : [50, 500]);
    assert.match(call.sql, template === "sales-list-portal"
      ? /contact_id = \? AND is_sent_to_client_portal = 1 AND is_deleted_portal = 0/
      : /is_deleted_admin = 0/);
    if (template === "sales-list-user") assert.match(call.sql, /user_id = \?/);
    assert.equal(result.filesort, true);
    assert.equal(result.tables[0].estimatedRowsExaminedPerScan, "999");
    assert.doesNotMatch(JSON.stringify(result), /rows_examined|500|\b7\b/);
  }
  for (const args of [["--explain", "sales-list", "--id", "7"],
    ["--explain", "sales-list", "--offset", "1000001"], ["--explain", "sales-list-user"],
    ["--digests", "--offset", "10"]]) assert.throws(() => readDiagnosticArguments(args));
});

test("offline digest map permits only bounded operator-verified registered labels and never SQL text", async () => {
  const digest = "b".repeat(64);
  const db = diagnosticDouble([{ digest, rows_examined: 23 }]);
  const result = await runDiagnostics({ source: settings, args: ["--digests", "--digest-map", "offline.json"],
    createPool: db.createPool, loadDigestMap: (path) => {
      assert.equal(path, "offline.json"); return { [digest]: "sales-list" };
    } });
  assert.equal(result.digests[0].template, "sales-list");
  assert.equal(result.templateLabelsSource, "operator_verified_offline_digest_map");
  for (const map of [null, [], { invalid: "sales-list" }, { [digest]: "SELECT secret" },
    Object.fromEntries(Array.from({ length: 101 }, (_, i) => [i.toString(16).padStart(64, "0"), "sales-list"]))]) {
    assert.throws(() => validateDigestMap(map));
  }
});

test("read failure closes the dedicated diagnostic session without fallback SQL or configuration changes", async () => {
  const db = diagnosticDouble([]);
  const failure = new Error("secret server SQL");
  let queries = 0;
  db.connection.query = async () => { queries += 1; throw failure; };
  await assert.rejects(runDiagnostics({ source: settings, args: ["--digests"], createPool: db.createPool }), (error) => error === failure);
  assert.equal(queries, 1);
  assert.equal(db.connection.destroys, 1);
  assert.equal(db.driver.ends, 1);
});

test("diagnostic stalled read is deadline-bounded and destroys its read-only connection", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const db = diagnosticDouble([]);
  db.connection.query = () => new Promise(() => {});
  const result = assert.rejects(runDiagnostics({ source: settings, args: ["--digests"], createPool: db.createPool }), /deadline/);
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(5000);
  await result;
  assert.equal(db.connection.destroys, 1);
  assert.equal(db.driver.ends, 1);
});

test("partial-handshake acquisition and stalled driver shutdown destroy owned transport and are bounded", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const transport = new EventEmitter();
  let destroys = 0, ends = 0;
  transport.destroy = () => { destroys += 1; transport.emit("close"); };
  const result = assert.rejects(runDiagnostics({ source: settings, args: ["--digests"],
    createTransport: () => transport,
    createPool: (options) => ({
      getConnection() { options.stream(); return new Promise(() => {}); },
      end() { ends += 1; return new Promise(() => {}); },
    }),
  }), /cleanup deadline/);
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(5000);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(destroys, 1);
  assert.equal(ends, 1);
  t.mock.timers.tick(1000);
  await result;
});
