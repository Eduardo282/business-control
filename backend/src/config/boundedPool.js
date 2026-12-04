import { performance } from "node:perf_hooks";
import { assertDbOptions, DB_DEFAULTS } from "./dbOptions.js";
import { createDbMetrics } from "./dbMetrics.js";

export class DatabaseCapacityError extends Error {
  constructor(code) {
    super(code === "DB_POOL_CLOSED" ? "Database pool is closed."
      : code === "DB_CONNECTION_RELEASED" ? "Database connection has been released."
        : "Database is busy; connection acquisition did not complete. No statement was submitted.");
    this.name = "DatabaseCapacityError";
    this.code = code;
    this.status = 503;
    this.extensions = { code };
  }
}

// Own the queue: mysql2's public promise API cannot remove cancelled waiters.
export function createBoundedPool(driver, options = {}, {
  now = () => performance.now(),
  emit = (snapshot) => console.log(JSON.stringify({ event: "db_pool_metrics", ...snapshot })),
} = {}) {
  const config = Object.fromEntries(Object.entries(DB_DEFAULTS).map(([key, fallback]) => [key, options[key] ?? fallback]));
  assertDbOptions(config);
  const metrics = createDbMetrics();
  const queue = [];
  const pending = new Set();
  let occupied = 0, active = 0, activeQueries = 0, closed = false, ending;
  const snapshot = () => metrics.snapshot({
    active, acquiring: pending.size, queued: queue.length, activeQueries,
    occupied, connectionLimit: config.MYSQL_CONNECTION_LIMIT, queueLimit: config.MYSQL_QUEUE_LIMIT,
    accepting: !closed,
  });
  const logTimer = config.MYSQL_METRICS_LOG_INTERVAL_MS === 0 ? null : setInterval(() => {
    try { emit(snapshot()); } catch { /* Observability must not interrupt database work. */ }
  }, config.MYSQL_METRICS_LOG_INTERVAL_MS);
  logTimer?.unref();

  function settle(entry, error, connection) {
    if (entry.settled) return;
    entry.settled = true;
    clearTimeout(entry.timer);
    metrics.wait(now() - entry.started);
    if (error) entry.reject(error);
    else entry.resolve(connection);
  }

  function pump() {
    while (!closed && occupied < config.MYSQL_CONNECTION_LIMIT && queue.length) {
      start(queue.shift());
    }
  }

  function freeSlot() {
    occupied -= 1;
    pump();
  }

  function cleanup(connection, destroy = false) {
    try { connection[destroy ? "destroy" : "release"](); }
    catch {
      metrics.error("cleanup");
      try { connection.destroy(); } catch { metrics.error("cleanup"); }
    }
  }

  async function measure(connection, operation, args) {
    const started = now();
    activeQueries += 1;
    try { return await connection[operation](...args); }
    catch (error) { metrics.error(operation); throw error; }
    finally {
      activeQueries -= 1;
      metrics.duration(operation, now() - started);
    }
  }

  function lease(connection) {
    let released = false, destroyOnRelease = false;
    active += 1;
    function retire(action) {
      if (released) return;
      released = true;
      connection.removeListener?.("error", onDisconnect);
      connection.removeListener?.("end", onDisconnect);
      active -= 1;
      try { action?.(); } finally { freeSlot(); }
    }
    const onDisconnect = (error) => {
      // mysql2 removes pooled connections on any error, even nonfatal ones.
      // Keep the caller's transaction usable, then close the detached socket.
      if (error?.fatal === false) { destroyOnRelease = true; return; }
      retire(() => cleanup(connection, true));
    };
    connection.on?.("error", onDisconnect);
    connection.on?.("end", onDisconnect);
    return new Proxy(connection, {
      get(target, property) {
        if (property === "release") return () => retire(() => cleanup(target, destroyOnRelease));
        if (property === "destroy" || property === "close") return () => retire(() => cleanup(target, true));
        // mysql2 3.11 pooled end() is a deprecated release, not a socket close.
        if (property === "end") return async () => retire(() => cleanup(target, destroyOnRelease));
        if (["query", "execute", "beginTransaction", "commit", "rollback"].includes(property)) {
          return (...args) => released
            ? Promise.reject(new DatabaseCapacityError("DB_CONNECTION_RELEASED"))
            : measure(target, property, args);
        }
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  }

  function start(entry) {
    occupied += 1;
    pending.add(entry);
    // A timed-out driver request keeps its slot until it settles. Repeated
    // timeouts cannot accumulate unlimited background connection attempts.
    Promise.resolve().then(() => driver.getConnection()).then((connection) => {
      pending.delete(entry);
      if (entry.settled || closed) {
        cleanup(connection, closed);
        metrics.late();
        freeSlot();
        return;
      }
      metrics.acquired();
      settle(entry, null, lease(connection));
    }, (error) => {
      pending.delete(entry);
      if (!entry.settled) {
        metrics.error("acquisition");
        settle(entry, error);
      }
      freeSlot();
    });
  }

  function getConnection() {
    if (closed) {
      metrics.error("closed");
      return Promise.reject(new DatabaseCapacityError("DB_POOL_CLOSED"));
    }
    if (occupied >= config.MYSQL_CONNECTION_LIMIT && queue.length >= config.MYSQL_QUEUE_LIMIT) {
      metrics.error("busy");
      return Promise.reject(new DatabaseCapacityError("DB_POOL_BUSY"));
    }
    return new Promise((resolve, reject) => {
      const entry = { resolve, reject, started: now(), settled: false };
      entry.timer = setTimeout(() => {
        const index = queue.indexOf(entry);
        if (index !== -1) queue.splice(index, 1);
        metrics.error("timeout");
        settle(entry, new DatabaseCapacityError("DB_ACQUIRE_TIMEOUT"));
      }, config.MYSQL_ACQUIRE_TIMEOUT_MS);
      if (occupied < config.MYSQL_CONNECTION_LIMIT) start(entry);
      else queue.push(entry);
    });
  }

  async function run(operation, args) {
    const connection = await getConnection();
    try { return await connection[operation](...args); }
    catch (error) {
      // mysql2's explicit query timeout rejects before command completion.
      // Never return that still-busy pool-owned socket to another borrower.
      if (error.code === "PROTOCOL_SEQUENCE_TIMEOUT") connection.destroy();
      throw error;
    }
    finally { connection.release(); }
  }

  function end() {
    if (ending) return ending;
    closed = true;
    clearInterval(logTimer);
    for (const entry of [...queue.splice(0), ...pending]) {
      settle(entry, new DatabaseCapacityError("DB_POOL_CLOSED"));
    }
    ending = Promise.resolve().then(() => driver.end());
    return ending;
  }

  const methods = {
    getConnection, query: (...args) => run("query", args), execute: (...args) => run("execute", args),
    releaseConnection: (connection) => connection.release(), end, snapshot,
  };
  return new Proxy(methods, {
    get(target, property) {
      if (Reflect.has(target, property)) return Reflect.get(target, property);
      const value = Reflect.get(driver, property, driver);
      return typeof value === "function" ? value.bind(driver) : value;
    },
  });
}
