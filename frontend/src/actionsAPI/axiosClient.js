import { createApiClient } from "../services/createApiClient";

/**
 * Default API client for backoffice.
 * Shared business operations select the browser route's session kind.
 */
export const axiosClient = createApiClient({
  getKind: () => window.location.pathname.startsWith("/portal") ? "portal" : "admin",
});
