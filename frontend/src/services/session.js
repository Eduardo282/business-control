import { disconnectSocket } from "../utils/socketManager.js";
import { clearSessionQueryCache } from "./sessionQueryCache";

export const SESSION_ENDED = "business-control:session-ended";
export const SESSION_CHANGED = "business-control:session-changed";
export const SESSION_REFRESH = "business-control:session-refresh";
const sessions = {
  admin: { generation: 0, sessionId: null, user: null, csrfToken: null, expiresAt: null },
  portal: { generation: 0, sessionId: null, user: null, csrfToken: null, expiresAt: null },
};
const pendingReplacements = new Map();
const endedSessions = new Map();
const channel = typeof window !== "undefined" && window.BroadcastChannel
  ? new window.BroadcastChannel("business-control:sessions") : null;

export function sessionKind(scope) {
  if (scope === "backoffice") return "admin";
  if (scope === "admin" || scope === "portal") return scope;
  throw new Error("Unknown session scope");
}

export function removeLegacySessionTokens() {
  // Do not touch drafts, theme preferences, reset credentials, or master grants.
  for (const storage of [localStorage, sessionStorage]) {
    storage.removeItem("bc_token");
    storage.removeItem("bc_portal_token");
  }
}

export function getSessionSnapshot(scope) {
  const kind = sessionKind(scope);
  return { kind, ...sessions[kind] };
}

export function isCurrentSession(snapshot) {
  if (!snapshot) return false;
  const current = sessions[snapshot.kind];
  return Boolean(current && current.generation === snapshot.generation && current.sessionId === snapshot.sessionId);
}

export function wasSessionEnded(snapshot) {
  if (!snapshot?.sessionId) return false;
  const current = sessions[snapshot.kind];
  const ended = endedSessions.get(snapshot.kind);
  return Boolean(current && !current.sessionId && current.generation === snapshot.generation + 1 &&
    ended?.sessionId === snapshot.sessionId && ended.generation === snapshot.generation);
}

function notify(kind, event = SESSION_CHANGED) {
  window.dispatchEvent(new CustomEvent(event, {
    detail: { kind, scope: kind === "admin" ? "backoffice" : "portal", ...sessions[kind] },
  }));
}

export function beginSessionChange(scope) {
  const kind = sessionKind(scope);
  clearSessionQueryCache(kind, sessions[kind].sessionId);
  disconnectSocket(kind);
  sessions[kind] = { generation: sessions[kind].generation + 1, sessionId: null,
    user: null, csrfToken: null, expiresAt: null };
  endedSessions.delete(kind);
  pendingReplacements.set(kind, sessions[kind].generation);
  notify(kind);
  return getSessionSnapshot(kind);
}

export function finishSessionChange(snapshot) {
  if (pendingReplacements.get(snapshot.kind) === snapshot.generation) pendingReplacements.delete(snapshot.kind);
}

export function setSessionCsrf(scope, csrfToken, expected) {
  const kind = sessionKind(scope);
  if (!isCurrentSession(expected)) return false;
  sessions[kind].csrfToken = csrfToken;
  return true;
}

export function invalidateSessionCsrf(expected) {
  if (!isCurrentSession(expected) || sessions[expected.kind].csrfToken !== expected.csrfToken) return false;
  sessions[expected.kind].csrfToken = null;
  return true;
}

export function hydrateSession(scope, data, expected) {
  const kind = sessionKind(scope);
  if (expected && !isCurrentSession(expected)) return false;
  if (!data?.sessionId || !data?.user || !data?.csrfToken) {
    throw new Error("Invalid session response");
  }
  const changed = sessions[kind].sessionId !== data.sessionId;
  if (changed) {
    clearSessionQueryCache(kind, sessions[kind].sessionId);
    disconnectSocket(kind);
    sessions[kind].generation += 1;
  }
  sessions[kind] = { ...sessions[kind], user: data.user, csrfToken: data.csrfToken,
    expiresAt: data.expiresAt, sessionId: data.sessionId };
  pendingReplacements.delete(kind);
  endedSessions.delete(kind);
  removeLegacySessionTokens();
  notify(kind);
  if (changed) channel?.postMessage({ type: "changed", kind, sessionId: data.sessionId });
  return true;
}

export function clearSession(scope, expected, { broadcast = true } = {}) {
  const kind = sessionKind(scope);
  // A response from an earlier session must not log out a newer login.
  if (expected && !isCurrentSession(expected)) return false;
  const sessionId = sessions[kind].sessionId;
  endedSessions.set(kind, { sessionId, generation: sessions[kind].generation });
  pendingReplacements.delete(kind);
  clearSessionQueryCache(kind, sessionId);
  disconnectSocket(kind);
  sessions[kind] = { generation: sessions[kind].generation + 1, sessionId: null,
    user: null, csrfToken: null, expiresAt: null };
  removeLegacySessionTokens();
  if (kind === "portal") sessionStorage.removeItem("bc_portal_contact");
  notify(kind, SESSION_ENDED);
  if (broadcast && sessionId) channel?.postMessage({ type: "ended", kind, sessionId });
  return true;
}

if (typeof window !== "undefined") {
  window.addEventListener("business-control:session-revoked", (event) => {
    clearSession(event.detail.kind, event.detail.snapshot);
  });
}
if (channel) {
  channel.onmessage = ({ data }) => {
    if (!["admin", "portal"].includes(data?.kind)) return;
    const current = getSessionSnapshot(data.kind);
    const ended = endedSessions.get(data.kind);
    // Duplicate delivery must preserve the original revocation marker and generation.
    if (data.type === "ended" && ended?.sessionId && data.sessionId === ended.sessionId &&
      !current.sessionId && current.generation === ended.generation + 1) return;
    // An ended message for the replaced identity must not invalidate its pending login.
    const replacing = pendingReplacements.get(data.kind) === current.generation;
    if (data.type === "ended" && !replacing && (current.sessionId === data.sessionId || !current.sessionId)) {
      clearSession(data.kind, current, { broadcast: false });
    } else if (data.type === "changed" && current.sessionId !== data.sessionId) {
      clearSession(data.kind, current, { broadcast: false });
      window.dispatchEvent(new CustomEvent(SESSION_REFRESH, { detail: { kind: data.kind } }));
    }
  };
}
