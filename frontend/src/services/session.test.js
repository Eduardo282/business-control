import axios from "axios";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearSession, getSessionSnapshot, hydrateSession, isCurrentSession, removeLegacySessionTokens, SESSION_ENDED } from "./session";
import { createApiClient } from "./createApiClient";
import { bootstrapSession, getCsrfToken, logoutSession } from "./authTransport";
import { disconnectSocket } from "../utils/socketManager.js";
import { gql } from "../utils/graphqlClient";

vi.mock("../utils/socketManager.js", () => ({ disconnectSocket: vi.fn() }));
const sessionData = (id) => ({ sessionId: id, user: { id, name: id }, csrfToken: `csrf-${id}`, expiresAt: "2026-10-01" });
const login = (kind, id) => hydrateSession(kind, sessionData(id));
const response = (config, errors = []) => ({ config, status: 200, data: { errors } });
beforeEach(() => {
  clearSession("admin"); clearSession("portal");
  localStorage.clear(); sessionStorage.clear(); vi.clearAllMocks();
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe("cookie session lifecycle", () => {
  it("disconnects only the selected scope and removes portal contact data", () => {
    login("admin", "admin"); login("portal", "contact");
    sessionStorage.setItem("bc_portal_contact", "{}");
    vi.clearAllMocks();
    const ended = vi.fn(); window.addEventListener(SESSION_ENDED, ended);
    clearSession("portal");
    expect(disconnectSocket).toHaveBeenCalledWith("portal");
    expect(sessionStorage.getItem("bc_portal_contact")).toBeNull();
    expect(getSessionSnapshot("admin").sessionId).toBe("admin");
    expect(ended).toHaveBeenCalledOnce();
    window.removeEventListener(SESSION_ENDED, ended);
  });

  it("uses cookies, explicit scope and CSRF without a bearer", async () => {
    login("admin", "admin");
    const client = createApiClient({ kind: "admin" });
    expect(client.defaults.timeout).toBe(60000);
    expect(client.defaults.withCredentials).toBe(true);
    await client.post("", {}, { adapter: async (config) => {
      expect(config.headers.get("X-Session-Kind")).toBe("admin");
      expect(config.headers.get("X-CSRF-Token")).toBe("csrf-admin");
      expect(config.headers.has("Authorization")).toBe(false);
      return response(config, [{ extensions: { code: "UNAUTHENTICATED" } }]);
    } });
    expect(getSessionSnapshot("admin").sessionId).toBeNull();
  });

  it("does not let stale authentication failures revoke a newer login", async () => {
    login("admin", "old");
    const client = createApiClient({ kind: "admin" });
    await expect(client.post("", {}, { adapter: async (config) => {
      login("admin", "new");
      return response(config, [{ extensions: { code: "UNAUTHENTICATED" } }]);
    } })).rejects.toMatchObject({ code: "SESSION_CHANGED" });
    expect(getSessionSnapshot("admin").sessionId).toBe("new");
  });

  it("clears a portal session on HTTP 401 without swallowing the error", async () => {
    login("admin", "admin"); login("portal", "portal");
    const client = createApiClient({ kind: "portal" });
    await expect(client.post("", {}, { adapter: async (config) => {
      throw { config, response: { status: 401 } };
    } })).rejects.toMatchObject({ response: { status: 401 } });
    expect(getSessionSnapshot("portal").sessionId).toBeNull();
    expect(getSessionSnapshot("admin").sessionId).toBe("admin");
  });

  it.each(["FORBIDDEN", "RATE_LIMITED", "QUERY_COST_LIMIT", "QUERY_INPUT_LIMIT", "QUERY_RESULT_LIMIT", "CSRF_FAILURE"])(
    "retains both sessions and does not retry on %s", async (code) => {
      login("admin", "admin"); login("portal", "portal"); vi.clearAllMocks();
      const adapter = vi.fn(async (config) => response(config, [{ extensions: { code, details: { retryAfterSeconds: 30 } } }]));
      const client = createApiClient({ kind: "portal" });
      const result = await client.post("", {}, { adapter });
      expect(result.data.errors[0].extensions.details.retryAfterSeconds).toBe(30);
      expect(adapter).toHaveBeenCalledOnce();
      expect(getSessionSnapshot("admin").sessionId).toBe("admin");
      expect(getSessionSnapshot("portal").sessionId).toBe("portal");
      expect(disconnectSocket).not.toHaveBeenCalled();
    },
  );

  it.each([[413, "QUERY_RESULT_LIMIT"], [403, "CSRF_FAILURE"]])(
    "preserves GraphQL HTTP %i error codes and request intent", async (status, code) => {
      login("admin", "admin"); vi.clearAllMocks();
      const client = createApiClient({ kind: "admin" });
      const adapter = vi.fn(async (config) => { throw { config, response: { status,
        data: { errors: [{ message: "Rejected", extensions: { code, details: { limit: 100 } } }] } } }; });
      const post = client.post.bind(client);
      client.post = (url, body) => post(url, body, { adapter });
      await expect(gql("mutation { sendQuoteEmail { id } }", { request_id: "intent" }, client))
        .rejects.toMatchObject({ code, details: { limit: 100 }, errors: expect.any(Array) });
      expect(adapter).toHaveBeenCalledOnce();
      expect(getSessionSnapshot("admin").sessionId).toBe("admin");
      expect(disconnectSocket).not.toHaveBeenCalled();
    },
  );

  it("deduplicates anonymous CSRF fetches per scope and keeps them memory-only", async () => {
    const get = vi.spyOn(axios, "get").mockImplementation(async (url) => ({ data: { csrfToken: url.includes("portal") ? "portal-csrf" : "admin-csrf" } }));
    expect(await Promise.all([getCsrfToken("admin"), getCsrfToken("admin"), getCsrfToken("portal")]))
      .toEqual(["admin-csrf", "admin-csrf", "portal-csrf"]);
    expect(get).toHaveBeenCalledTimes(2);
    expect(get).toHaveBeenCalledWith(expect.stringContaining("/auth/csrf?kind=admin"), expect.objectContaining({ withCredentials: true }));
    expect(localStorage.length).toBe(0); expect(sessionStorage.length).toBe(0);
  });

  it("rejects a delayed CSRF response after identity changes", async () => {
    let resolve;
    vi.spyOn(axios, "get").mockReturnValue(new Promise((done) => { resolve = done; }));
    const pending = getCsrfToken("admin");
    await vi.waitFor(() => expect(axios.get).toHaveBeenCalledOnce());
    login("admin", "new");
    resolve({ data: { csrfToken: "old" } });
    await expect(pending).rejects.toMatchObject({ code: "SESSION_CHANGED" });
    expect(getSessionSnapshot("admin").csrfToken).toBe("csrf-new");
  });

  it("does not dispatch a mutation after its preflight identity changed", async () => {
    let resolve;
    vi.spyOn(axios, "get").mockReturnValue(new Promise((done) => { resolve = done; }));
    const adapter = vi.fn();
    const pending = createApiClient({ kind: "admin" }).post("", {}, { adapter });
    await vi.waitFor(() => expect(axios.get).toHaveBeenCalledOnce());
    login("admin", "new"); resolve({ data: { csrfToken: "old" } });
    await expect(pending).rejects.toMatchObject({ code: "SESSION_CHANGED" });
    expect(adapter).not.toHaveBeenCalled();
  });

  it("bootstraps admin explicitly even on portal routes and without storage", async () => {
    window.history.replaceState({}, "", "/portal/dashboard");
    const get = vi.spyOn(axios, "get").mockResolvedValue({ data: sessionData("admin") });
    await Promise.all([bootstrapSession("admin"), bootstrapSession("admin")]);
    expect(get).toHaveBeenCalledOnce();
    expect(get).toHaveBeenCalledWith(expect.stringContaining("/auth/session?kind=admin"), expect.objectContaining({ headers: { "X-Session-Kind": "admin" } }));
    expect(getSessionSnapshot("admin").user.name).toBe("admin");
    expect(getSessionSnapshot("portal").user).toBeNull();
    window.history.replaceState({}, "", "/");
  });

  it("ignores an old bootstrap success after a newer login", async () => {
    let resolve;
    vi.spyOn(axios, "get").mockReturnValue(new Promise((done) => { resolve = done; }));
    const pending = bootstrapSession("admin");
    await vi.waitFor(() => expect(axios.get).toHaveBeenCalledOnce());
    login("admin", "new");
    resolve({ data: sessionData("old") });
    expect(await pending).toBeNull();
    expect(getSessionSnapshot("admin").sessionId).toBe("new");
  });

  it("keeps anonymous bootstrap CSRF in memory instead of requesting another pre-auth cookie", async () => {
    const get = vi.spyOn(axios, "get").mockResolvedValue({ data: { user: null, csrfToken: "bootstrap-anonymous" } });
    expect(await bootstrapSession("portal")).toBeNull();
    expect(await getCsrfToken("portal")).toBe("bootstrap-anonymous");
    expect(get).toHaveBeenCalledOnce();
    expect(getSessionSnapshot("admin").csrfToken).toBeNull();
    expect(localStorage.length).toBe(0); expect(sessionStorage.length).toBe(0);
  });

  it("does not announce logout success for a newer login", async () => {
    login("portal", "old"); let resolve;
    vi.spyOn(axios, "post").mockReturnValue(new Promise((done) => { resolve = done; }));
    const pending = logoutSession("portal");
    await vi.waitFor(() => expect(axios.post).toHaveBeenCalledOnce());
    login("portal", "new"); resolve({ data: { ok: true } });
    await expect(pending).rejects.toMatchObject({ code: "SESSION_CHANGED" });
    expect(getSessionSnapshot("portal").sessionId).toBe("new");
  });

  it("keeps a valid session on unknown logout failure and clears only after server success", async () => {
    login("admin", "admin"); login("portal", "portal");
    const post = vi.spyOn(axios, "post").mockRejectedValueOnce(new Error("Offline"));
    await expect(logoutSession("portal")).rejects.toThrow("Offline");
    expect(getSessionSnapshot("portal").sessionId).toBe("portal");
    post.mockResolvedValueOnce({ data: { ok: true } });
    await logoutSession("portal");
    expect(post).toHaveBeenLastCalledWith(expect.stringContaining("/auth/logout?kind=portal"), {},
      expect.objectContaining({ withCredentials: true, headers: { "X-Session-Kind": "portal", "X-CSRF-Token": "csrf-portal" } }));
    expect(getSessionSnapshot("portal").sessionId).toBeNull();
    expect(getSessionSnapshot("admin").sessionId).toBe("admin");
  });

  it("removes only legacy login tokens, not other browser preferences", () => {
    for (const storage of [localStorage, sessionStorage]) {
      storage.setItem("bc_token", "old"); storage.setItem("bc_portal_token", "old"); storage.setItem("draft", "keep");
    }
    removeLegacySessionTokens();
    for (const storage of [localStorage, sessionStorage]) {
      expect(storage.getItem("bc_token")).toBeNull(); expect(storage.getItem("bc_portal_token")).toBeNull();
      expect(storage.getItem("draft")).toBe("keep");
    }
  });

  it("matches session identity by both public id and generation", () => {
    login("admin", "admin"); const old = getSessionSnapshot("admin");
    clearSession("admin"); login("admin", "admin");
    expect(isCurrentSession(old)).toBe(false);
  });

  it("rejects old successful data before it can reach consumers and never replays the mutation", async () => {
    login("admin", "old");
    const adapter = vi.fn(async (config) => {
      login("admin", "new");
      return { config, status: 200, data: { data: { updateQuote: { id: "private-old-result" } } } };
    });
    const client = createApiClient({ kind: "admin" });
    await expect(client.post("", { query: "mutation { updateQuote { id } }" }, { adapter }))
      .rejects.toMatchObject({ code: "SESSION_CHANGED" });
    expect(adapter).toHaveBeenCalledOnce();
    expect(getSessionSnapshot("admin").sessionId).toBe("new");
  });

  it("expired pre-auth CSRF is refreshed only on the next explicit attempt", async () => {
    vi.spyOn(axios, "get").mockResolvedValueOnce({ data: { csrfToken: "expired-anonymous" } });
    await getCsrfToken("portal");
    const client = createApiClient({ kind: "portal" });
    const rejected = vi.fn(async (config) => { throw { config, response: { status: 403,
      data: { error: "CSRF validation failed", code: "CSRF_INVALID" } } }; });
    const post = client.post.bind(client);
    client.post = (url, body) => post(url, body, { adapter: rejected });
    await expect(gql("mutation { requestQuote { id } }", {}, client)).rejects.toMatchObject({ code: "CSRF_INVALID" });
    expect(rejected).toHaveBeenCalledOnce(); expect(axios.get).toHaveBeenCalledOnce();
    expect(getSessionSnapshot("portal").csrfToken).toBeNull();
    vi.mocked(axios.get).mockResolvedValueOnce({ data: { csrfToken: "fresh-anonymous" } });
    const accepted = vi.fn(async (config) => {
      expect(config.headers.get("X-CSRF-Token")).toBe("fresh-anonymous");
      return { config, status: 200, data: { data: { requestQuote: { id: "new" } } } };
    });
    client.post = (url, body) => post(url, body, { adapter: accepted });
    expect(await gql("mutation { requestQuote { id } }", {}, client)).toEqual({ requestQuote: { id: "new" } });
    expect(axios.get).toHaveBeenCalledTimes(2); expect(accepted).toHaveBeenCalledOnce();
  });
});
