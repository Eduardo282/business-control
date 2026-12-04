import { useState } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useSalesPage } from "./useSalesPage";
import { useCachedSale } from "./useCachedSale";
import { getSalesFacetsApi, listSalesPageApi } from "../actionsAPI/salesPage.api";
import { getSaleApi } from "../actionsAPI/sales.api";
import { getPortalSaleApi } from "../actionsAPI/portal.api";
import { clearSession, getSessionSnapshot, hydrateSession } from "../services/session";
import { bindSessionQueryClient, invalidateSalesResources, sessionQueryKey } from "../services/sessionQueryCache";

vi.mock("../actionsAPI/salesPage.api", () => ({ getSalesFacetsApi: vi.fn(), listSalesPageApi: vi.fn() }));
vi.mock("../actionsAPI/sales.api", () => ({ getSaleApi: vi.fn() }));
vi.mock("../actionsAPI/portal.api", () => ({ getPortalSaleApi: vi.fn() }));
vi.mock("../utils/socketManager.js", () => ({ disconnectSocket: vi.fn() }));
let client, unbind;
const login = (kind, id) => hydrateSession(kind, { sessionId: id, user: { id }, csrfToken: "csrf", expiresAt: "2030-01-01" });
const wrapper = ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
const usePage = (props) => {
  const [pageIndex, setPageIndex] = useState(props.initialPage || 0);
  return { ...useSalesPage({ ...props, pageIndex, pageSize: 5, setPageIndex }), pageIndex, setPageIndex };
};
beforeEach(() => {
  vi.clearAllMocks(); clearSession("admin"); clearSession("portal"); login("admin", "A"); login("portal", "P");
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); unbind = bindSessionQueryClient(client);
  listSalesPageApi.mockResolvedValue({ rows: [{ id: "old-row" }], totalCount: 12 });
  getSalesFacetsApi.mockResolvedValue({ clients: ["Off-page client"], folios: ["Off-page folio"], statuses: ["GENERADA"] });
});
afterEach(() => { unbind(); client.clear(); });

it("uses immutable page inputs/timezone and lazy independent cached facets with modest freshness", async () => {
  const hook = renderHook(usePage, { wrapper, initialProps: { q: "", facetsRequested: false } });
  await waitFor(() => expect(hook.result.current.loading).toBe(false));
  expect(getSalesFacetsApi).not.toHaveBeenCalled();
  expect(listSalesPageApi.mock.calls[0][0]).toMatchObject({ limit: 5, offset: 0, q: "", timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
  expect(listSalesPageApi.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  hook.rerender({ q: "", facetsRequested: true });
  await waitFor(() => expect(hook.result.current.facets.clients).toEqual(["Off-page client"]));
  hook.rerender({ q: "", facetsRequested: false }); hook.rerender({ q: "", facetsRequested: true });
  expect(getSalesFacetsApi).toHaveBeenCalledTimes(1);
  const query = client.getQueryCache().find({ queryKey: sessionQueryKey("admin", "A", "sales", "facets") });
  expect(query.options).toMatchObject({ staleTime: 30000, refetchOnWindowFocus: true, refetchOnMount: true });
});

it("hides old criteria rows during debounce and resets to page zero when new search becomes active", async () => {
  const hook = renderHook(usePage, { wrapper, initialProps: { q: "", initialPage: 1 } });
  await waitFor(() => expect(hook.result.current.rows).toHaveLength(1));
  let finish;
  listSalesPageApi.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  hook.rerender({ q: "target", initialPage: 1 });
  expect(hook.result.current.rows).toEqual([]); expect(hook.result.current.loading).toBe(true);
  await waitFor(() => expect(listSalesPageApi).toHaveBeenCalledTimes(2));
  expect(listSalesPageApi.mock.calls[1][0]).toMatchObject({ q: "target", offset: 0 });
  expect(hook.result.current.pageIndex).toBe(0);
  await act(async () => finish({ rows: [{ id: "new-match" }], totalCount: 1 }));
  await waitFor(() => expect(hook.result.current.rows[0].id).toBe("new-match"));
});

it("clamps a removed last page using the scoped count then refetches the new page", async () => {
  listSalesPageApi.mockResolvedValueOnce({ rows: [], totalCount: 5 }).mockResolvedValueOnce({ rows: [{ id: "remaining" }], totalCount: 5 });
  const hook = renderHook(usePage, { wrapper, initialProps: { q: "", initialPage: 1 } });
  await waitFor(() => expect(hook.result.current.rows[0]?.id).toBe("remaining"));
  expect(hook.result.current.pageIndex).toBe(0);
  expect(listSalesPageApi.mock.calls.map(([input]) => input.offset)).toEqual([5, 0]);
});

it("cancels and rejects late old-session page results, with portal isolation", async () => {
  let finish; listSalesPageApi.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const hook = renderHook(usePage, { wrapper, initialProps: { q: "" } });
  await waitFor(() => expect(listSalesPageApi).toHaveBeenCalledTimes(1));
  const signal = listSalesPageApi.mock.calls[0][1].signal;
  listSalesPageApi.mockResolvedValue({ rows: [{ id: "B-row" }], totalCount: 1 });
  act(() => login("admin", "B"));
  expect(hook.result.current.rows).toEqual([]);
  await waitFor(() => expect(hook.result.current.rows[0]?.id).toBe("B-row"));
  expect(signal.aborted).toBe(true);
  await act(async () => finish({ rows: [{ id: "private-A" }], totalCount: 1 }));
  expect(hook.result.current.rows[0].id).toBe("B-row");
  expect(client.getQueryCache().findAll({ queryKey: sessionQueryKey("admin", "A") })).toHaveLength(0);
  const portal = renderHook(usePage, { wrapper, initialProps: { kind: "portal", q: "" } });
  await waitFor(() => expect(portal.result.current.loading).toBe(false));
  expect(listSalesPageApi.mock.calls.at(-1)[1].kind).toBe("portal");
  expect(getSalesFacetsApi).not.toHaveBeenCalled();
});

it("detail cache keeps full data and session/kind separation, forwards signal and blocks stale setter", async () => {
  getSaleApi.mockResolvedValue({ id: "1", items: [{ quantity: 3 }], email_sent_at: null });
  getPortalSaleApi.mockResolvedValue({ id: "1", items: [{ quantity: 9 }] });
  const admin = renderHook(() => useCachedSale("1", "admin"), { wrapper });
  const portal = renderHook(() => useCachedSale("1", "portal"), { wrapper });
  await waitFor(() => expect(admin.result.current.sale?.items[0].quantity).toBe(3));
  await waitFor(() => expect(portal.result.current.sale?.items[0].quantity).toBe(9));
  expect(getSaleApi.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  const staleSetter = admin.result.current.setSale;
  act(() => clearSession("admin")); act(() => staleSetter({ id: "private-A" }));
  expect(client.getQueryData(sessionQueryKey("admin", "A", "sales", "detail", "1"))).toBeUndefined();
  expect(portal.result.current.sale.items[0].quantity).toBe(9);
});

it.each(["FORBIDDEN", "NOT_FOUND", "null"])("a captured detail setter cannot revive detail after %s", async (code) => {
  getSaleApi.mockResolvedValueOnce({ id: "1", email_sent_at: null });
  const hook = renderHook(() => useCachedSale("1", "admin"), { wrapper });
  await waitFor(() => expect(hook.result.current.sale?.id).toBe("1"));
  const setter = hook.result.current.setSale;
  if (code === "null") getSaleApi.mockResolvedValueOnce(null);
  else getSaleApi.mockRejectedValueOnce(Object.assign(new Error("detail revoked"), { code }));
  await act(async () => client.refetchQueries({ queryKey: sessionQueryKey("admin", "A", "sales", "detail", "1"), exact: true }));
  await waitFor(() => expect(hook.result.current.sale).toBeNull());
  act(() => setter({ id: "1", email_sent_at: "late-receipt" }));
  expect(hook.result.current.sale).toBeNull();
  expect(client.getQueryData(sessionQueryKey("admin", "A", "sales", "detail", "1"))?.email_sent_at).not.toBe("late-receipt");
});

it("a null detail stays missing after network failure and a captured setter until a successful read", async () => {
  const queryKey = sessionQueryKey("admin", "A", "sales", "detail", "1");
  getSaleApi.mockResolvedValueOnce({ id: "1", email_sent_at: null });
  const hook = renderHook(() => useCachedSale("1", "admin"), { wrapper });
  await waitFor(() => expect(hook.result.current.sale?.id).toBe("1"));
  const setter = hook.result.current.setSale;
  getSaleApi.mockResolvedValueOnce(null);
  await act(async () => client.refetchQueries({ queryKey, exact: true }));
  await waitFor(() => expect(hook.result.current.sale).toBeNull());
  getSaleApi.mockRejectedValueOnce(Object.assign(new Error("offline after deletion"), { code: "NETWORK_ERROR" }));
  await act(async () => client.refetchQueries({ queryKey, exact: true }));
  await waitFor(() => expect(hook.result.current.error).toBe("offline after deletion"));
  expect(client.getQueryState(queryKey)).toMatchObject({ status: "error", data: null });
  act(() => setter({ id: "1", email_sent_at: "late-receipt" }));
  expect(client.getQueryData(queryKey)).toBeNull();
  expect(hook.result.current.sale).toBeNull();
  getSaleApi.mockResolvedValueOnce({ id: "1", email_sent_at: "authorized-receipt" });
  await act(async () => client.refetchQueries({ queryKey, exact: true }));
  await waitFor(() => expect(hook.result.current.sale?.email_sent_at).toBe("authorized-receipt"));
  act(() => setter((current) => ({ ...current, email_sent_at: "new-receipt" })));
  expect(client.getQueryData(queryKey).email_sent_at).toBe("new-receipt");
});

it("terminal quarantine is shared by observers but isolated by detail key and session kind", async () => {
  getSaleApi.mockImplementation(async (id) => ({ id, email_sent_at: "accepted" }));
  getPortalSaleApi.mockResolvedValue({ id: "1", email_sent_at: "portal-accepted" });
  const first = renderHook(() => useCachedSale("1", "admin"), { wrapper });
  const second = renderHook(() => useCachedSale("1", "admin"), { wrapper });
  const other = renderHook(() => useCachedSale("2", "admin"), { wrapper });
  const portal = renderHook(() => useCachedSale("1", "portal"), { wrapper });
  await waitFor(() => expect(first.result.current.sale?.id).toBe("1"));
  await waitFor(() => expect(second.result.current.sale?.id).toBe("1"));
  await waitFor(() => expect(other.result.current.sale?.id).toBe("2"));
  await waitFor(() => expect(portal.result.current.sale?.email_sent_at).toBe("portal-accepted"));
  const setter = second.result.current.setSale;
  const queryKey = sessionQueryKey("admin", "A", "sales", "detail", "1");
  getSaleApi.mockRejectedValueOnce(Object.assign(new Error("forbidden"), { code: "FORBIDDEN" }));
  await act(async () => client.refetchQueries({ queryKey, exact: true }));
  getSaleApi.mockRejectedValueOnce(Object.assign(new Error("offline"), { code: "NETWORK_ERROR" }));
  await act(async () => client.refetchQueries({ queryKey, exact: true }));
  await waitFor(() => expect(first.result.current.sale).toBeNull());
  await waitFor(() => expect(second.result.current.sale).toBeNull());
  act(() => setter({ id: "1", email_sent_at: "late" }));
  expect(client.getQueryData(queryKey)).toBeNull();
  expect(other.result.current.sale.id).toBe("2");
  expect(portal.result.current.sale.email_sent_at).toBe("portal-accepted");
  act(() => login("admin", "B"));
  await waitFor(() => expect(first.result.current.sale?.email_sent_at).toBe("accepted"));
  act(() => setter({ id: "1", email_sent_at: "old-session" }));
  expect(client.getQueryData(queryKey)).toBeUndefined();
  expect(client.getQueryData(sessionQueryKey("admin", "B", "sales", "detail", "1")).email_sent_at).toBe("accepted");
});

it.each([
  Object.assign(new Error("late forbidden"), { code: "FORBIDDEN" }),
  Object.assign(new Error("late Axios abort"), { code: "NETWORK_ERROR", status: 403 }),
  new Error("late plain abort"), new DOMException("late DOM abort", "AbortError"),
])("invalidation cancellation cannot quarantine fresh detail on a late rejected read: %s", async (failure) => {
  const queryKey = sessionQueryKey("admin", "A", "sales", "detail", "1");
  getSaleApi.mockResolvedValueOnce({ id: "1", email_sent_at: "accepted" });
  const hook = renderHook(() => useCachedSale("1", "admin"), { wrapper });
  await waitFor(() => expect(hook.result.current.sale?.email_sent_at).toBe("accepted"));
  let rejectOld, oldSignal;
  getSaleApi.mockImplementationOnce((_id, { signal }) => {
    oldSignal = signal;
    return new Promise((_resolve, reject) => { rejectOld = reject; });
  });
  act(() => { void client.refetchQueries({ queryKey, exact: true }); });
  await waitFor(() => expect(rejectOld).toBeTypeOf("function"));
  getSaleApi.mockResolvedValueOnce({ id: "1", email_sent_at: "fresh-authorized" });
  await act(async () => invalidateSalesResources(getSessionSnapshot("admin"), { detailOnly: true }));
  expect(oldSignal.aborted).toBe(true);
  await waitFor(() => expect(hook.result.current.sale?.email_sent_at).toBe("fresh-authorized"));
  await act(async () => rejectOld(failure));
  expect(client.getQueryState(queryKey)).toMatchObject({ status: "success", data: { email_sent_at: "fresh-authorized" } });
  expect(hook.result.current.sale.email_sent_at).toBe("fresh-authorized");
});

it("a retired query's late terminal failure cannot quarantine a replacement with the same key", async () => {
  const queryKey = sessionQueryKey("admin", "A", "sales", "detail", "1");
  getSaleApi.mockResolvedValueOnce({ id: "1", email_sent_at: "accepted" });
  const oldHook = renderHook(() => useCachedSale("1", "admin"), { wrapper });
  await waitFor(() => expect(oldHook.result.current.sale?.id).toBe("1"));
  const setter = oldHook.result.current.setSale;
  let rejectOld;
  getSaleApi.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectOld = reject; }));
  act(() => { void client.refetchQueries({ queryKey, exact: true }); });
  await waitFor(() => expect(rejectOld).toBeTypeOf("function"));
  oldHook.unmount();
  act(() => client.removeQueries({ queryKey, exact: true }));
  act(() => setter({ id: "1", email_sent_at: "must-not-recreate" }));
  expect(client.getQueryState(queryKey)).toBeUndefined();
  getSaleApi.mockResolvedValueOnce({ id: "1", email_sent_at: "replacement" });
  const freshHook = renderHook(() => useCachedSale("1", "admin"), { wrapper });
  await waitFor(() => expect(freshHook.result.current.sale?.email_sent_at).toBe("replacement"));
  await act(async () => rejectOld(Object.assign(new Error("retired forbidden"), { code: "FORBIDDEN" })));
  expect(client.getQueryState(queryKey)).toMatchObject({ status: "success", data: { email_sent_at: "replacement" } });
});

it("a cancelled read's late terminal failure preserves cached detail while the fresh read is pending", async () => {
  const queryKey = sessionQueryKey("admin", "A", "sales", "detail", "1");
  getSaleApi.mockResolvedValueOnce({ id: "1", email_sent_at: "accepted" });
  const hook = renderHook(() => useCachedSale("1", "admin"), { wrapper });
  await waitFor(() => expect(hook.result.current.sale?.email_sent_at).toBe("accepted"));
  let rejectOld, finishFresh;
  getSaleApi.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectOld = reject; }));
  act(() => { void client.refetchQueries({ queryKey, exact: true }); });
  await waitFor(() => expect(rejectOld).toBeTypeOf("function"));
  getSaleApi.mockImplementationOnce(() => new Promise((resolve) => { finishFresh = resolve; }));
  await act(async () => invalidateSalesResources(getSessionSnapshot("admin"), { detailOnly: true }));
  await waitFor(() => expect(finishFresh).toBeTypeOf("function"));
  await act(async () => rejectOld(Object.assign(new Error("cancelled forbidden"), { code: "FORBIDDEN" })));
  expect(client.getQueryState(queryKey)).toMatchObject({ fetchStatus: "fetching", data: { email_sent_at: "accepted" } });
  expect(hook.result.current.sale.email_sent_at).toBe("accepted");
  await act(async () => finishFresh({ id: "1", email_sent_at: "fresh" }));
  await waitFor(() => expect(hook.result.current.sale?.email_sent_at).toBe("fresh"));
});

it("a retired session's late terminal failure cannot recreate its cache or affect the new session", async () => {
  getSaleApi.mockResolvedValueOnce({ id: "1", email_sent_at: "accepted-A" });
  const hook = renderHook(() => useCachedSale("1", "admin"), { wrapper });
  await waitFor(() => expect(hook.result.current.sale?.email_sent_at).toBe("accepted-A"));
  const setter = hook.result.current.setSale;
  const oldKey = sessionQueryKey("admin", "A", "sales", "detail", "1");
  let rejectOld;
  getSaleApi.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectOld = reject; }));
  act(() => { void client.refetchQueries({ queryKey: oldKey, exact: true }); });
  await waitFor(() => expect(rejectOld).toBeTypeOf("function"));
  getSaleApi.mockResolvedValueOnce({ id: "1", email_sent_at: "accepted-B" });
  act(() => login("admin", "B"));
  await waitFor(() => expect(hook.result.current.sale?.email_sent_at).toBe("accepted-B"));
  await act(async () => rejectOld(Object.assign(new Error("retired forbidden"), { code: "FORBIDDEN" })));
  act(() => setter({ id: "1", email_sent_at: "late-A" }));
  expect(client.getQueryState(oldKey)).toBeUndefined();
  expect(client.getQueryState(sessionQueryKey("admin", "B", "sales", "detail", "1")))
    .toMatchObject({ status: "success", data: { email_sent_at: "accepted-B" } });
});
