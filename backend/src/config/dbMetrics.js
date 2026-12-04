const BUCKETS_MS = Object.freeze([1, 5, 10, 25, 50, 100, 250, 500, 1000, 3000, 10000, 60000]);
const OPERATIONS = ["query", "execute", "beginTransaction", "commit", "rollback"];
const ERROR_KINDS = ["busy", "timeout", "acquisition", "query", "execute", "beginTransaction", "commit", "rollback", "cleanup", "closed"];
const add = (value, amount = 1) => Math.min(Number.MAX_SAFE_INTEGER, value + amount);

function histogram() {
  return { count: 0, sumMs: 0, maxMs: 0, buckets: Array(BUCKETS_MS.length + 1).fill(0) };
}

function observe(hist, duration) {
  const ms = Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Number.isFinite(duration) ? duration : 0));
  const index = BUCKETS_MS.findIndex((bound) => ms <= bound);
  hist.buckets[index < 0 ? BUCKETS_MS.length : index] = add(hist.buckets[index < 0 ? BUCKETS_MS.length : index]);
  hist.count = add(hist.count);
  hist.sumMs = add(hist.sumMs, ms);
  hist.maxMs = Math.max(hist.maxMs, ms);
}

export function createDbMetrics() {
  const acquisitionWait = histogram();
  const durations = Object.fromEntries(OPERATIONS.map((op) => [op, histogram()]));
  const errors = Object.fromEntries(ERROR_KINDS.map((kind) => [kind, 0]));
  const counters = { acquired: 0, lateConnectionsReleased: 0 };
  return {
    wait: (ms) => observe(acquisitionWait, ms),
    duration: (operation, ms) => observe(durations[operation], ms),
    error: (kind) => { errors[kind] = add(errors[kind]); },
    acquired: () => { counters.acquired = add(counters.acquired); },
    late: () => { counters.lateConnectionsReleased = add(counters.lateConnectionsReleased); },
    snapshot: (gauges) => structuredClone({
      scope: "process", bucketUpperBoundsMs: [...BUCKETS_MS, null],
      gauges, counters, errors, acquisitionWait, durations,
    }),
  };
}
