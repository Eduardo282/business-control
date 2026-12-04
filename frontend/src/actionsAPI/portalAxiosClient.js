import { createApiClient } from "../services/createApiClient";

/**
 * Dedicated API client for portal context.
 * Always selects the portal cookie session, irrespective of the route.
 */
export const portalAxiosClient = createApiClient({
  kind: "portal",
});
