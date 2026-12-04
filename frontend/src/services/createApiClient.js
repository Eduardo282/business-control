import axios from "axios";
import { clearSession, getSessionSnapshot, invalidateSessionCsrf, isCurrentSession, sessionKind, wasSessionEnded } from "./session";
import { getCsrfToken, isCsrfFailure, staleSessionError } from "./authTransport";
import { getGraphqlBaseUrl } from "./apiLocation";

/**
 * Factory to create a configured Axios client for GraphQL.
 * Avoids duplicating HTTP client setup between backoffice and portal.
 *
 * @param {{ kind?: "admin" | "portal", getKind?: () => "admin" | "portal" }} options
 * @returns {import('axios').AxiosInstance}
 */
export function createApiClient({ kind = "admin", getKind } = {}) {
  const client = axios.create({
    baseURL: getGraphqlBaseUrl(),
    headers: { "Content-Type": "application/json" },
    withCredentials: true,
    timeout: 60000,
  });

  client.interceptors.request.use(async (config) => {
    const selectedKind = sessionKind(getKind?.() || kind);
    const snapshot = getSessionSnapshot(selectedKind);
    const expected = config.expectedRevocation;
    if (expected && (expected.kind !== "portal" || !expected.sessionId || !isCurrentSession(expected) ||
      expected.kind !== selectedKind)) throw staleSessionError();
    config.sessionSnapshot = snapshot;
    config.headers["X-Session-Kind"] = selectedKind;
    const csrfToken = await getCsrfToken(selectedKind, config.cookieOperation);
    config.headers["X-CSRF-Token"] = csrfToken;
    snapshot.csrfToken = csrfToken;
    if (!isCurrentSession(snapshot)) throw staleSessionError();
    return config;
  });

  function endRequestSession(config) {
    const snapshot = config?.sessionSnapshot;
    if (snapshot?.sessionId) clearSession(snapshot.kind, snapshot);
  }

  client.interceptors.response.use((response) => {
    const snapshot = response.config.sessionSnapshot;
    const expected = response.config.expectedRevocation;
    const result = response.data?.data;
    // Only this terminal confirmation may survive the exact originating revocation.
    const confirmedRevocation = expected?.kind === "portal" && expected.kind === snapshot.kind &&
      expected.sessionId === snapshot.sessionId && expected.generation === snapshot.generation &&
      wasSessionEnded(snapshot) && !response.data?.errors?.length && result?.changePortalPassword === true &&
      Object.keys(result).length === 1;
    if (!isCurrentSession(snapshot) && !confirmedRevocation) throw staleSessionError();
    if (isCsrfFailure(response.data)) invalidateSessionCsrf(response.config.sessionSnapshot);
    if (response.data?.errors?.some((error) => error.extensions?.code === "UNAUTHENTICATED")) {
      endRequestSession(response.config);
    }
    return response;
  }, (error) => {
    if (isCsrfFailure(error.response?.data)) invalidateSessionCsrf(error.config?.sessionSnapshot);
    if (error.response?.status === 401) endRequestSession(error.config);
    return Promise.reject(error);
  });

  return client;
}
