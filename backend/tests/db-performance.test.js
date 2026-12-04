import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import mysql from "mysql2/promise";
import { createBoundedPool } from "../src/config/boundedPool.js";
import { DB_DEFAULTS, readDbOptions, assertDbOptions } from "../src/config/dbOptions.js";
import { env, validateEnv } from "../src/config/env.js";

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
const flush = () => new Promise((resolve) => setImmediate(resolve));

function connectionDouble() {
  const connection = new EventEmitter();
  connection.calls = [];
  connection.releases = 0;
  connection.destroyed = 0;
  for (const method of ["query", "execute", "beginTransaction", "commit", "rollback"]) {
    connection[method] = async (...args) => {
      connection.calls.push([method, ...args]);
      return [[{ ok: true }], [{ name: "ok" }]];
    };
  }
  connection.release = () => { connection.releases += 1; };
  connection.destroy = () => { connection.destroyed += 1; };
  return connection;
}

function fixture(options = {}, dependencies = {}) {
  const connections = [];
  const driver = {
    ends: 0, acquisitions: 0,
    async getConnection() {
      this.acquisitions += 1;
      const connection = connectionDouble();
      connections.push(connection);
      return connection;
    },
    async end() { this.ends += 1; },
    format(...args) { return args; },
  };
  const pool = createBoundedPool(driver, { MYSQL_CONNECTION_LIMIT: 1, MYSQL_QUEUE_LIMIT: 2, ...options }, dependencies);
  return { pool, driver, connections };
}

test("database defaults and validation keep finite capacity and disable log timer", () => {
  assert.deepEqual(readDbOptions({}), DB_DEFAULTS);
  assert.equal(DB_DEFAULTS.MYSQL_CONNECTION_LIMIT, 10);
  assert.equal(DB_DEFAULTS.MYSQL_QUEUE_LIMIT, 50);
  assert.equal(DB_DEFAULTS.MYSQL_METRICS_LOG_INTERVAL_MS, 0);
  for (const key of Object.keys(DB_DEFAULTS)) {
    for (const value of [NaN, Infinity, -1, 1.5, Number.MAX_SAFE_INTEGER]) {
      assert.throws(() => assertDbOptions({ ...DB_DEFAULTS, [key]: value }), new RegExp(key));
    }
  }
  for (const key of ["MYSQL_CONNECTION_LIMIT", "MYSQL_QUEUE_LIMIT", "MYSQL_ACQUIRE_TIMEOUT_MS", "MYSQL_CONNECT_TIMEOUT_MS"]) {
    assert.throws(() => assertDbOptions(readDbOptions({ [key]: "" })), new RegExp(key));
    assert.throws(() => assertDbOptions({ ...DB_DEFAULTS, [key]: 0 }), new RegExp(key));
  }
  assert.throws(() => assertDbOptions({ ...DB_DEFAULTS, MYSQL_METRICS_LOG_INTERVAL_MS: 999 }), /INTERVAL/);
  assert.doesNotThrow(() => assertDbOptions(readDbOptions({ MYSQL_QUEUE_LIMIT: "100", MYSQL_CONNECTION_LIMIT: "10" })));
  const previous = env.MYSQL_QUEUE_LIMIT;
  try { env.MYSQL_QUEUE_LIMIT = 0; assert.throws(validateEnv, /MYSQL_QUEUE_LIMIT/); }
  finally { env.MYSQL_QUEUE_LIMIT = previous; }
});

test("pool query/execute preserve options, named objects, tuple identity and driver helpers", async () => {
  const { pool, connections } = fixture();
  const sql = { sql: "SELECT :private_email", timeout: 100, rowsAsArray: true };
  const params = { private_email: "private@example.invalid" };
  await pool.query(sql, params);
  await pool.execute("SELECT :private_email", params);
  assert.deepEqual(connections[0].calls[0], ["query", sql, params]);
  assert.equal(connections[0].calls[0][1], sql);
  assert.equal(connections[1].calls[0][2], params);
  assert.equal(connections[0].releases, 1);
  assert.deepEqual(pool.format("sql", params), ["sql", params]);
  const connection = await pool.getConnection();
  const tuple = [[{ id: 7 }], [{ name: "id" }]];
  connections[2].query = async () => tuple;
  assert.equal(await connection.query("SELECT id"), tuple);
  pool.releaseConnection(connection);
  assert.equal(pool.snapshot().gauges.active, 0);
  await pool.end();
});

test("transactions retain one connection; statements and transaction failures are never replayed", async () => {
  const { pool, driver, connections } = fixture();
  const connection = await pool.getConnection();
  await connection.beginTransaction();
  await connection.execute("UPDATE account SET balance = :balance", { balance: 2 });
  const failure = Object.assign(new Error("private failure"), { code: "ER_LOCK_DEADLOCK", sql: "private SQL", errno: 1213 });
  let commits = 0;
  connections[0].commit = async () => { commits += 1; throw failure; };
  await assert.rejects(connection.commit(), (error) => error === failure);
  await connection.rollback();
  connection.release();
  connection.release();
  assert.equal(driver.acquisitions, 1);
  assert.equal(commits, 1);
  assert.deepEqual(connections[0].calls.map(([method]) => method), ["beginTransaction", "execute", "rollback"]);
  assert.equal(connections[0].releases, 1);
  assert.equal(pool.snapshot().errors.commit, 1);
  await pool.end();
});

test("finite FIFO queue rejects overflow before submitting business SQL", async () => {
  const { pool, driver, connections } = fixture();
  const held = await pool.getConnection();
  const second = pool.execute("UPDATE second");
  const third = pool.query("UPDATE third");
  assert.equal(pool.snapshot().gauges.queued, 2);
  await assert.rejects(pool.query("UPDATE rejected"), { code: "DB_POOL_BUSY", status: 503 });
  assert.equal(driver.acquisitions, 1);
  held.release();
  await Promise.all([second, third]);
  assert.deepEqual(connections.slice(1).map((connection) => connection.calls[0][1]), ["UPDATE second", "UPDATE third"]);
  assert.equal(pool.snapshot().errors.busy, 1);
  assert.equal(pool.snapshot().gauges.occupied, 0);
  await pool.end();
});

test("queued acquisition timeout removes the waiter and never submits its SQL", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { pool, driver } = fixture({ MYSQL_ACQUIRE_TIMEOUT_MS: 10 });
  const held = await pool.getConnection();
  const waiting = assert.rejects(pool.query("UPDATE must_not_run"), { code: "DB_ACQUIRE_TIMEOUT" });
  t.mock.timers.tick(10);
  await waiting;
  assert.equal(pool.snapshot().gauges.queued, 0);
  held.release();
  await flush();
  assert.equal(driver.acquisitions, 1);
  await pool.end();
});

test("late connection is released once; timed-out driver attempts retain bounded capacity", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { pool, driver } = fixture({ MYSQL_ACQUIRE_TIMEOUT_MS: 10 });
  const pending = deferred();
  let attempts = 0;
  driver.getConnection = () => { attempts += 1; return pending.promise; };
  const first = assert.rejects(pool.query("UPDATE never_run"), { code: "DB_ACQUIRE_TIMEOUT" });
  await flush();
  t.mock.timers.tick(10);
  await first;
  assert.equal(pool.snapshot().gauges.acquiring, 1);
  const other = assert.rejects(pool.getConnection(), { code: "DB_ACQUIRE_TIMEOUT" });
  t.mock.timers.tick(10);
  await other;
  assert.equal(attempts, 1);
  const late = connectionDouble();
  pending.resolve(late);
  await flush();
  assert.equal(late.releases, 1);
  assert.deepEqual(late.calls, []);
  assert.equal(pool.snapshot().counters.lateConnectionsReleased, 1);
  assert.equal(pool.snapshot().gauges.occupied, 0);
  await pool.end();
});

test("late rejection and synchronous acquisition failure settle safely without replay", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { pool, driver } = fixture({ MYSQL_ACQUIRE_TIMEOUT_MS: 10 });
  const failure = new Error("private driver failure");
  driver.getConnection = () => { throw failure; };
  await assert.rejects(pool.getConnection(), (error) => error === failure);
  assert.equal(pool.snapshot().gauges.occupied, 0);
  const pending = deferred();
  driver.getConnection = () => pending.promise;
  const timeout = assert.rejects(pool.getConnection(), { code: "DB_ACQUIRE_TIMEOUT" });
  await flush();
  t.mock.timers.tick(10);
  await timeout;
  pending.reject(failure);
  await flush();
  assert.equal(pool.snapshot().gauges.occupied, 0);
  assert.equal(pool.snapshot().errors.acquisition, 1);
  await pool.end();
});

test("acquisition timer cannot cancel an acquired slow query or transaction", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let time = 0;
  const { pool, connections } = fixture({ MYSQL_ACQUIRE_TIMEOUT_MS: 10 }, { now: () => time });
  const connection = await pool.getConnection();
  const pending = deferred();
  connections[0].query = () => pending.promise;
  const query = connection.query("UPDATE slow");
  time = 1000;
  t.mock.timers.tick(1000);
  assert.equal(pool.snapshot().gauges.activeQueries, 1);
  assert.equal(pool.snapshot().errors.timeout, 0);
  assert.equal(connections[0].destroyed, 0);
  const tuple = [{ affectedRows: 1 }, []];
  pending.resolve(tuple);
  assert.equal(await query, tuple);
  await connection.commit();
  connection.release();
  assert.equal(pool.snapshot().durations.query.sumMs, 1000);
  await pool.end();
});

test("query errors release pool lease, keep original error and count once", async () => {
  const { pool, driver } = fixture();
  const connection = connectionDouble();
  const error = Object.assign(new Error("private SQL secret"), { code: "ER_PARSE_ERROR", sql: "private SQL" });
  connection.query = () => { throw error; };
  driver.getConnection = async () => connection;
  await assert.rejects(pool.query("private SQL", ["private parameter"]), (failure) => failure === error);
  assert.equal(connection.releases, 1);
  assert.equal(pool.snapshot().errors.query, 1);
  assert.equal(pool.snapshot().gauges.activeQueries, 0);
  assert.equal(pool.snapshot().gauges.active, 0);
  await pool.end();
});

test("fatal disconnect, destroy and deprecated pooled end each retire a lease once", async () => {
  const { pool, connections } = fixture();
  const first = await pool.getConnection();
  connections[0].emit("error", new Error("offline"));
  first.release();
  assert.equal(connections[0].destroyed, 1);
  assert.equal(connections[0].releases, 0);
  assert.equal(pool.snapshot().gauges.active, 0);
  const second = await pool.getConnection();
  second.destroy(); second.release();
  assert.equal(connections[1].destroyed, 1);
  const third = await pool.getConnection();
  await third.end(); third.release();
  assert.equal(connections[2].releases, 1);
  await assert.rejects(third.query("UPDATE invalid"), { code: "DB_CONNECTION_RELEASED" });
  await pool.end();
});

test("nonfatal connection error retains capacity and permits rollback then destroys detached socket once", async () => {
  const { pool, connections } = fixture();
  const held = await pool.getConnection();
  await held.beginTransaction();
  connections[0].emit("error", Object.assign(new Error("statement failed"), { fatal: false }));
  assert.equal(pool.snapshot().gauges.occupied, 1);
  assert.equal(pool.snapshot().gauges.active, 1);
  await held.rollback();
  held.release(); held.destroy(); held.release();
  assert.deepEqual(connections[0].calls.map(([method]) => method), ["beginTransaction", "rollback"]);
  assert.equal(connections[0].releases, 0);
  assert.equal(connections[0].destroyed, 1);
  assert.equal(pool.snapshot().gauges.occupied, 0);
  await assert.rejects(held.query("SELECT released"), { code: "DB_CONNECTION_RELEASED" });
  await pool.end();
});

test("an explicit driver query timeout discards only a pool-owned socket, with no retry", async () => {
  const { pool, driver } = fixture();
  const raw = connectionDouble();
  const error = Object.assign(new Error("Query inactivity timeout"), { code: "PROTOCOL_SEQUENCE_TIMEOUT" });
  let calls = 0;
  raw.query = async () => { calls += 1; throw error; };
  driver.getConnection = async () => raw;
  await assert.rejects(pool.query({ sql: "UPDATE once", timeout: 10 }), (failure) => failure === error);
  assert.equal(calls, 1);
  assert.equal(raw.destroyed, 1);
  assert.equal(raw.releases, 0);
  const held = await pool.getConnection();
  await assert.rejects(held.query({ sql: "UPDATE owned_transaction", timeout: 10 }), (failure) => failure === error);
  // Caller-owned transactions retain their existing cleanup responsibility.
  assert.equal(raw.destroyed, 1);
  held.destroy();
  await pool.end();
});

test("failed release falls back to destroy without masking successful query results", async () => {
  const { pool, driver } = fixture();
  const raw = connectionDouble();
  raw.release = () => { throw new Error("private cleanup error"); };
  driver.getConnection = async () => raw;
  const result = await pool.query("SELECT 1");
  assert.equal(result[0][0].ok, true);
  assert.equal(raw.destroyed, 1);
  assert.equal(pool.snapshot().errors.cleanup, 1);
  assert.equal(pool.snapshot().gauges.occupied, 0);
  await pool.end();
});

test("shutdown rejects queued/pending acquisitions, destroys late arrivals, and is idempotent", async () => {
  const { pool, driver } = fixture();
  const pending = deferred();
  driver.getConnection = () => pending.promise;
  const first = assert.rejects(pool.getConnection(), { code: "DB_POOL_CLOSED" });
  const second = assert.rejects(pool.getConnection(), { code: "DB_POOL_CLOSED" });
  await flush();
  const ending = pool.end();
  assert.equal(pool.end(), ending);
  await Promise.all([ending, first, second]);
  const late = connectionDouble();
  pending.resolve(late);
  await flush();
  assert.equal(late.destroyed, 1);
  assert.equal(driver.ends, 1);
  assert.equal(pool.snapshot().gauges.occupied, 0);
  await assert.rejects(pool.execute("UPDATE closed"), { code: "DB_POOL_CLOSED" });
});

test("fixed histogram cardinality and detached snapshots cannot retain private payloads", async () => {
  const { pool } = fixture();
  const before = pool.snapshot();
  for (let i = 0; i < 1000; i += 1) await pool.query(`SELECT private_sql_${i}`, { secret: `secret_${i}` });
  const after = pool.snapshot();
  assert.deepEqual(Object.keys(before), Object.keys(after));
  assert.deepEqual(Object.keys(before.durations), Object.keys(after.durations));
  assert.equal(after.durations.query.buckets.length, before.durations.query.buckets.length);
  assert.equal(after.durations.query.count, 1000);
  assert.equal(after.durations.query.buckets.reduce((a, b) => a + b, 0), 1000);
  assert.doesNotMatch(JSON.stringify(after), /private_sql|secret_|SELECT|password|params|rows_examined/);
  after.durations.query.buckets.push(42);
  after.errors.query = 42;
  assert.equal(pool.snapshot().errors.query, 0);
  assert.equal(pool.snapshot().durations.query.buckets.length, before.durations.query.buckets.length);
  await pool.end();
});

test("periodic live snapshots are opt-in, unref'd, isolated from logger failure and stopped on end", async (t) => {
  const timers = [];
  t.mock.method(globalThis, "setInterval", (callback, ms) => {
    const timer = { callback, ms, unrefs: 0, unref() { this.unrefs += 1; } };
    timers.push(timer); return timer;
  });
  const cleared = [];
  t.mock.method(globalThis, "clearInterval", (timer) => { if (timer) cleared.push(timer); });
  const quiet = fixture();
  assert.equal(timers.length, 0);
  await quiet.pool.end();
  const snapshots = [];
  const { pool } = fixture({ MYSQL_METRICS_LOG_INTERVAL_MS: 1000 }, { emit: (snapshot) => snapshots.push(snapshot) });
  const held = await pool.getConnection();
  assert.equal(timers[0].ms, 1000);
  assert.equal(timers[0].unrefs, 1);
  timers[0].callback();
  assert.equal(snapshots[0].gauges.active, 1);
  held.release();
  timers[0].callback();
  assert.equal(snapshots[1].gauges.active, 0);
  await pool.end();
  assert.deepEqual(cleared, [timers[0]]);
  const broken = fixture({ MYSQL_METRICS_LOG_INTERVAL_MS: 1000 }, { emit: () => { throw new Error("log failure"); } });
  assert.doesNotThrow(() => timers[1].callback());
  await broken.pool.query("SELECT 1");
  await broken.pool.end();
});

test("application integration creates one named-placeholder pool and exports its live snapshot", async (t) => {
  const raw = fixture().driver;
  let options, creations = 0;
  t.mock.method(mysql, "createPool", (config) => { options = config; creations += 1; return raw; });
  const { pool, getDbMetricsSnapshot } = await import("../src/config/db.js");
  assert.equal(creations, 1);
  assert.equal(options.connectionLimit, 10);
  assert.equal(options.queueLimit, 50);
  assert.equal(options.waitForConnections, false);
  assert.equal(options.namedPlaceholders, true);
  const held = await pool.getConnection();
  assert.equal(getDbMetricsSnapshot().gauges.active, 1);
  held.release();
  assert.equal(getDbMetricsSnapshot().gauges.active, 0);
  assert.equal(creations, 1);
  await pool.end();
});
