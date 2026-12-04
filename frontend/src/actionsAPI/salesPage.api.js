import { gql } from "../utils/graphqlClient";
import { adminAxiosClient } from "./adminAxiosClient";
import { portalAxiosClient } from "./portalAxiosClient";
import { getSessionSnapshot, isCurrentSession } from "../services/session";
import { staleSessionError } from "../services/authTransport";
import { SALES_EXPORT_BATCH_SIZE, SALES_EXPORT_MAX_ROWS, SALES_EXPORT_MAX_BYTES } from "@shared/salesSummary.js";

const PAGE_QUERY = `query SalesPage($input: SalesPageInput!) {
  salesPage(input: $input) {
    rows { id folio created_at total status quote_id quote_folio client_name contact_name products_summary }
    totalCount limit offset snapshotToken
  }
}`;

export async function listSalesPageApi(input, { kind = "admin", signal } = {}) {
  const data = await gql(PAGE_QUERY, { input }, kind === "portal" ? portalAxiosClient : adminAxiosClient, { signal });
  return data.salesPage;
}

export async function getSalesFacetsApi({ kind = "admin", signal } = {}) {
  const data = await gql(`query SalesFacets { salesFacets { clients statuses folios } }`, {},
    kind === "portal" ? portalAxiosClient : adminAxiosClient, { signal });
  return data.salesFacets;
}

export async function collectSalesExport(input, { kind = "admin", signal } = {}) {
  const snapshot = getSessionSnapshot(kind);
  const criteria = { q: input.q, timeZone: input.timeZone, filters: { ...input.filters } };
  const assertIdentity = () => {
    if (!snapshot.sessionId || !isCurrentSession(snapshot)) throw staleSessionError();
    signal?.throwIfAborted();
  };
  const rows = [];
  let token, total, bytes = 0;
  const encoder = new TextEncoder();
  const request = async (offset) => {
    assertIdentity();
    const page = await listSalesPageApi({ ...criteria, limit: SALES_EXPORT_BATCH_SIZE, offset, exportSnapshot: true,
      ...(token ? { snapshotToken: token } : {}) }, { kind, signal });
    assertIdentity();
    if (!Number.isSafeInteger(page.totalCount) || page.totalCount < 0 || page.totalCount > SALES_EXPORT_MAX_ROWS) {
      throw Object.assign(new Error("La exportaci\u00f3n supera el l\u00edmite de memoria. Aplica filtros y vuelve a intentarlo."), { code: "SALES_EXPORT_TOO_LARGE" });
    }
    if (!page.snapshotToken || (token && (token !== page.snapshotToken || total !== page.totalCount))) {
      throw Object.assign(new Error("Las ventas cambiaron durante la exportaci\u00f3n. Vuelve a intentarlo."), { code: "SALES_EXPORT_CHANGED" });
    }
    token = page.snapshotToken;
    total = page.totalCount;
    return page;
  };
  do {
    const page = await request(rows.length);
    if (!page.rows.length && rows.length < total) throw new Error("No se pudo completar la exportaci\u00f3n.");
    for (const row of page.rows) {
      bytes += encoder.encode(JSON.stringify(row)).byteLength;
      if (bytes > SALES_EXPORT_MAX_BYTES) {
        throw Object.assign(new Error("La exportaci\u00f3n supera el l\u00edmite de memoria. Aplica filtros y vuelve a intentarlo."), { code: "SALES_EXPORT_TOO_LARGE" });
      }
      rows.push(row);
    }
    if (rows.length > total) throw new Error("La exportaci\u00f3n no coincide con el total de ventas.");
  } while (rows.length < total);
  // Called after file rendering, immediately before the download side effect.
  const beforeSave = async () => { await request(total); assertIdentity(); };
  return { rows, beforeSave };
}
