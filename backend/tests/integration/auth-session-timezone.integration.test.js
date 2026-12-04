import test from "node:test";
import assert from "node:assert/strict";
import { pool } from "../../src/config/db.js";
import { createMysqlAuthAttemptLimiter } from "../../src/security/authAttemptLimiter.js";
import { prepareIsolatedTestDatabase, assertSafeTestDatabaseName } from "../helpers/testDatabase.js";

test.before(async () => {
  assert.equal(process.env.NODE_ENV, "test");
  assert.equal(process.env.RUN_INTEGRATION_TESTS, "true");
  const expected = assertSafeTestDatabaseName(process.env.MYSQL_TEST_DATABASE);
  assert.equal(process.env.MYSQL_DATABASE, expected);
  await prepareIsolatedTestDatabase();
});
test.after(async () => { await pool.end(); });
test.beforeEach(async () => { await pool.query("DELETE FROM auth_attempt_windows"); });

for (const timeZone of ["+05:00", "-06:00"]) {
  test(`limiter persists the correct UTC 15-minute boundary with SQL session timezone ${timeZone}`, async () => {
    const connection = await pool.getConnection();
    let originalZone, discarded = false, observedEpoch;
    try {
      const [zones] = await connection.query("SELECT @@session.time_zone AS time_zone");
      originalZone = zones[0].time_zone;
      await connection.query("SET SESSION time_zone = ?", [timeZone]);
      const database = { getConnection: async () => ({
        query: async (...args) => {
          const result = await connection.query(...args);
          if (args[0]?.sql === "SELECT UNIX_TIMESTAMP() * 1000 AS now_ms") observedEpoch = Number(result[0][0].now_ms);
          return result;
        },
        beginTransaction: () => connection.beginTransaction(),
        commit: () => connection.commit(), rollback: () => connection.rollback(),
        release() {}, destroy() { discarded = true; connection.destroy(); },
      }) };
      await createMysqlAuthAttemptLimiter({ database }).consume({
        fieldName: "login", clientIp: "192.0.2.20", args: { input: { email: "timezone@example.test" } },
      });
      assert.ok(Number.isSafeInteger(observedEpoch));
      const expected = (Math.floor(observedEpoch / 900000) + 1) * 900000;
      const [rows] = await connection.query(`SELECT
        TIMESTAMPDIFF(MICROSECOND, '1970-01-01 00:00:00', reset_at) DIV 1000 AS reset_ms
        FROM auth_attempt_windows`);
      assert.equal(rows.length, 3);
      for (const row of rows) {
        assert.equal(Number(row.reset_ms), expected);
        assert.ok(Number(row.reset_ms) > observedEpoch && Number(row.reset_ms) - observedEpoch <= 900000);
      }
      const [zonesAfter] = await connection.query("SELECT @@session.time_zone AS time_zone");
      assert.equal(zonesAfter[0].time_zone, timeZone);
    } finally {
      if (!discarded) {
        try { if (originalZone !== undefined) await connection.query("SET SESSION time_zone = ?", [originalZone]); }
        finally { connection.release(); }
      }
    }
  });
}
