export const DB_DEFAULTS = Object.freeze({
  MYSQL_CONNECTION_LIMIT: 10,
  // Bounded overload protection, not a measured optimal queue size.
  MYSQL_QUEUE_LIMIT: 50,
  MYSQL_ACQUIRE_TIMEOUT_MS: 3000,
  MYSQL_CONNECT_TIMEOUT_MS: 10000,
  MYSQL_METRICS_LOG_INTERVAL_MS: 0,
});

const ranges = {
  MYSQL_CONNECTION_LIMIT: [1, 100],
  MYSQL_QUEUE_LIMIT: [1, 1000],
  MYSQL_ACQUIRE_TIMEOUT_MS: [1, 60000],
  MYSQL_CONNECT_TIMEOUT_MS: [1, 60000],
  MYSQL_METRICS_LOG_INTERVAL_MS: [1000, 3600000],
};

export function readDbOptions(source = process.env) {
  return Object.fromEntries(Object.entries(DB_DEFAULTS).map(([key, fallback]) => [
    key, source[key] === undefined ? fallback : Number(source[key]),
  ]));
}

export function dbOptionErrors(options) {
  return Object.entries(ranges).flatMap(([key, [min, max]]) => {
    const value = options[key];
    if (key === "MYSQL_METRICS_LOG_INTERVAL_MS" && value === 0) return [];
    return Number.isSafeInteger(value) && value >= min && value <= max ? [] : [
      `${key} must be an integer between ${min} and ${max}${key === "MYSQL_METRICS_LOG_INTERVAL_MS" ? " (or 0 to disable)" : ""}`,
    ];
  });
}

export function assertDbOptions(options) {
  const errors = dbOptionErrors(options);
  if (errors.length) throw new Error(`Invalid database configuration:\n- ${errors.join("\n- ")}`);
}
