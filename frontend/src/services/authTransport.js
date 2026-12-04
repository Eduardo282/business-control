import axios from "axios";
import { clearSession, getSessionSnapshot, hydrateSession, invalidateSessionCsrf, isCurrentSession,
  removeLegacySessionTokens, sessionKind, setSessionCsrf } from "./session";
import { authEndpoint } from "./apiLocation";
import { isCookieOperation, withSessionCookieLock } from "./sessionCookieLock";

const csrfRequests = new Map();
const bootstrapRequests = new Map();

function authConfig(kind) {
  return { withCredentials: true, timeout: 60000, headers: { "X-Session-Kind": kind } };
}

export function staleSessionError() {
  return Object.assign(new Error("La sesión cambió. Vuelve a iniciar la operación."), { code: "SESSION_CHANGED" });
}

export function isCsrfFailure(data) {
  const codes = ["CSRF_INVALID", "CSRF_FAILURE"];
  return codes.includes(data?.code) || data?.errors?.some((error) => codes.includes(error.extensions?.code));
}

export async function getCsrfToken(scope, operation) {
  const kind = sessionKind(scope);
  const snapshot = getSessionSnapshot(kind);
  if (snapshot.csrfToken) return snapshot.csrfToken;
  const fetchToken = async () => {
    if (!isCurrentSession(snapshot)) throw staleSessionError();
    const currentToken = getSessionSnapshot(kind).csrfToken;
    if (currentToken) return currentToken;
    const { data } = await axios.get(authEndpoint("/auth/csrf", kind), authConfig(kind));
    if (!data?.csrfToken) throw new Error("Invalid CSRF response");
    if (!setSessionCsrf(kind, data.csrfToken, snapshot)) throw staleSessionError();
    return data.csrfToken;
  };
  // Never wait on a queued lock request while already owning its lock.
  if (isCookieOperation(kind, operation)) return fetchToken();
  const key = `${kind}:${snapshot.generation}`;
  if (!csrfRequests.has(key)) {
    const request = withSessionCookieLock(kind, fetchToken).finally(() => csrfRequests.delete(key));
    csrfRequests.set(key, request);
  }
  return csrfRequests.get(key);
}

export async function bootstrapSession(scope) {
  const kind = sessionKind(scope);
  removeLegacySessionTokens();
  const snapshot = getSessionSnapshot(kind);
  const key = `${kind}:${snapshot.generation}`;
  if (!bootstrapRequests.has(key)) {
    const request = withSessionCookieLock(kind, async () => {
      if (!isCurrentSession(snapshot)) return null;
      const { data } = await axios.get(authEndpoint("/auth/session", kind), authConfig(kind));
      if (!isCurrentSession(snapshot)) return null;
      if (!data?.user) {
        clearSession(kind, snapshot);
        if (data?.csrfToken) setSessionCsrf(kind, data.csrfToken, getSessionSnapshot(kind));
        return null;
      }
      return hydrateSession(kind, data, snapshot) ? data : null;
    }).catch((error) => {
      if (error.response?.status === 401) {
        clearSession(kind, snapshot);
        return null;
      }
      throw error;
    }).finally(() => bootstrapRequests.delete(key));
    bootstrapRequests.set(key, request);
  }
  return bootstrapRequests.get(key);
}

export async function logoutSession(scope) {
  const kind = sessionKind(scope);
  return withSessionCookieLock(kind, async (operation) => {
    const snapshot = getSessionSnapshot(kind);
    const csrfToken = await getCsrfToken(kind, operation);
    if (!isCurrentSession(snapshot)) throw staleSessionError();
    snapshot.csrfToken = csrfToken;
    const config = authConfig(kind);
    config.headers["X-CSRF-Token"] = csrfToken;
    // Do not clear the UI or retry if the server outcome is unknown.
    try { await axios.post(authEndpoint("/auth/logout", kind), {}, config); }
    catch (error) {
      if (isCsrfFailure(error.response?.data)) invalidateSessionCsrf(snapshot);
      throw error;
    }
    if (!clearSession(kind, snapshot) && getSessionSnapshot(kind).sessionId) throw staleSessionError();
  });
}
