import axios from "axios";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { loginApi } from "../actionsAPI/auth.api";
import { adminAxiosClient } from "../actionsAPI/adminAxiosClient";
import { bootstrapSession, getCsrfToken, logoutSession } from "./authTransport";
import { clearSession, getSessionSnapshot, hydrateSession } from "./session";
import { isCookieOperation, withSessionCookieLock } from "./sessionCookieLock";

vi.mock("../utils/socketManager.js", () => ({ disconnectSocket: vi.fn() }));
const data = (id) => ({ sessionId: id, user: { id }, csrfToken: `csrf-${id}`, expiresAt: "2026-10-02" });
const result = (id) => ({ user: { id }, csrf_token: `csrf-${id}`, session_id: id, expires_at: "2026-10-02" });
const originalAdapter = adminAxiosClient.defaults.adapter;
beforeEach(() => { clearSession("admin"); clearSession("portal"); vi.clearAllMocks(); });
afterEach(() => { vi.restoreAllMocks(); adminAxiosClient.defaults.adapter = originalAdapter; });

it("holds logout's lock until its Set-Cookie completes before dispatching a newer login", async () => {
  let cookieId = "old"; let releaseLogout;
  hydrateSession("admin", data("old"));
  vi.spyOn(axios, "get").mockImplementation(async () => ({ data: { csrfToken: `csrf-${cookieId || "anonymous"}` } }));
  const post = vi.spyOn(axios, "post").mockImplementation(() => new Promise((resolve) => {
    releaseLogout = () => { cookieId = null; resolve({ data: { ok: true } }); };
  }));
  const adapter = vi.fn(async (config) => {
    cookieId = "new";
    return { config, status: 200, data: { data: { login: result("new") } } };
  });
  adminAxiosClient.defaults.adapter = adapter;
  const ending = logoutSession("admin");
  await vi.waitFor(() => expect(post).toHaveBeenCalledOnce());
  const starting = loginApi("new@example.test", "password");
  await Promise.resolve(); expect(adapter).not.toHaveBeenCalled(); expect(cookieId).toBe("old");
  releaseLogout(); await ending; await starting;
  expect(cookieId).toBe("new"); expect(getSessionSnapshot("admin").sessionId).toBe("new");
  expect(adapter).toHaveBeenCalledOnce();
});

it("serializes two login responses so an older Set-Cookie cannot win last", async () => {
  let cookieId = null; let releaseFirst;
  vi.spyOn(axios, "get").mockImplementation(async () => ({ data: { csrfToken: `csrf-${cookieId || "anonymous"}` } }));
  const adapter = vi.fn((config) => {
    const email = JSON.parse(config.data).variables.input.email;
    if (email === "first@example.test") return new Promise((resolve) => {
      releaseFirst = () => { cookieId = "first"; resolve({ config, status: 200, data: { data: { login: result("first") } } }); };
    });
    cookieId = "second";
    return Promise.resolve({ config, status: 200, data: { data: { login: result("second") } } });
  });
  adminAxiosClient.defaults.adapter = adapter;
  const first = loginApi("first@example.test", "password");
  await vi.waitFor(() => expect(adapter).toHaveBeenCalledOnce());
  const second = loginApi("second@example.test", "password");
  await Promise.resolve(); expect(adapter).toHaveBeenCalledOnce();
  releaseFirst(); await first; await second;
  expect(cookieId).toBe("second"); expect(getSessionSnapshot("admin").sessionId).toBe("second");
  expect(adapter).toHaveBeenCalledTimes(2);
});

it("waits for another tab's origin-scoped lock and uses the same explicit exclusive name", async () => {
  let release;
  const otherTab = navigator.locks.request("business-control:session-cookie:portal", { mode: "exclusive" },
    () => new Promise((resolve) => { release = resolve; }));
  await vi.waitFor(() => expect(release).toBeTypeOf("function"));
  const get = vi.spyOn(axios, "get").mockResolvedValue({ data: { user: null, csrfToken: "after-other-tab" } });
  const pending = bootstrapSession("portal");
  await Promise.resolve(); expect(get).not.toHaveBeenCalled();
  release(); await otherTab; await pending;
  expect(get).toHaveBeenCalledOnce();
  expect(navigator.locks.request).toHaveBeenLastCalledWith("business-control:session-cookie:portal", { mode: "exclusive" }, expect.any(Function));
});

it("reuses the owning handle without waiting on an already queued CSRF fetch", async () => {
  const get = vi.spyOn(axios, "get").mockResolvedValue({ data: { csrfToken: "pre-auth" } });
  let queued;
  await withSessionCookieLock("admin", async (operation) => {
    queued = getCsrfToken("admin");
    expect(await getCsrfToken("admin", operation)).toBe("pre-auth");
    expect(isCookieOperation("admin", operation)).toBe(true);
    expect(isCookieOperation("portal", operation)).toBe(false);
  });
  expect(await queued).toBe("pre-auth"); expect(get).toHaveBeenCalledOnce();
});

it("keeps admin and portal operations independent", async () => {
  let release;
  const admin = withSessionCookieLock("admin", () => new Promise((resolve) => { release = resolve; }));
  await vi.waitFor(() => expect(release).toBeTypeOf("function"));
  const portal = vi.fn(() => "portal-ready");
  expect(await withSessionCookieLock("portal", portal)).toBe("portal-ready");
  release(); await admin;
});

it("releases the operation handle after a failed callback", async () => {
  let captured;
  await expect(withSessionCookieLock("admin", (operation) => {
    captured = operation; throw new Error("Rejected");
  })).rejects.toThrow("Rejected");
  expect(isCookieOperation("admin", captured)).toBe(false);
  expect(await withSessionCookieLock("admin", () => "next")).toBe("next");
});

it("fails closed before cookie-changing HTTP when Web Locks are unavailable", async () => {
  Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
  const get = vi.spyOn(axios, "get"); const post = vi.spyOn(axios, "post");
  await expect(loginApi("user@example.test", "password")).rejects.toMatchObject({ code: "COOKIE_COORDINATION_UNAVAILABLE" });
  await expect(logoutSession("portal")).rejects.toMatchObject({ code: "COOKIE_COORDINATION_UNAVAILABLE" });
  await expect(bootstrapSession("admin")).rejects.toMatchObject({ code: "COOKIE_COORDINATION_UNAVAILABLE" });
  await expect(getCsrfToken("portal")).rejects.toMatchObject({ code: "COOKIE_COORDINATION_UNAVAILABLE" });
  expect(get).not.toHaveBeenCalled(); expect(post).not.toHaveBeenCalled();
});
