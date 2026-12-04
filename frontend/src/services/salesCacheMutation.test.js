import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearSession, getSessionSnapshot, hydrateSession } from "./session";
import { bindSessionQueryClient, sessionQueryKey } from "./sessionQueryCache";
import { withSalesInvalidation } from "./salesCacheMutation";
import { gql } from "../utils/graphqlClient";
import { axiosClient } from "../actionsAPI/axiosClient";
import { updateClientApi, updateClientDynamicApi, deleteClientApi, importClientsFromLocalApi } from "../actionsAPI/clients.api";
import { updateContactApi, updateContactDynamicApi, deleteContactApi } from "../actionsAPI/contacts.api";
import { updateProductApi, updateProductPriceApi, deleteProductApi } from "../actionsAPI/products.api";
import { deleteQuoteApi, resolveQuoteRequestApi, updateQuoteStatusApi } from "../actionsAPI/quotes.api";
import { createSaleFromQuoteApi, deleteSaleApi, toggleSalePortalApi, sendSaleEmailApi } from "../actionsAPI/sales.api";
import { deletePortalSaleApi } from "../actionsAPI/portal.api";

vi.mock("../utils/graphqlClient", () => ({ gql: vi.fn() }));
vi.mock("../utils/socketManager.js", () => ({ disconnectSocket: vi.fn() }));
vi.mock("../actionsAPI/axiosClient", () => ({ axiosClient: { put: vi.fn(), post: vi.fn() } }));
vi.mock("../actionsAPI/email.api", () => ({ withEmailIntent: (_key, send) => send("intent") }));
let client, unbind;
const login = (kind, id) => hydrateSession(kind, { sessionId: id, user: { id }, csrfToken: "csrf", expiresAt: "2030-01-01" });
const key = (kind, type) => sessionQueryKey(kind, kind === "admin" ? "A" : "P", "sales", type);
beforeEach(() => {
  vi.clearAllMocks(); clearSession("admin"); clearSession("portal");
  window.history.replaceState({}, "", "/ventas"); login("admin", "A"); login("portal", "P");
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); unbind = bindSessionQueryClient(client);
  for (const kind of ["admin", "portal"]) for (const type of ["page", "facets", "detail"]) client.setQueryData(key(kind, type), {});
  client.setQueryData(sessionQueryKey("admin", "A", "products"), {});
});
afterEach(() => { unbind(); client.clear(); });
const invalidated = (type, kind = "admin") => client.getQueryState(key(kind, type)).isInvalidated;

it.each([
  ["client rename", () => updateClientApi("1", { business_name: "New" }), "updateClient"],
  ["contact rename", () => updateContactApi("1", { full_name: "New" }), "updateContact"],
  ["contact email", () => updateContactApi("1", { email: "new@example.test" }), "updateContact"],
  ["product rename", () => updateProductApi("1", { name: "New" }), "updateProduct"],
  ["client delete", () => deleteClientApi("1"), "deleteClient"],
  ["contact delete", () => deleteContactApi("1"), "deleteContact"],
  ["product delete", () => deleteProductApi("1"), "deleteProduct"],
  ["quote delete", () => deleteQuoteApi("1"), "deleteQuote"],
  ["quote folio", () => resolveQuoteRequestApi("1", { folio: "New" }), "resolveQuoteRequest"],
  ["sale create", () => createSaleFromQuoteApi({ quote_id: "1" }), "createSaleFromQuote"],
  ["sale delete", () => deleteSaleApi("1"), "deleteSale"],
  ["sale share", () => toggleSalePortalApi("1", true, "2"), "toggleSalePortal"],
  ["sale email receipt", () => sendSaleEmailApi({ sale_id: "1", contact_email: "x", message: "m" }), "sendSaleEmail"],
  ["portal sale delete", () => deletePortalSaleApi("1"), "deletePortalSale"],
])("invalidates scoped sales data for %s without invalidating unrelated resources", async (_label, invoke, operation) => {
  gql.mockResolvedValueOnce({ [operation]: true }); await invoke();
  for (const kind of ["admin", "portal"]) for (const type of ["page", "facets", "detail"]) expect(invalidated(type, kind)).toBe(true);
  expect(client.getQueryState(sessionQueryKey("admin", "A", "products")).isInvalidated).toBe(false);
});

it("dynamic rename/import paths invalidate while unrelated custom fields do not", async () => {
  axiosClient.put.mockResolvedValue({ data: { success: true } });
  await updateClientDynamicApi("1", { custom_field: "unrelated" });
  expect(invalidated("page")).toBe(false);
  await updateContactDynamicApi("1", { full_name: "New" });
  expect(invalidated("page")).toBe(true);
  client.setQueryData(key("admin", "page"), {});
  await updateClientDynamicApi("1", { business_name: "New" });
  expect(invalidated("page")).toBe(true);
  client.setQueryData(key("admin", "page"), {});
  axiosClient.post.mockResolvedValueOnce({ data: { updated: 1 } });
  await importClientsFromLocalApi("fixture"); expect(invalidated("page")).toBe(true);
});

it("detail-only edits avoid page/facet invalidation; unrelated price/quote status changes invalidate nothing", async () => {
  gql.mockResolvedValueOnce({ updateProduct: {} }); await updateProductApi("1", { description: "New" });
  expect(invalidated("detail")).toBe(true); expect(invalidated("page")).toBe(false); expect(invalidated("facets")).toBe(false);
  client.setQueryData(key("admin", "detail"), {});
  gql.mockResolvedValueOnce({ updateProductPrice: {} }).mockResolvedValueOnce({ updateQuoteStatus: {} });
  await updateProductPriceApi("1", 123); await updateQuoteStatusApi("1", "ENVIADA");
  expect(invalidated("detail")).toBe(false); expect(invalidated("page")).toBe(false);
});

it("failures and late mutation completion cannot invalidate a replacement identity or a replaced portal session", async () => {
  gql.mockRejectedValueOnce(new Error("rejected")); await expect(deleteSaleApi("1")).rejects.toThrow("rejected");
  expect(invalidated("page")).toBe(false);
  const old = getSessionSnapshot("admin"); let finish;
  const pending = withSalesInvalidation(() => new Promise((resolve) => { finish = resolve; }));
  login("admin", "B");
  const replacement = sessionQueryKey("admin", "B", "sales", "page"); client.setQueryData(replacement, {});
  finish(true); await pending;
  expect(client.getQueryState(replacement).isInvalidated).toBe(false);
  expect(invalidated("page", "portal")).toBe(false);
  expect(client.getQueryState(sessionQueryKey("admin", old.sessionId, "sales", "page"))).toBeUndefined();
});
