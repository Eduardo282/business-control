import { afterEach, expect, it, vi } from "vitest";
import { gql } from "../utils/graphqlClient";
import { adminAxiosClient } from "./adminAxiosClient";
import { getUnreadQuoteRequestsApi, getQuoteApi } from "./quotes.api";

vi.mock("../utils/graphqlClient", () => ({ gql: vi.fn() }));
afterEach(() => { window.history.replaceState({}, "", "/"); vi.clearAllMocks(); });

it("pins global unread notifications to admin while on a portal route", async () => {
  window.history.replaceState({}, "", "/portal/dashboard");
  gql.mockResolvedValueOnce({ unreadQuoteRequests: [{ id: "admin-only" }] });
  expect(await getUnreadQuoteRequestsApi()).toEqual([{ id: "admin-only" }]);
  expect(gql).toHaveBeenCalledWith(expect.stringContaining("unreadQuoteRequests"), {}, adminAxiosClient);
});

it("keeps the route-selected default for shared quote details", async () => {
  window.history.replaceState({}, "", "/portal/quotes/7");
  gql.mockResolvedValueOnce({ quote: { id: "7" } });
  await getQuoteApi("7");
  expect(gql).toHaveBeenCalledWith(expect.stringContaining("query GetQuote"), { id: "7" });
});
