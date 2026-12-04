import axios from "axios";
import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const channel = vi.hoisted(() => {
  const instance = { postMessage: vi.fn(), onmessage: null };
  window.BroadcastChannel = class { constructor() { return instance; } };
  return instance;
});
vi.mock("../utils/socketManager.js", () => ({ disconnectSocket: vi.fn() }));

import { loginApi } from "../actionsAPI/auth.api";
import { changePortalPasswordApi, loginContactApi, requestQuoteApi } from "../actionsAPI/portal.api";
import { adminAxiosClient } from "../actionsAPI/adminAxiosClient";
import { portalAxiosClient } from "../actionsAPI/portalAxiosClient";
import { beginSessionChange, clearSession, getSessionSnapshot, hydrateSession, wasSessionEnded } from "./session";
import { bindSessionQueryClient, sessionQueryKey } from "./sessionQueryCache";

const adapters = { admin: adminAxiosClient.defaults.adapter, portal: portalAxiosClient.defaults.adapter };
const login = (kind, id) => hydrateSession(kind, {
  sessionId: id, user: { id }, csrfToken: `csrf-${id}`, expiresAt: "2026-10-02",
});
const receive = (data) => channel.onmessage({ data });
const revoked = (snapshot) => window.dispatchEvent(new CustomEvent("business-control:session-revoked", {
  detail: { kind: snapshot.kind, snapshot },
}));
const success = (config, data) => ({ config, status: 200, data: { data } });

beforeEach(() => { clearSession("admin"); clearSession("portal"); vi.clearAllMocks(); });
afterEach(() => {
  adminAxiosClient.defaults.adapter = adapters.admin;
  portalAxiosClient.defaults.adapter = adapters.portal;
  vi.restoreAllMocks();
});

it.each(["admin", "portal"])("%s replacement survives the departing session's revocation before login response", async (kind) => {
  login(kind, "A");
  const departing = getSessionSnapshot(kind);
  const cache = new QueryClient();
  const unbind = bindSessionQueryClient(cache);
  cache.setQueryData(sessionQueryKey(kind, "A", "client", "123"), { private: "A" });
  cache.setQueryData(sessionQueryKey(kind === "admin" ? "portal" : "admin", "other", "client", "123"), { private: "other" });
  try {
    vi.spyOn(axios, "get").mockResolvedValue({ data: { csrfToken: "csrf-cookie-A" } });
    let complete;
    const client = kind === "admin" ? adminAxiosClient : portalAxiosClient;
    client.defaults.adapter = vi.fn((config) => new Promise((resolve) => {
      complete = () => resolve(success(config, {
        [kind === "admin" ? "login" : "loginContact"]: {
          session_id: "B", csrf_token: "csrf-B", expires_at: "2026-10-02",
          [kind === "admin" ? "user" : "contact"]: { id: "B" },
        },
      }));
    }));
    const pending = (kind === "admin" ? loginApi : loginContactApi)("B@example.test", "password");
    await vi.waitFor(() => expect(complete).toBeTypeOf("function"));
    const replacing = getSessionSnapshot(kind);
    expect(replacing).toMatchObject({ sessionId: null, user: null });
    expect(cache.getQueryData(sessionQueryKey(kind, "A", "client", "123"))).toBeUndefined();
    expect(cache.getQueryData(sessionQueryKey(kind === "admin" ? "portal" : "admin", "other", "client", "123")))
      .toEqual({ private: "other" });
    revoked(departing);
    receive({ type: "ended", kind, sessionId: "A" });
    expect(getSessionSnapshot(kind).generation).toBe(replacing.generation);
    complete();
    await expect(pending).resolves.toMatchObject({ session_id: "B" });
    expect(getSessionSnapshot(kind)).toMatchObject({ sessionId: "B", user: { id: "B" } });
    expect(client.defaults.adapter).toHaveBeenCalledOnce();
  } finally { unbind(); cache.clear(); }
});

it("a failed replacement restores normal anonymous cross-tab CSRF invalidation", async () => {
  login("admin", "A");
  vi.spyOn(axios, "get").mockResolvedValue({ data: { csrfToken: "csrf-cookie-A" } });
  adminAxiosClient.defaults.adapter = async (config) => ({ config, status: 200,
    data: { errors: [{ message: "Wrong credentials", extensions: { code: "UNAUTHENTICATED" } }] } });
  await expect(loginApi("B@example.test", "wrong")).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
  const anonymous = getSessionSnapshot("admin");
  receive({ type: "ended", kind: "admin", sessionId: "A" });
  expect(getSessionSnapshot("admin").generation).toBe(anonymous.generation + 1);
  expect(getSessionSnapshot("admin").csrfToken).toBeNull();
});

it.each(["admin", "portal"])("%s delayed login still rejects after a newer identity intervenes", async (kind) => {
  login(kind, "A");
  vi.spyOn(axios, "get").mockResolvedValue({ data: { csrfToken: "csrf-cookie-A" } });
  let complete;
  const client = kind === "admin" ? adminAxiosClient : portalAxiosClient;
  client.defaults.adapter = vi.fn((config) => new Promise((resolve) => {
    complete = () => resolve(success(config, {
      [kind === "admin" ? "login" : "loginContact"]: {
        session_id: "B", csrf_token: "csrf-B", expires_at: "2026-10-02",
        [kind === "admin" ? "user" : "contact"]: { id: "B" },
      },
    }));
  }));
  const pending = (kind === "admin" ? loginApi : loginContactApi)("B@example.test", "password");
  await vi.waitFor(() => expect(complete).toBeTypeOf("function"));
  receive({ type: "changed", kind, sessionId: "C" });
  login(kind, "C");
  complete();
  await expect(pending).rejects.toMatchObject({ code: "SESSION_CHANGED" });
  expect(getSessionSnapshot(kind).sessionId).toBe("C");
  expect(client.defaults.adapter).toHaveBeenCalledOnce();
});

it.each(["socket", "broadcast", "socket-then-broadcast", "repeated-broadcast"])("password confirmation survives exact originating %s revocation through the real interceptor", async (source) => {
  login("admin", "admin"); login("portal", "A");
  const originating = getSessionSnapshot("portal");
  portalAxiosClient.defaults.adapter = vi.fn(async (config) => {
    if (source.startsWith("socket")) revoked(originating);
    else receive({ type: "ended", kind: "portal", sessionId: "A" });
    if (source === "socket-then-broadcast" || source === "repeated-broadcast") {
      const firstRevocation = getSessionSnapshot("portal");
      receive({ type: "ended", kind: "portal", sessionId: "A" });
      expect(getSessionSnapshot("portal")).toEqual(firstRevocation);
      expect(wasSessionEnded(originating)).toBe(true);
    }
    return success(config, { changePortalPassword: true });
  });
  await expect(changePortalPasswordApi("contact-A", "old", "new")).resolves.toBe(true);
  expect(getSessionSnapshot("portal")).toMatchObject({ sessionId: null, generation: originating.generation + 1 });
  expect(getSessionSnapshot("admin").sessionId).toBe("admin");
  expect(portalAxiosClient.defaults.adapter).toHaveBeenCalledOnce();
});

it("an ended message for a different session still invalidates anonymous state and rejects the old confirmation", async () => {
  login("portal", "A");
  const originating = getSessionSnapshot("portal");
  portalAxiosClient.defaults.adapter = vi.fn(async (config) => {
    revoked(originating);
    receive({ type: "ended", kind: "portal", sessionId: "different-session" });
    expect(wasSessionEnded(originating)).toBe(false);
    return success(config, { changePortalPassword: true });
  });
  await expect(changePortalPasswordApi("contact-A", "old", "new")).rejects.toMatchObject({ code: "SESSION_CHANGED" });
  expect(portalAxiosClient.defaults.adapter).toHaveBeenCalledOnce();
});

it.each(["new-identity", "new-identity-then-ended", "extra-generation", "replacement-started"])("password confirmation rejects after %s without replay", async (transition) => {
  login("portal", "A");
  const originating = getSessionSnapshot("portal");
  portalAxiosClient.defaults.adapter = vi.fn(async (config) => {
    if (transition === "replacement-started") beginSessionChange("portal");
    else {
      revoked(originating);
      if (transition.startsWith("new-identity")) login("portal", "B");
      if (transition !== "new-identity") clearSession("portal");
    }
    return success(config, { changePortalPassword: true });
  });
  await expect(changePortalPasswordApi("contact-A", "old", "new")).rejects.toMatchObject({ code: "SESSION_CHANGED" });
  expect(portalAxiosClient.defaults.adapter).toHaveBeenCalledOnce();
  if (transition === "new-identity") expect(getSessionSnapshot("portal").sessionId).toBe("B");
});

it("password change is not dispatched under a replacement identity that appeared before the interceptor", async () => {
  login("portal", "A");
  portalAxiosClient.defaults.adapter = vi.fn();
  const pending = changePortalPasswordApi("contact-A", "old", "new");
  login("portal", "B");
  await expect(pending).rejects.toMatchObject({ code: "SESSION_CHANGED" });
  expect(portalAxiosClient.defaults.adapter).not.toHaveBeenCalled();
  expect(getSessionSnapshot("portal").sessionId).toBe("B");
});

it.each([
  { changePortalPassword: false },
  { changePortalPassword: true, privateData: "must-not-escape" },
])("expected password revocation allows only a terminal true confirmation: %j", async (data) => {
  login("portal", "A");
  portalAxiosClient.defaults.adapter = vi.fn(async (config) => {
    revoked(getSessionSnapshot("portal"));
    return success(config, data);
  });
  await expect(changePortalPasswordApi("contact-A", "old", "new")).rejects.toMatchObject({ code: "SESSION_CHANGED" });
  expect(portalAxiosClient.defaults.adapter).toHaveBeenCalledOnce();
});

it("ordinary mutations remain stale after revocation even when no newer identity exists", async () => {
  login("portal", "A");
  portalAxiosClient.defaults.adapter = vi.fn(async (config) => {
    revoked(getSessionSnapshot("portal"));
    return success(config, { requestQuote: { id: "old-private-result" } });
  });
  await expect(requestQuoteApi([{ product_id: "1", quantity: 1 }])).rejects.toMatchObject({ code: "SESSION_CHANGED" });
  expect(portalAxiosClient.defaults.adapter).toHaveBeenCalledOnce();
});
