import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
import { rateLimited } from "../errors/appErrors.js";
import { normalizeClientAddress } from "./clientAddress.js";
import { pool } from "../config/db.js";

const RULES = Object.freeze({
  login: { group: "login", limit: 120, targetLimit: 12 },
  loginContact: { group: "login", limit: 120, targetLimit: 12 },
  verifyMasterPassword: { group: "master", limit: 10 },
  createMasterGrant: { group: "master", limit: 10 },
  registerUser: { group: "register", limit: 20, targetLimit: 5 },
  requestPortalPasswordReset: { group: "recovery", limit: 20, targetLimit: 3 },
  resetPortalPassword: { group: "reset", limit: 10 },
  changePortalPassword: { group: "password-change", limit: 10, targetLimit: 5 },
});

function keyFor(...parts) {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

async function databaseDeadline(operation, timeoutMs = 3000) {
  let timer;
  try {
    return await Promise.race([operation, new Promise((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error("Authentication storage timeout")), timeoutMs);
    })]);
  } finally { clearTimeout(timer); }
}

async function acquireConnection(database) {
  let expired = false;
  const pending = database.getConnection();
  pending.then((connection) => { if (expired) connection.release(); }, () => {});
  try { return await databaseDeadline(pending); }
  catch (error) { expired = true; throw error; }
}

// Single-process fixed windows. Counters are shared across requests, not replicas.
export function createAuthAttemptLimiter({ now = () => performance.now(), windowMs = 15 * 60 * 1000,
  maxKeys = 10000, sourceLimit = 120 } = {}) {
  for (const value of [windowMs, maxKeys, sourceLimit]) {
    if (!Number.isSafeInteger(value) || value < 1) throw new Error("Invalid authentication limiter configuration");
  }
  const counters = new Map();
  let resetAt = now() + windowMs;
  return {
    consume({ fieldName, clientIp, args = {} }) {
      if (!Object.hasOwn(RULES, fieldName)) return;
      const time = now();
      if (time >= resetAt) { counters.clear(); resetAt = time + windowMs; }
      const retryAfterSeconds = Math.max(1, Math.ceil((resetAt - time) / 1000));
      const source = normalizeClientAddress(clientIp);
      const rule = RULES[fieldName];
      const budgets = [
        { key: keyFor("source", source), limit: sourceLimit },
        { key: keyFor(rule.group, source), limit: rule.limit },
      ];
      const identifier = args.input?.email ?? args.email ?? args.contactId;
      if (rule.targetLimit && typeof identifier === "string") {
        const target = identifier.slice(0, 320).trim().toLowerCase();
        budgets.push({ key: keyFor(rule.group, source, target), limit: rule.targetLimit });
      }
      const newKeys = budgets.filter(({ key }) => !counters.has(key)).length;
      // Fail closed at capacity; evicting live counters would let key churn bypass limits.
      if (counters.size + newKeys > maxKeys || budgets.some(({ key, limit }) => (counters.get(key) || 0) >= limit)) {
        throw rateLimited(retryAfterSeconds);
      }
      for (const { key } of budgets) counters.set(key, (counters.get(key) || 0) + 1);
    },
  };
}

export function createMysqlAuthAttemptLimiter({ database = pool, windowMs = 15 * 60 * 1000,
  maxKeys = 10000, sourceLimit = 120 } = {}) {
  for (const value of [windowMs, maxKeys, sourceLimit]) {
    if (!Number.isSafeInteger(value) || value < 1) throw new Error("Invalid authentication limiter configuration");
  }
  return {
    async consume({ fieldName, clientIp, args = {} }) {
      if (!Object.hasOwn(RULES, fieldName)) return;
      const rule = RULES[fieldName];
      const source = normalizeClientAddress(clientIp);
      const budgets = [{ key: keyFor("source", source), limit: sourceLimit },
        { key: keyFor(rule.group, source), limit: rule.limit }];
      const identifier = args.input?.email ?? args.email ?? args.contactId;
      if (rule.targetLimit && typeof identifier === "string") {
        budgets.push({ key: keyFor(rule.group, source, identifier.slice(0, 320).trim().toLowerCase()), limit: rule.targetLimit });
      }
      budgets.sort((a, b) => a.key.localeCompare(b.key));
      let connection;
      try { connection = await acquireConnection(database); }
      catch { throw rateLimited(Math.ceil(windowMs / 1000)); }
      const query = (sql, values) => connection.query({ sql, timeout: 3000 }, values);
      let locked = false, started = false, discard = false, failure;
      let retryAfter = Math.ceil(windowMs / 1000);
      try {
        const [lock] = await query("SELECT GET_LOCK(CONCAT('bc-auth:', LEFT(SHA2(DATABASE(), 256), 48)), 2) AS acquired");
        locked = Number(lock[0]?.acquired) === 1;
        if (!locked) throw rateLimited(retryAfter);
        started = true;
        await databaseDeadline(connection.beginTransaction());
        const [clock] = await query("SELECT UNIX_TIMESTAMP() * 1000 AS now_ms");
        const time = Number(clock[0].now_ms);
        const resetAt = (Math.floor(time / windowMs) + 1) * windowMs;
        retryAfter = Math.max(1, Math.ceil((resetAt - time) / 1000));
        await query("DELETE FROM auth_attempt_windows WHERE reset_at <= UTC_TIMESTAMP(3)");
        for (const budget of budgets) {
          await query(`INSERT INTO auth_attempt_windows (budget_key, attempts, reset_at)
            VALUES (?, 1, TIMESTAMPADD(MICROSECOND, ? * 1000, '1970-01-01 00:00:00'))
            ON DUPLICATE KEY UPDATE attempts = attempts + 1`, [budget.key, resetAt]);
          const [rows] = await query("SELECT attempts FROM auth_attempt_windows WHERE budget_key = ?", [budget.key]);
          if (rows[0].attempts > budget.limit) throw rateLimited(retryAfter);
        }
        const [count] = await query("SELECT COUNT(*) AS total FROM auth_attempt_windows");
        if (Number(count[0].total) > maxKeys) throw rateLimited(retryAfter);
        await databaseDeadline(connection.commit());
        started = false;
      } catch (error) {
        failure = error.extensions?.code === "RATE_LIMITED" ? error : rateLimited(retryAfter);
        discard = error.extensions?.code !== "RATE_LIMITED";
        if (started) {
          try { await databaseDeadline(connection.rollback()); }
          catch { discard = true; }
        }
      } finally {
        try {
          if (locked && !discard) {
            const [released] = await query("SELECT RELEASE_LOCK(CONCAT('bc-auth:', LEFT(SHA2(DATABASE(), 256), 48))) AS released");
            if (Number(released[0]?.released) !== 1) { discard = true; failure ||= rateLimited(retryAfter); }
          }
        } catch { discard = true; failure ||= rateLimited(retryAfter); }
        if (discard) { connection.destroy?.(); if (!connection.destroy) connection.release(); }
        else connection.release();
      }
      if (failure) throw failure;
    },
  };
}

export const authAttemptLimiter = createMysqlAuthAttemptLimiter();
