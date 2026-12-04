import axios from "axios";
import { useContext } from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AuthContext, AuthProvider } from "./AuthContext";
import { clearSession, getSessionSnapshot, hydrateSession } from "../services/session";

vi.mock("../utils/socketManager.js", () => ({ disconnectSocket: vi.fn() }));
const data = (name) => ({ sessionId: name, user: { name }, csrfToken: `csrf-${name}`, expiresAt: "2026-10-01" });
function Consumer() {
  const value = useContext(AuthContext);
  return <span>{value.loading ? "loading" : value.user?.name || "anonymous"}</span>;
}
beforeEach(() => { clearSession("admin"); clearSession("portal"); vi.clearAllMocks(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); window.history.replaceState({}, "", "/"); });

it("does not let an old authentication failure clear a newer login", async () => {
  let reject;
  vi.spyOn(axios, "get").mockReturnValue(new Promise((_resolve, fail) => { reject = fail; }));
  render(<AuthProvider><Consumer /></AuthProvider>);
  await vi.waitFor(() => expect(axios.get).toHaveBeenCalledOnce());
  act(() => { hydrateSession("admin", data("new user")); });
  await act(async () => { reject({ response: { status: 401 } }); });
  expect(getSessionSnapshot("admin").sessionId).toBe("new user");
  expect(screen.getByText("new user")).toBeInTheDocument();
});

it("clears the current invalid cookie session", async () => {
  hydrateSession("admin", data("invalid"));
  vi.spyOn(axios, "get").mockRejectedValue({ response: { status: 401 } });
  render(<AuthProvider><Consumer /></AuthProvider>);
  await act(async () => {});
  expect(getSessionSnapshot("admin").sessionId).toBeNull();
  expect(screen.getByText("anonymous")).toBeInTheDocument();
});

it("bootstraps without a JS login token and never uses portal identity for admin", async () => {
  window.history.replaceState({}, "", "/portal/login");
  const get = vi.spyOn(axios, "get").mockResolvedValue({ data: data("admin user") });
  render(<AuthProvider><Consumer /></AuthProvider>);
  await act(async () => {});
  expect(get.mock.calls[0][0]).toContain("kind=admin");
  expect(screen.getByText("admin user")).toBeInTheDocument();
});

it("does not clear a known valid session after a network failure", async () => {
  hydrateSession("admin", data("current"));
  vi.spyOn(axios, "get").mockRejectedValue(new Error("Offline"));
  render(<AuthProvider><Consumer /></AuthProvider>);
  await act(async () => {});
  expect(screen.getByText("current")).toBeInTheDocument();
});
