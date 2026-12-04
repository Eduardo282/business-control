import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { gql } from "../utils/graphqlClient";
import { clearMasterGrant, createMasterGrantApi, getMasterGrant, loginApi, registerUserApi, subscribeMasterGrant } from "./auth.api";
import { createRoleApi, deleteRoleApi } from "./roles.api";
import { adminAxiosClient } from "./adminAxiosClient";
import { clearSession, getSessionSnapshot } from "../services/session";

vi.mock("../utils/graphqlClient", () => ({ gql: vi.fn() }));

describe("master authorization grants", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-22T12:00:00Z"));
    vi.resetAllMocks();
    clearMasterGrant();
    localStorage.clear();
    sessionStorage.clear();
  });
  afterEach(() => {
    clearMasterGrant();
    vi.useRealTimers();
  });

  async function authorize() {
    gql.mockResolvedValueOnce({ createMasterGrant: { token: "master-grant", expiresAt: Date.now() + 900000 } });
    expect(await createMasterGrantApi("master-password")).toBe(true);
  }

  it("keeps grants in memory and expires them exactly at the server deadline", async () => {
    const listener = vi.fn();
    const unsubscribe = subscribeMasterGrant(listener);
    await authorize();
    expect(getMasterGrant()).toBe("master-grant");
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    await vi.advanceTimersByTimeAsync(899999);
    expect(getMasterGrant()).toBe("master-grant");
    await vi.advanceTimersByTimeAsync(1);
    expect(getMasterGrant()).toBeNull();
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
  });

  it("passes grants as mutation arguments for registration and both role operations", async () => {
    await authorize();
    gql.mockResolvedValueOnce({ registerUser: { id: "1" } });
    expect(await registerUserApi("Name", "user@example.test", "555", "password", "VENTAS")).toEqual({ id: "1" });
    expect(gql).toHaveBeenLastCalledWith(expect.stringContaining("masterGrant: $masterGrant"), {
      input: { full_name: "Name", email: "user@example.test", telefono: "555", password: "password", role_name: "VENTAS" },
      masterGrant: "master-grant",
    }, adminAxiosClient);
    gql.mockResolvedValueOnce({ createRole: { id: "2", name: "VENTAS" } });
    expect(await createRoleApi("VENTAS")).toEqual({ id: "2", name: "VENTAS" });
    expect(gql).toHaveBeenLastCalledWith(expect.stringContaining("masterGrant: $masterGrant"), { name: "VENTAS", masterGrant: "master-grant" }, adminAxiosClient);
    gql.mockResolvedValueOnce({ deleteRole: true });
    expect(await deleteRoleApi("2")).toBe(true);
    expect(gql).toHaveBeenLastCalledWith(expect.stringContaining("masterGrant: $masterGrant"), { id: "2", masterGrant: "master-grant" }, adminAxiosClient);
    await vi.advanceTimersByTimeAsync(900000);
    gql.mockResolvedValueOnce({ deleteRole: true });
    await deleteRoleApi("2");
    expect(gql).toHaveBeenLastCalledWith(expect.any(String), { id: "2", masterGrant: null }, adminAxiosClient);
  });

  it.each([null, {}, { token: "x" }, { token: "x", expiresAt: NaN }, { token: "", expiresAt: Infinity }, { token: "x", expiresAt: 1 }])(
    "fails closed for malformed or expired grants: %j", async (createMasterGrant) => {
      await authorize();
      gql.mockResolvedValueOnce({ createMasterGrant });
      expect(await createMasterGrantApi("wrong")).toBe(false);
      expect(getMasterGrant()).toBeNull();
    },
  );

  it("clears previous authorization when password verification fails", async () => {
    await authorize();
    gql.mockRejectedValueOnce(new Error("Offline"));
    await expect(createMasterGrantApi("password")).rejects.toThrow("Offline");
    expect(getMasterGrant()).toBeNull();
  });

  it("does not restore authorization from a response received after leaving the flow", async () => {
    let resolveRequest;
    gql.mockReturnValueOnce(new Promise((resolve) => { resolveRequest = resolve; }));
    const request = createMasterGrantApi("password");
    clearMasterGrant();
    resolveRequest({ createMasterGrant: { token: "stale", expiresAt: Date.now() + 900000 } });
    expect(await request).toBe(false);
    expect(getMasterGrant()).toBeNull();
  });

  it("ignores an older verification response without clearing the newest grant", async () => {
    let resolveRequest;
    gql.mockReturnValueOnce(new Promise((resolve) => { resolveRequest = resolve; }));
    const older = createMasterGrantApi("password");
    await authorize();
    resolveRequest({ createMasterGrant: null });
    expect(await older).toBe(false);
    expect(getMasterGrant()).toBe("master-grant");
  });
});

describe("cookie login", () => {
  beforeEach(() => { clearSession("admin"); clearSession("portal"); vi.clearAllMocks(); localStorage.clear(); sessionStorage.clear(); });
  it("selects only cookie metadata and hydrates explicit admin state without browser tokens", async () => {
    const result = { user: { id: "1", full_name: "Admin" }, csrf_token: "csrf-admin", session_id: "public-admin-id", expires_at: "2026-10-01" };
    gql.mockResolvedValueOnce({ login: result });
    expect(await loginApi("admin@example.test", "password")).toEqual(result);
    const [query, variables, client] = gql.mock.calls[0];
    expect(query).not.toMatch(/\btoken\b/);
    expect(query).toContain("csrf_token"); expect(query).toContain("session_id"); expect(query).toContain("expires_at");
    expect(variables.input.email).toBe("admin@example.test"); expect(client).toBe(adminAxiosClient);
    expect(getSessionSnapshot("admin").sessionId).toBe("public-admin-id");
    expect(getSessionSnapshot("portal").sessionId).toBeNull();
    expect(localStorage.length).toBe(0); expect(sessionStorage.length).toBe(0);
  });
  it("rejects a stale login result rather than restoring the old identity", async () => {
    let resolve;
    gql.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    const pending = loginApi("old@example.test", "password");
    await vi.waitFor(() => expect(gql).toHaveBeenCalledOnce());
    clearSession("admin");
    resolve({ login: { user: { id: "old" }, csrf_token: "csrf-old", session_id: "old", expires_at: "2026-10-01" } });
    await expect(pending).rejects.toMatchObject({ code: "SESSION_CHANGED" });
    expect(getSessionSnapshot("admin").sessionId).toBeNull();
  });
});
