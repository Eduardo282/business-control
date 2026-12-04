import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSessionIdentity } from "./useSessionIdentity";
import { guardedSalesRead, SALES_FRESHNESS } from "./useSalesPage";
import { isCurrentSession } from "../services/session";
import { sessionQueryKey } from "../services/sessionQueryCache";
import { getSaleApi } from "../actionsAPI/sales.api";
import { getPortalSaleApi } from "../actionsAPI/portal.api";

const TRANSIENT_READ_CODES = new Set(["NETWORK_ERROR", "INTERNAL_SERVER_ERROR", "DB_POOL_BUSY", "DB_ACQUIRE_TIMEOUT", "RATE_LIMITED"]);

function isTransientReadError(error) {
  const status = error?.status ?? error?.response?.status;
  if (status >= 400 && status < 500 && status !== 408 && status !== 429) return false;
  const codes = [error?.code, error?.extensions?.code, ...(error?.errors || []).map((item) => item.extensions?.code)].filter(Boolean);
  return codes.every((code) => TRANSIENT_READ_CODES.has(code));
}

export function useCachedSale(id, kind) {
  const session = useSessionIdentity(kind);
  const client = useQueryClient();
  const queryKey = sessionQueryKey(kind, session.sessionId, "sales", "detail", id);
  const current = Boolean(session.sessionId && isCurrentSession(session));
  const query = useQuery({ ...SALES_FRESHNESS, queryKey, enabled: current,
    queryFn: async ({ signal }) => {
      const existingQuery = client.getQueryCache().find({ queryKey, exact: true });
      try {
        return await guardedSalesRead(session, signal,
          () => (kind === "portal" ? getPortalSaleApi : getSaleApi)(id, { signal }));
      } catch (error) {
        // A terminal read fences every observer until a successful read replaces it.
        // Cancelled/retired reads must not quarantine a newer authorized result.
        if (!signal.aborted && isCurrentSession(session) && existingQuery &&
          client.getQueryCache().find({ queryKey, exact: true }) === existingQuery &&
          !isTransientReadError(error)) {
          client.setQueryData(queryKey, null);
        }
        throw error;
      }
    },
  });
  const transientRefetch = current && query.isRefetchError && query.data && isTransientReadError(query.error);
  const refreshWarning = transientRefetch ? query.error.message || "Error de conexi\u00f3n con el servidor." : "";
  const blockingError = query.error && !transientRefetch;
  const setSale = (updater) => {
    if (!session.sessionId || !isCurrentSession(session)) return;
    const state = client.getQueryState(queryKey);
    // A previously captured receipt setter must not revive revoked/deleted detail.
    if (state?.data == null || (state.error && !isTransientReadError(state.error))) return;
    client.setQueryData(queryKey, updater);
  };
  return { sale: current && !blockingError ? query.data : null, loading: !current || query.isPending,
    error: current && blockingError ? query.error.message : "", refreshWarning, setSale, session,
    refetchSale: () => query.refetch({ cancelRefetch: false, throwOnError: true }),
  };
}
