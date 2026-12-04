import { isCurrentSession } from "./session";

const clients = new Set();

export function bindSessionQueryClient(client) {
  clients.add(client);
  return () => clients.delete(client);
}

export function sessionQueryKey(kind, sessionId, ...resource) {
  return ["session", kind, sessionId, ...resource];
}

export async function invalidateSalesResources(snapshot, { detailOnly = false } = {}) {
  if (!snapshot?.sessionId) return;
  const queryKey = sessionQueryKey(snapshot.kind, snapshot.sessionId, "sales");
  const filters = { queryKey,
    ...(detailOnly ? { predicate: (query) => query.queryKey[4] === "detail" } : {}),
  };
  await Promise.all([...clients].map(async (client) => {
    // Invalidation alone reuses an in-flight initial fetch with no cached data.
    await client.cancelQueries(filters, { silent: true });
    if (!isCurrentSession(snapshot)) return;
    void client.invalidateQueries(filters).catch(() => {});
  }));
}

export function clearSessionQueryCache(kind, sessionId) {
  if (!sessionId) return;
  const filters = { queryKey: sessionQueryKey(kind, sessionId) };
  for (const client of clients) {
    // Cancellation starts synchronously; removal must precede identity exposure.
    void client.cancelQueries(filters, { silent: true }).catch(() => {});
    client.removeQueries(filters);
  }
}
