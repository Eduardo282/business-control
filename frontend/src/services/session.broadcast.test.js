import axios from "axios";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const channel = vi.hoisted(() => {
  const instance = { postMessage: vi.fn(), onmessage: null };
  window.BroadcastChannel = class { constructor() { return instance; } };
  return instance;
});
vi.mock("../utils/socketManager.js", () => ({ disconnectSocket: vi.fn() }));
import { disconnectSocket } from "../utils/socketManager.js";
import { clearSession, getSessionSnapshot, hydrateSession, SESSION_REFRESH } from "./session";
import { bootstrapSession, getCsrfToken } from "./authTransport";

const login = (kind, id) => hydrateSession(kind, { sessionId: id, user: { id }, csrfToken: `csrf-${id}`, expiresAt: "2026-10-01" });
const receive = (data) => channel.onmessage({ data });
beforeEach(() => { clearSession("admin"); clearSession("portal"); vi.clearAllMocks(); });
afterEach(() => vi.restoreAllMocks());

it("silently invalidates only the changed scope without rebroadcasting or sharing CSRF", () => {
  login("admin", "admin"); login("portal", "portal"); vi.clearAllMocks();
  const refresh = vi.fn(); window.addEventListener(SESSION_REFRESH, refresh);
  receive({ type: "changed", kind: "portal", sessionId: "other-tab" });
  expect(getSessionSnapshot("portal")).toMatchObject({ sessionId: null, user: null, csrfToken: null });
  expect(getSessionSnapshot("admin")).toMatchObject({ sessionId: "admin", csrfToken: "csrf-admin" });
  expect(disconnectSocket).toHaveBeenCalledWith("portal");
  expect(channel.postMessage).not.toHaveBeenCalled();
  expect(refresh).toHaveBeenCalledOnce();
  window.removeEventListener(SESSION_REFRESH, refresh);
});

it("cross-tab login invalidates an anonymous CSRF fetch already in flight", async () => {
  let resolve;
  vi.spyOn(axios, "get").mockReturnValue(new Promise((done) => { resolve = done; }));
  const pending = getCsrfToken("portal");
  await vi.waitFor(() => expect(axios.get).toHaveBeenCalledOnce());
  receive({ type: "changed", kind: "portal", sessionId: "remote-login" });
  resolve({ data: { csrfToken: "old-anonymous" } });
  await expect(pending).rejects.toMatchObject({ code: "SESSION_CHANGED" });
  expect(getSessionSnapshot("portal").csrfToken).toBeNull();
});

it("cross-tab logout invalidates pre-auth caches even before identity is known", async () => {
  const get = vi.spyOn(axios, "get").mockResolvedValueOnce({ data: { csrfToken: "pre-auth" } });
  await getCsrfToken("admin");
  const oldGeneration = getSessionSnapshot("admin").generation;
  receive({ type: "ended", kind: "admin", sessionId: "unknown-pending-id" });
  expect(getSessionSnapshot("admin").generation).toBeGreaterThan(oldGeneration);
  expect(getSessionSnapshot("admin").csrfToken).toBeNull();
  get.mockResolvedValueOnce({ data: { csrfToken: "fresh-anonymous" } });
  expect(await getCsrfToken("admin")).toBe("fresh-anonymous");
});

it("cross-tab logout prevents a pending bootstrap from restoring the ended identity", async () => {
  let resolve;
  vi.spyOn(axios, "get").mockReturnValue(new Promise((done) => { resolve = done; }));
  const pending = bootstrapSession("portal");
  await vi.waitFor(() => expect(axios.get).toHaveBeenCalledOnce());
  receive({ type: "ended", kind: "portal", sessionId: "ending-session" });
  resolve({ data: { user: { id: "ended" }, sessionId: "ending-session", csrfToken: "old", expiresAt: "2026-10-01" } });
  expect(await pending).toBeNull();
  expect(getSessionSnapshot("portal").user).toBeNull();
});

it("ignores a stale ended message for a different current identity", () => {
  login("admin", "new");
  receive({ type: "ended", kind: "admin", sessionId: "old" });
  expect(getSessionSnapshot("admin").sessionId).toBe("new");
});

it("broadcast messages contain public identity only", () => {
  login("portal", "public-id");
  expect(channel.postMessage).toHaveBeenLastCalledWith({ type: "changed", kind: "portal", sessionId: "public-id" });
  clearSession("portal");
  expect(channel.postMessage).toHaveBeenLastCalledWith({ type: "ended", kind: "portal", sessionId: "public-id" });
});
