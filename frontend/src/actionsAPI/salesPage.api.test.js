import { beforeEach, expect, it, vi } from "vitest";
import { gql } from "../utils/graphqlClient";
import { adminAxiosClient } from "./adminAxiosClient";
import { portalAxiosClient } from "./portalAxiosClient";
import { collectSalesExport, getSalesFacetsApi, listSalesPageApi } from "./salesPage.api";
import { clearSession, hydrateSession } from "../services/session";

vi.mock("../utils/graphqlClient", () => ({ gql: vi.fn() }));
vi.mock("./adminAxiosClient", () => ({ adminAxiosClient: { kind: "admin" } }));
vi.mock("./portalAxiosClient", () => ({ portalAxiosClient: { kind: "portal" } }));
vi.mock("../utils/socketManager.js", () => ({ disconnectSocket: vi.fn() }));
const login = (id) => hydrateSession("admin", { sessionId: id, user: { id }, csrfToken: "csrf", expiresAt: "2030-01-01" });
const input = { q: "\u00c1gil", filters: { client: "\u00c1gil" }, timeZone: "America/Mexico_City", limit: 5, offset: 10 };
const page = (rows, totalCount = rows.length, snapshotToken = "a".repeat(64)) => ({ salesPage: { rows, totalCount, snapshotToken } });
beforeEach(() => { vi.clearAllMocks(); clearSession("admin"); clearSession("portal"); login("A"); });

it("uses additive flat selection, immutable input, pinned clients and forwarded cancellation", async () => {
  const signal = new AbortController().signal;
  gql.mockResolvedValueOnce(page([{ id: "1" }])).mockResolvedValueOnce(page([]));
  await listSalesPageApi(input, { signal });
  expect(gql).toHaveBeenCalledWith(expect.stringContaining("products_summary"), { input }, adminAxiosClient, { signal });
  expect(gql.mock.calls[0][0]).not.toMatch(/notes|description|items\s*\{|contacts\s*\{/);
  await listSalesPageApi(input, { kind: "portal", signal });
  expect(gql.mock.calls[1][2]).toBe(portalAxiosClient);
  gql.mockResolvedValueOnce({ salesFacets: { clients: ["All visible"] } });
  await getSalesFacetsApi({ signal });
  expect(gql.mock.calls[2][1]).toEqual({});
});

it("collects all matches in export-only 1000-row batches independent of displayed page and validates before save", async () => {
  const rows = Array.from({ length: 2007 }, (_, i) => ({ id: String(i) }));
  gql.mockImplementation(async (_query, { input: request }) => page(rows.slice(request.offset, request.offset + 1000), 2007));
  const original = structuredClone(input);
  const result = await collectSalesExport(input);
  expect(result.rows).toEqual(rows);
  expect(gql.mock.calls.map((call) => call[1].input.offset)).toEqual([0, 1000, 2000]);
  expect(gql.mock.calls.every((call) => call[1].input.limit === 1000)).toBe(true);
  expect(gql.mock.calls[1][1].input.snapshotToken).toBe("a".repeat(64));
  await result.beforeSave();
  expect(gql.mock.calls.at(-1)[1].input.offset).toBe(2007);
  expect(input).toEqual(original);
});

it("aborts on changed fingerprint, truncated results or failed batches instead of returning partial rows", async () => {
  const rows = Array.from({ length: 100 }, (_, i) => ({ id: String(i) }));
  gql.mockResolvedValueOnce(page(rows, 101)).mockResolvedValueOnce(page([{ id: "100" }], 101, "b".repeat(64)));
  await expect(collectSalesExport(input)).rejects.toMatchObject({ code: "SALES_EXPORT_CHANGED" });
  gql.mockResolvedValueOnce(page(rows, 101)).mockResolvedValueOnce(page([], 101));
  await expect(collectSalesExport(input)).rejects.toThrow("completar");
  gql.mockResolvedValueOnce(page(rows, 101)).mockRejectedValueOnce(new Error("batch failed"));
  await expect(collectSalesExport(input)).rejects.toThrow("batch failed");
});

it("detects changes during file rendering at beforeSave and rejects replacement session or cancellation", async () => {
  gql.mockResolvedValueOnce(page([{ id: "1" }])).mockResolvedValueOnce(page([], 1, "b".repeat(64)));
  const result = await collectSalesExport(input);
  await expect(result.beforeSave()).rejects.toMatchObject({ code: "SALES_EXPORT_CHANGED" });
  gql.mockResolvedValueOnce(page([{ id: "1" }]));
  const replaced = await collectSalesExport(input);
  login("B");
  await expect(replaced.beforeSave()).rejects.toMatchObject({ code: "SESSION_CHANGED" });
  const controller = new AbortController(); controller.abort();
  await expect(collectSalesExport(input, { signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
});

it("rejects a late export result from a departed identity", async () => {
  gql.mockImplementationOnce(async () => { login("B"); return page([{ id: "private-A" }]); });
  await expect(collectSalesExport(input)).rejects.toMatchObject({ code: "SESSION_CHANGED" });
});

it("rejects exports above the finite row or byte bound rather than returning a partial file", async () => {
  gql.mockResolvedValueOnce(page([], 10001));
  await expect(collectSalesExport(input)).rejects.toMatchObject({ code: "SALES_EXPORT_TOO_LARGE" });
  gql.mockResolvedValueOnce(page([{ id: "1", products_summary: "x".repeat(32 * 1024 * 1024) }]));
  await expect(collectSalesExport(input)).rejects.toMatchObject({ code: "SALES_EXPORT_TOO_LARGE" });
});
