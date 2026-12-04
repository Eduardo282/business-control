import { test } from "node:test";
import assert from "node:assert/strict";
import { createMysqlAuthAttemptLimiter } from "../src/security/authAttemptLimiter.js";

function databaseHarness() {
  let rows = new Map(), time = 1700000000000, held = false;
  const queue = [], queries = [];
  const acquire = () => held ? new Promise((resolve) => queue.push(resolve)) : (held = true, Promise.resolve());
  const unlock = () => { const next = queue.shift(); if (next) next(); else held = false; };
  const database = { async getConnection() {
    let working;
    return {
      beginTransaction: async () => { working = new Map(rows); },
      commit: async () => { rows = working; }, rollback: async () => {}, release() {},
      async query(command, params = []) {
        const sql = typeof command === "string" ? command : command.sql;
        queries.push({ sql, params });
        if (sql.includes("GET_LOCK")) { await acquire(); return [[{ acquired: 1 }]]; }
        if (sql.includes("RELEASE_LOCK")) { unlock(); return [[{ released: 1 }]]; }
        if (sql.includes("AS now_ms")) {
          assert.equal(sql, "SELECT UNIX_TIMESTAMP() * 1000 AS now_ms");
          return [[{ now_ms: Math.floor(time / 1000) * 1000 }]];
        }
        if (sql.startsWith("DELETE")) {
          for (const [key, row] of working) if (row.resetAt <= time) working.delete(key);
          return [{ affectedRows: 1 }];
        }
        if (sql.includes("INSERT INTO")) {
          const [key, resetAt] = params;
          assert.equal(typeof resetAt, "number");
          working.set(key, { attempts: (working.get(key)?.attempts || 0) + 1, resetAt });
          return [{ affectedRows: 1 }];
        }
        if (sql.includes("SELECT attempts")) return [[working.get(params[0])]];
        if (sql.includes("COUNT(*)")) return [[{ total: working.size }]];
        throw new Error(`Unexpected query: ${sql}`);
      },
    };
  } };
  return { database, queries, advance: (ms) => { time += ms; }, rows: () => rows };
}
const loginAttempt = { fieldName: "login", clientIp: "192.0.2.10", args: { input: { email: "Admin@Example.test" } } };
const isLimited = (error) => error.extensions?.code === "RATE_LIMITED" && error.extensions.details.retryAfterSeconds > 0;

test("two server instances share normalized target budgets, including concurrent attempts", async () => {
  const h = databaseHarness();
  const first = createMysqlAuthAttemptLimiter({ database: h.database });
  const second = createMysqlAuthAttemptLimiter({ database: h.database });
  const results = await Promise.allSettled(Array.from({ length: 20 }, (_, index) => (index % 2 ? first : second).consume({
    ...loginAttempt, args: { input: { email: index % 2 ? " ADMIN@example.test " : "admin@example.test" } },
  })));
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 12);
  for (const result of results.filter((r) => r.status === "rejected")) assert.ok(isLimited(result.reason));
  assert.equal(h.rows().size, 3);
  for (const key of h.rows().keys()) assert.match(key, /^[a-f0-9]{64}$/);
  assert.ok(!JSON.stringify(h.queries).toLowerCase().includes("admin@example.test"));
});

test("master endpoints share a durable group budget and windows use database time", async () => {
  const h = databaseHarness();
  const a = createMysqlAuthAttemptLimiter({ database: h.database });
  const b = createMysqlAuthAttemptLimiter({ database: h.database });
  for (let i = 0; i < 10; i++) await a.consume({ fieldName: "verifyMasterPassword", clientIp: "192.0.2.10" });
  await assert.rejects(b.consume({ fieldName: "createMasterGrant", clientIp: "192.0.2.10" }), isLimited);
  h.advance(900000);
  await b.consume({ fieldName: "createMasterGrant", clientIp: "192.0.2.10" });
});

test("UTC epoch clock and durable reset timestamps never use session-local date conversion", async () => {
  const h = databaseHarness();
  await createMysqlAuthAttemptLimiter({ database: h.database }).consume(loginAttempt);
  const expected = (Math.floor(1700000000000 / 900000) + 1) * 900000;
  for (const row of h.rows().values()) assert.equal(row.resetAt, expected);
  const insert = h.queries.find(({ sql }) => sql.includes("INSERT INTO auth_attempt_windows"));
  assert.match(insert.sql, /TIMESTAMPADD\(MICROSECOND, \? \* 1000, '1970-01-01 00:00:00'\)/);
  assert.ok(!h.queries.some(({ sql }) => /SET.*time_zone|FROM_UNIXTIME/i.test(sql)));
});

test("capacity remains fail-closed instead of evicting active keys", async () => {
  const h = databaseHarness();
  const limiter = createMysqlAuthAttemptLimiter({ database: h.database, maxKeys: 3 });
  await limiter.consume(loginAttempt);
  await assert.rejects(limiter.consume({ ...loginAttempt, clientIp: "192.0.2.11" }), isLimited);
  assert.equal(h.rows().size, 3);
});

test("source budget still spans authentication endpoint groups", async () => {
  const h = databaseHarness();
  const limiter = createMysqlAuthAttemptLimiter({ database: h.database, sourceLimit: 2 });
  await limiter.consume(loginAttempt);
  await limiter.consume({ fieldName: "verifyMasterPassword", clientIp: loginAttempt.clientIp });
  await assert.rejects(limiter.consume({ fieldName: "resetPortalPassword", clientIp: loginAttempt.clientIp }), isLimited);
});

test("lock contention and storage errors fail closed with existing public rate-limit code", async () => {
  for (const acquired of [0, 1]) {
    let released = false, closed = false;
    const database = { getConnection: async () => ({
      beginTransaction: async () => {}, rollback: async () => {}, release: () => { closed = true; },
      destroy: () => { closed = true; },
      query: async (command) => {
        const sql = typeof command === "string" ? command : command.sql;
        if (sql.includes("GET_LOCK")) return [[{ acquired }]];
        if (sql.includes("RELEASE_LOCK")) { released = true; return [[{ released: 1 }]]; }
        throw new Error("database unavailable");
      },
    }) };
    await assert.rejects(createMysqlAuthAttemptLimiter({ database }).consume(loginAttempt), isLimited);
    assert.equal(released, false);
    assert.equal(closed, true);
  }
});

test("connection acquisition failure preserves the public RATE_LIMITED contract", async () => {
  const limiter = createMysqlAuthAttemptLimiter({ database: { getConnection: async () => { throw new Error("offline"); } } });
  await assert.rejects(limiter.consume(loginAttempt), isLimited);
});

for (const cleanup of ["rollback", "lock-release"]) {
  test(`${cleanup} failure discards the connection without masking RATE_LIMITED`, async () => {
    let destroyed = false, released = false;
    const database = { getConnection: async () => ({
      beginTransaction: async () => {}, commit: async () => {},
      rollback: async () => { if (cleanup === "rollback") throw new Error("rollback offline"); },
      destroy: () => { destroyed = true; }, release: () => { released = true; },
      query: async ({ sql, timeout }) => {
        assert.equal(timeout, 3000);
        if (sql.includes("GET_LOCK")) return [[{ acquired: 1 }]];
        if (sql.includes("AS now_ms")) return [[{ now_ms: 1700000000000 }]];
        if (sql.includes("SELECT attempts")) return [[{ attempts: cleanup === "rollback" ? 999 : 1 }]];
        if (sql.includes("COUNT(*)")) return [[{ total: 3 }]];
        if (sql.includes("RELEASE_LOCK")) throw new Error("release offline");
        return [{ affectedRows: 1 }];
      },
    }) };
    await assert.rejects(createMysqlAuthAttemptLimiter({ database }).consume(loginAttempt), isLimited);
    assert.equal(destroyed, true);
    assert.equal(released, false);
  });
}
