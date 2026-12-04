import { useEffect } from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NotificationProvider, useNotifications } from "./NotificationContext";
import { getUnreadQuoteRequestsApi } from "../actionsAPI/quotes.api";

const auth = vi.hoisted(() => ({ user: null }));
vi.mock("../hooks/useAuth", () => ({ useAuth: () => auth }));
vi.mock("../actionsAPI/quotes.api", () => ({ getUnreadQuoteRequestsApi: vi.fn() }));
let context;
function Consumer() {
  const value = useNotifications();
  useEffect(() => { context = value; }, [value]);
  return <span>{value.notifications.map((item) => item.id).join(",") || "empty"}</span>;
}
const view = () => <NotificationProvider><Consumer /></NotificationProvider>;
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  auth.user = { id: 1, role: { name: "ADMIN" } };
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });

it("deduplicates refresh requests and exposes a stable refresh function", async () => {
  let resolve;
  getUnreadQuoteRequestsApi.mockReturnValue(new Promise((done) => { resolve = done; }));
  const { rerender } = render(view());
  const refresh = context.refreshNotifications;
  act(() => { refresh(); refresh(); window.dispatchEvent(new Event("focus")); });
  expect(getUnreadQuoteRequestsApi).toHaveBeenCalledOnce();
  await act(async () => { resolve([{ id: 10 }]); });
  expect(screen.getByText("10")).toBeInTheDocument();
  rerender(view());
  expect(context.refreshNotifications).toBe(refresh);
});

it("pauses hidden-tab polling, refreshes when visible, and cleans up on unmount", async () => {
  getUnreadQuoteRequestsApi.mockResolvedValue([]);
  const { unmount } = render(view());
  await act(async () => {});
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  await act(async () => { vi.advanceTimersByTime(60000); document.dispatchEvent(new Event("visibilitychange")); });
  expect(getUnreadQuoteRequestsApi).toHaveBeenCalledOnce();
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  expect(getUnreadQuoteRequestsApi).toHaveBeenCalledTimes(2);
  unmount();
  await act(async () => { vi.advanceTimersByTime(30000); window.dispatchEvent(new Event("focus")); });
  expect(getUnreadQuoteRequestsApi).toHaveBeenCalledTimes(2);
});

it("ignores a former user's response after logout or account change", async () => {
  let resolve;
  getUnreadQuoteRequestsApi.mockReturnValue(new Promise((done) => { resolve = done; }));
  const { rerender } = render(view());
  auth.user = null;
  rerender(view());
  await act(async () => { resolve([{ id: "private" }]); await context.refreshNotifications(); });
  expect(screen.getByText("empty")).toBeInTheDocument();
  expect(getUnreadQuoteRequestsApi).toHaveBeenCalledOnce();
});
