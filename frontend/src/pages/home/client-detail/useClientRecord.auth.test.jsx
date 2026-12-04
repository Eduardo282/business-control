import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useClientRecord } from "./useClientRecord";
import { clearSession, hydrateSession } from "../../../services/session";
import { bindSessionQueryClient, sessionQueryKey } from "../../../services/sessionQueryCache";
import { getClientApi, listClientsDynamicApi } from "../../../actionsAPI/clients.api";
import { listContactsDynamicByClientApi } from "../../../actionsAPI/contacts.api";
import { listProductsApi } from "../../../actionsAPI/products.api";

vi.mock("../../../actionsAPI/clients.api", () => ({ getClientApi: vi.fn(), listClientsDynamicApi: vi.fn(), updateClientDynamicApi: vi.fn(), deleteClientApi: vi.fn() }));
vi.mock("../../../actionsAPI/contacts.api", () => ({ listContactsDynamicByClientApi: vi.fn() }));
vi.mock("../../../actionsAPI/products.api", () => ({ listProductsApi: vi.fn() }));
vi.mock("../../../utils/socketManager.js", () => ({ disconnectSocket: vi.fn() }));
let queryClient; let unbind;
const login = (id) => hydrateSession("admin", { sessionId: id, user: { id }, csrfToken: `csrf-${id}`, expiresAt: "2026-10-02" });
beforeEach(() => {
  clearSession("admin"); clearSession("portal"); vi.clearAllMocks();
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 300000 } } });
  unbind = bindSessionQueryClient(queryClient);
  listClientsDynamicApi.mockResolvedValue({ columns: [], rows: [] });
  listContactsDynamicByClientApi.mockResolvedValue({ columns: [], rows: [] });
  listProductsApi.mockResolvedValue([]);
});
afterEach(() => { cleanup(); unbind(); queryClient.clear(); vi.restoreAllMocks(); });

it("partitions all four queries and their reload invalidations across A and B", async () => {
  login("A");
  getClientApi.mockResolvedValueOnce({ id: "123", business_name: "Private A" })
    .mockResolvedValue({ id: "123", business_name: "Private B" });
  const wrapper = ({ children }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  const view = renderHook(() => useClientRecord({ clientId: "123", navigate: vi.fn() }), { wrapper });
  await waitFor(() => expect(view.result.current.client?.business_name).toBe("Private A"));
  const portalKey = sessionQueryKey("portal", "P", "client", "123");
  queryClient.setQueryData(portalKey, "portal-unchanged");
  act(() => { clearSession("admin"); login("B"); });
  expect(view.result.current.client?.business_name).not.toBe("Private A");
  await waitFor(() => expect(view.result.current.client?.business_name).toBe("Private B"));
  for (const resource of [["client", "123"], ["clientsDynamic"], ["contactsDynamic", "123"], ["products", "123"]]) {
    expect(queryClient.getQueryState(sessionQueryKey("admin", "A", ...resource))).toBeUndefined();
    expect(queryClient.getQueryState(sessionQueryKey("admin", "B", ...resource))).toBeDefined();
  }
  const invalidate = vi.spyOn(queryClient, "invalidateQueries");
  act(() => view.result.current.load());
  expect(invalidate.mock.calls.map(([filters]) => filters.queryKey)).toEqual([
    sessionQueryKey("admin", "B", "client", "123"), sessionQueryKey("admin", "B", "clientsDynamic"),
    sessionQueryKey("admin", "B", "contactsDynamic", "123"), sessionQueryKey("admin", "B", "products", "123"),
  ]);
  expect(queryClient.getQueryData(portalKey)).toBe("portal-unchanged");
});
