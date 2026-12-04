import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render, cleanup } from "@testing-library/react";
import { io } from "socket.io-client";
import { getSocket, disconnectSocket, createSocketSubscriptions } from "./socketManager.js";
import { clearSession, getSessionSnapshot, hydrateSession } from "../services/session";
import PortalSupport from "../pages/portal/PortalSupport.jsx";

const fake = vi.hoisted(() => ({ sockets: [] }));
vi.mock("socket.io-client", () => ({ io: vi.fn(() => {
  const listeners = new Map();
  const managerListeners = new Map();
  const socket = {
    listeners,
    managerListeners,
    connected: true,
    io: {
      reconnection: vi.fn(),
      on: vi.fn((event, fn) => { if (!managerListeners.has(event)) managerListeners.set(event, new Set()); managerListeners.get(event).add(fn); }),
      off: vi.fn((event, fn) => managerListeners.get(event)?.delete(fn)),
    },
    connect: vi.fn(),
    on: vi.fn((event, fn) => { if (!listeners.has(event)) listeners.set(event, new Set()); listeners.get(event).add(fn); }),
    off: vi.fn((event, fn) => listeners.get(event)?.delete(fn)),
    disconnect: vi.fn(), removeAllListeners: vi.fn(() => listeners.clear()), emit: vi.fn(),
  };
  fake.sockets.push(socket); return socket;
}) }));
vi.mock("react-router-dom", () => ({ useOutletContext: () => ({ contact: { id: 7 } }) }));
const login = (kind, id) => hydrateSession(kind, { sessionId: id, user: { id: 7 }, csrfToken: "csrf", expiresAt: "2026-10-01" });
const fire = (socket, event, data) => [...(socket.listeners.get(event) || [])].forEach((fn) => fn(data));
beforeEach(() => {
  clearSession("admin"); clearSession("portal"); fake.sockets.length = 0; vi.clearAllMocks();
  login("portal", "portal-test"); Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => { cleanup(); disconnectSocket("admin"); disconnectSocket("portal"); vi.unstubAllEnvs(); });

it("shares by scope and public session identity, uses cookies and destroys on logout", () => {
  const identity = getSessionSnapshot("portal");
  const socket = getSocket("portal", identity);
  expect(socket).toBe(getSocket("portal", identity));
  expect(io).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ auth: { kind: "portal" }, withCredentials: true }));
  expect(io.mock.calls[0][1].auth).not.toHaveProperty("token");
  disconnectSocket("portal");
  expect(socket.disconnect).toHaveBeenCalledOnce();
  expect(socket.removeAllListeners).toHaveBeenCalledOnce();
});

it("removes only subscriptions owned by the current view", () => {
  const socket = getSocket("portal", getSessionSnapshot("portal"));
  const existing = () => {}; socket.on("typing:start", existing);
  const subscriptions = createSocketSubscriptions(socket);
  subscriptions.on("typing:start", () => {}); subscriptions.cleanup();
  expect([...socket.listeners.get("typing:start")]).toEqual([existing]);
});

it("portal remounts do not accumulate typing, presence, rating or receipt listeners", () => {
  for (let count = 0; count < 2; count++) {
    const view = render(<PortalSupport />); const socket = fake.sockets[0];
    for (const event of ["typing:start", "typing:stop", "user:disconnected", "user:reconnected", "conversation:rated", "messages:seen"]) {
      expect(socket.listeners.get(event)?.size).toBe(1);
    }
    expect(socket.listeners.has("reconnect")).toBe(false);
    expect(socket.managerListeners.get("reconnect")?.size).toBe(1);
    view.unmount();
    expect([...socket.listeners].filter(([event]) => !["session:revoked", "connect_error"].includes(event))
      .every(([, listeners]) => listeners.size === 0)).toBe(true);
    expect(socket.managerListeners.get("reconnect")?.size).toBe(0);
  }
});

it("revocation stops reconnection and clears only the revoked scope", () => {
  login("admin", "admin-test");
  const admin = getSocket("admin", getSessionSnapshot("admin"));
  const portal = getSocket("portal", getSessionSnapshot("portal"));
  fire(portal, "session:revoked", { kind: "portal" });
  expect(portal.io.reconnection).toHaveBeenCalledWith(false);
  expect(portal.disconnect).toHaveBeenCalledOnce();
  expect(getSessionSnapshot("portal").sessionId).toBeNull();
  expect(getSessionSnapshot("admin").sessionId).toBe("admin-test");
  expect(admin.disconnect).not.toHaveBeenCalled();
});

it("ordinary transport errors do not revoke or disable reconnection", () => {
  const socket = getSocket("portal", getSessionSnapshot("portal"));
  fire(socket, "connect_error", new Error("Network unavailable"));
  expect(socket.disconnect).not.toHaveBeenCalled();
  expect(socket.io.reconnection).not.toHaveBeenCalled();
  expect(getSessionSnapshot("portal").sessionId).toBe("portal-test");
});

it("authentication handshake rejection is terminal", () => {
  const socket = getSocket("portal", getSessionSnapshot("portal"));
  fire(socket, "connect_error", { data: { code: "UNAUTHENTICATED" } });
  expect(getSessionSnapshot("portal").sessionId).toBeNull();
  expect(socket.io.reconnection).toHaveBeenCalledWith(false);
});

it("uses the browser origin for a relative production API URL", () => {
  vi.stubEnv("VITE_API_URL", "/graphql");
  getSocket("portal", getSessionSnapshot("portal"));
  expect(io.mock.calls[0][0]).toBe(window.location.origin);
});

it("does not recreate a connection from a stale identity", () => {
  const snapshot = getSessionSnapshot("portal");
  clearSession("portal");
  expect(getSocket("portal", snapshot)).toBeNull();
  expect(io).not.toHaveBeenCalled();
});
