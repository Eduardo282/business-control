import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearSession, hydrateSession, SESSION_CHANGED } from "./session";
import { bindSessionQueryClient, sessionQueryKey } from "./sessionQueryCache";
import { withSalesInvalidation } from "./salesCacheMutation";

vi.mock("../utils/socketManager.js", () => ({ disconnectSocket: vi.fn() }));
let client; let unbind;
const login = (kind, id) => hydrateSession(kind, { sessionId: id, user: { id }, csrfToken: `csrf-${id}`, expiresAt: "2026-10-02" });
beforeEach(() => {
  clearSession("admin"); clearSession("portal");
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 300000 } } });
  unbind = bindSessionQueryClient(client);
});
afterEach(() => { unbind(); client.clear(); vi.restoreAllMocks(); });

it("removes completed admin data before exposing a replacement identity, preserving portal", () => {
  login("admin", "A"); login("portal", "P");
  for (const resource of [["client", "123"], ["clientsDynamic"], ["contactsDynamic", "123"], ["products", "123"]]) {
    client.setQueryData(sessionQueryKey("admin", "A", ...resource), { private: "A" });
  }
  client.setQueryData(sessionQueryKey("portal", "P", "client", "123"), { private: "P" });
  const cancel = vi.spyOn(client, "cancelQueries"); const remove = vi.spyOn(client, "removeQueries");
  const exposed = vi.fn((event) => {
    if (event.detail.kind !== "admin") return;
    expect(client.getQueryCache().findAll({ queryKey: sessionQueryKey("admin", "A") })).toHaveLength(0);
    expect(client.getQueryData(sessionQueryKey("portal", "P", "client", "123"))).toEqual({ private: "P" });
  });
  window.addEventListener(SESSION_CHANGED, exposed);
  login("admin", "B"); window.removeEventListener(SESSION_CHANGED, exposed);
  expect(exposed).toHaveBeenCalledOnce();
  expect(cancel).toHaveBeenCalledWith({ queryKey: sessionQueryKey("admin", "A") }, { silent: true });
  expect(remove).toHaveBeenCalledWith({ queryKey: sessionQueryKey("admin", "A") });
});

it("logout then B login fetches the same resource instead of reusing A's five-minute cache", async () => {
  login("admin", "A");
  const fetchA = vi.fn(async () => ({ private: "A" }));
  await client.fetchQuery({ queryKey: sessionQueryKey("admin", "A", "client", "123"), queryFn: fetchA });
  clearSession("admin"); login("admin", "B");
  const fetchB = vi.fn(async () => ({ private: "B" }));
  expect(await client.fetchQuery({ queryKey: sessionQueryKey("admin", "B", "client", "123"), queryFn: fetchB })).toEqual({ private: "B" });
  expect(fetchB).toHaveBeenCalledOnce();
  expect(client.getQueryData(sessionQueryKey("admin", "A", "client", "123"))).toBeUndefined();
});

it("cancels departing requests and cannot repopulate removed data with a late result", async () => {
  login("admin", "A"); let resolve;
  const key = sessionQueryKey("admin", "A", "client", "123");
  const pending = client.fetchQuery({ queryKey: key, queryFn: () => new Promise((done) => { resolve = done; }) }).catch(() => null);
  login("admin", "B"); resolve({ private: "late-A" }); await pending;
  expect(client.getQueryData(key)).toBeUndefined();
});

it.each(["page", "facets", "detail"])("a mutation replaces the pending first %s read instead of caching its stale result", async (resource) => {
  login("admin", "A");
  const key = sessionQueryKey("admin", "A", "sales", resource);
  let finishOld, oldSignal;
  const read = vi.fn(({ signal }) => {
    if (read.mock.calls.length === 1) {
      oldSignal = signal;
      return new Promise((resolve) => { finishOld = resolve; });
    }
    return Promise.resolve({ value: "after-mutation" });
  });
  const observer = new QueryObserver(client, { queryKey: key, queryFn: read });
  const unsubscribe = observer.subscribe(() => {});
  try {
    expect(read).toHaveBeenCalledOnce();
    expect(client.getQueryData(key)).toBeUndefined();
    await withSalesInvalidation(async () => true, { kind: "admin" });
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    expect(oldSignal.aborted).toBe(true);
    await vi.waitFor(() => expect(client.getQueryData(key)).toEqual({ value: "after-mutation" }));
    finishOld({ value: "before-mutation" });
    await Promise.resolve();
    expect(client.getQueryData(key)).toEqual({ value: "after-mutation" });
    expect(client.getQueryState(key).isInvalidated).toBe(false);
  } finally { unsubscribe(); }
});

it("detail-only mutation cancels only matching sales reads and preserves other resources and sessions", async () => {
  login("admin", "A"); login("portal", "P");
  const keys = [
    sessionQueryKey("admin", "A", "sales", "detail", "1"),
    sessionQueryKey("admin", "A", "sales", "page"),
    sessionQueryKey("admin", "A", "sales", "facets"),
    sessionQueryKey("admin", "A", "products"),
    sessionQueryKey("portal", "P", "sales", "page"),
  ];
  const signals = [], finishes = [];
  const pending = keys.map((queryKey, index) => client.fetchQuery({ queryKey, queryFn: ({ signal }) => {
    signals[index] = signal;
    return new Promise((resolve) => { finishes[index] = resolve; });
  } }).catch(() => null));
  await withSalesInvalidation(async () => true, { kind: "admin", detailOnly: true });
  expect(signals.map((signal) => signal.aborted)).toEqual([true, false, false, false, false]);
  finishes.forEach((finish) => finish({ value: "original" }));
  await Promise.all(pending);
  expect(client.getQueryData(keys[0])).toBeUndefined();
  for (const key of keys.slice(1)) expect(client.getQueryData(key)).toEqual({ value: "original" });
});
