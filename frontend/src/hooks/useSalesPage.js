import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSessionIdentity } from "./useSessionIdentity";
import { isCurrentSession } from "../services/session";
import { staleSessionError } from "../services/authTransport";
import { sessionQueryKey } from "../services/sessionQueryCache";
import { getSalesFacetsApi, listSalesPageApi } from "../actionsAPI/salesPage.api";

// External changes become visible on stale focus/remount refetch, not instantly.
export const SALES_FRESHNESS = { staleTime: 30_000, refetchOnWindowFocus: true, refetchOnMount: true };
const EMPTY_FACETS = { clients: [], statuses: [], folios: [] };

export async function guardedSalesRead(snapshot, signal, read) {
  if (!snapshot.sessionId || !isCurrentSession(snapshot)) throw staleSessionError();
  signal?.throwIfAborted();
  const result = await read();
  if (!isCurrentSession(snapshot)) throw staleSessionError();
  signal?.throwIfAborted();
  return result;
}

export function useSalesPage({ kind = "admin", q, filters = EMPTY_FACETS, pageIndex, pageSize, setPageIndex, facetsRequested = false }) {
  const session = useSessionIdentity(kind);
  const [debouncedQ, setDebouncedQ] = useState(q);
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  useEffect(() => {
    if (q === debouncedQ) return;
    const timer = setTimeout(() => { setPageIndex(0); setDebouncedQ(q); }, 250);
    return () => clearTimeout(timer);
  }, [q, debouncedQ, setPageIndex]);
  const input = useMemo(() => ({ q: debouncedQ, timeZone,
    filters: { client: filters.client || "", status: filters.status || "", folio: filters.folio || "" },
    limit: pageSize, offset: pageIndex * pageSize,
  }), [debouncedQ, timeZone, filters.client, filters.status, filters.folio, pageSize, pageIndex]);
  const enabled = Boolean(session.sessionId && isCurrentSession(session));
  const query = useQuery({ ...SALES_FRESHNESS,
    queryKey: sessionQueryKey(kind, session.sessionId, "sales", "page", input), enabled,
    queryFn: ({ signal }) => guardedSalesRead(session, signal, () => listSalesPageApi(input, { kind, signal })),
  });
  const facets = useQuery({ ...SALES_FRESHNESS,
    queryKey: sessionQueryKey(kind, session.sessionId, "sales", "facets"), enabled: enabled && kind === "admin" && facetsRequested,
    queryFn: ({ signal }) => guardedSalesRead(session, signal, () => getSalesFacetsApi({ kind, signal })),
  });
  const current = enabled && q === debouncedQ;
  const data = current ? query.data : undefined;
  const totalCount = data?.totalCount || 0;
  const pageCount = Math.max(1, Math.ceil(totalCount / pageSize));
  useEffect(() => {
    if (data) setPageIndex((index) => Math.min(index, pageCount - 1));
  }, [data, pageCount, setPageIndex]);
  return { rows: data?.rows || [], totalCount, pageCount,
    loading: !current || query.isPending,
    error: current ? query.error || facets.error : null,
    facets: enabled ? facets.data || EMPTY_FACETS : EMPTY_FACETS,
    facetsLoading: enabled && facetsRequested && facets.isPending,
    exportInput: { ...input, q }, session,
  };
}
