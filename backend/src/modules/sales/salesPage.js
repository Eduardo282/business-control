import { createHash } from "node:crypto";
import { GraphQLError } from "graphql";
import { pool } from "../../config/db.js";
import { requireRoles } from "../../middlewares/role.middleware.js";
import { countScopedSales, readSalesSummaryPage, salesScope, scanSalesSummaries } from "../../repositories/salesPage.repository.js";
import { createSaleFormatters, matchesSaleSummary, normalizeSalesSearch, saleFolio, saleStatus, uniqueSaleFacetValues,
  SALES_EXPORT_BATCH_SIZE, SALES_EXPORT_MAX_ROWS, SALES_EXPORT_MAX_BYTES } from "../../../../shared/salesSummary.js";

function badInput(message) { return new GraphQLError(message, { extensions: { code: "BAD_USER_INPUT" } }); }

function criteriaFor(input, portal) {
  const timeZone = input.timeZone;
  if (typeof timeZone !== "string" || timeZone.length > 100) throw badInput("Zona horaria requerida.");
  try { new Intl.DateTimeFormat("es-MX", { timeZone }).format(0); }
  catch { throw badInput("Zona horaria no v\u00e1lida."); }
  const q = input.q || "";
  const filters = Object.fromEntries(["client", "status", "folio"].map((key) => [key, input.filters?.[key] || ""]));
  if ([q, ...Object.values(filters)].some((value) => typeof value !== "string")) throw badInput("B\u00fasqueda no v\u00e1lida.");
  if (portal && Object.values(filters).some(Boolean)) throw badInput("Filtros no disponibles en el portal.");
  return { q, filters, timeZone };
}

async function readSnapshot(db, work) {
  const connection = await db.getConnection();
  try {
    await connection.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
    await connection.query("START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY");
    const result = await work(connection);
    await connection.commit();
    return result;
  } catch (error) {
    try { await connection.rollback(); } catch { connection.destroy(); }
    throw error;
  } finally { connection.release(); }
}

export async function getSalesPage(user, input, sessionId, db = pool) {
  requireRoles(user, ["ADMIN", "VENTAS", "CONTACT_PORTAL"]);
  const portal = user.role === "CONTACT_PORTAL";
  const criteria = criteriaFor(input, portal);
  const exporting = Boolean(input.exportSnapshot || input.snapshotToken);
  const limit = input.limit ?? 5, offset = input.offset ?? 0;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > (exporting ? SALES_EXPORT_BATCH_SIZE : 100) || !Number.isSafeInteger(offset) || offset < 0) throw badInput("Paginaci\u00f3n no v\u00e1lida.");
  if (input.snapshotToken && !/^[a-f0-9]{64}$/.test(input.snapshotToken)) throw badInput("Token de exportaci\u00f3n no v\u00e1lido.");
  const scope = salesScope(user);
  const scanning = (portal ? criteria.q.trim() : normalizeSalesSearch(criteria.q)) ||
    Object.values(criteria.filters).some((value) => normalizeSalesSearch(value)) || input.exportSnapshot || input.snapshotToken;
  return readSnapshot(db, async (connection) => {
    if (!scanning) {
      const totalCount = await countScopedSales(scope, connection);
      const rows = await readSalesSummaryPage(scope, { limit, offset }, connection);
      return { rows, totalCount, limit, offset, snapshotToken: null };
    }
    // Legacy joined/formatted search is deliberately O(visible sales), not an
    // indexed SQL search. Export fingerprint validation repeats this bounded scan.
    const hash = createHash("sha256").update(JSON.stringify([user.role, scope.params, sessionId, criteria]));
    const formatters = createSaleFormatters(criteria.timeZone);
    let totalCount = 0;
    let exportBytes = 0;
    const rows = [];
    for await (const batch of scanSalesSummaries(scope, connection)) {
      for (const row of batch) {
        if (!matchesSaleSummary(row, criteria, portal, formatters)) continue;
        const serialized = JSON.stringify(row);
        hash.update(serialized).update("\n");
        if (totalCount >= offset && rows.length < limit) rows.push(row);
        totalCount += 1;
        if (exporting) {
          exportBytes += Buffer.byteLength(serialized);
          if (totalCount > SALES_EXPORT_MAX_ROWS || exportBytes > SALES_EXPORT_MAX_BYTES) {
            throw new GraphQLError("La exportaci\u00f3n supera el l\u00edmite de memoria. Aplica filtros y vuelve a intentarlo.", { extensions: { code: "SALES_EXPORT_TOO_LARGE" } });
          }
        }
      }
    }
    const snapshotToken = hash.digest("hex");
    if (input.snapshotToken && input.snapshotToken !== snapshotToken) {
      throw new GraphQLError("Las ventas cambiaron durante la exportaci\u00f3n. Vuelve a intentarlo.", { extensions: { code: "SALES_EXPORT_CHANGED" } });
    }
    return { rows, totalCount, limit, offset, snapshotToken: input.exportSnapshot || input.snapshotToken ? snapshotToken : null };
  });
}

export async function getSalesFacets(user, db = pool) {
  requireRoles(user, ["ADMIN", "VENTAS", "CONTACT_PORTAL"]);
  return readSnapshot(db, async (connection) => {
    const clients = [], statuses = [], folios = [];
    for await (const rows of scanSalesSummaries(salesScope(user), connection, { products: false })) {
      for (const row of rows) {
        clients.push(row.client_name); statuses.push(saleStatus(row)); folios.push(saleFolio(row));
      }
    }
    return { clients: uniqueSaleFacetValues(clients), statuses: uniqueSaleFacetValues(statuses), folios: uniqueSaleFacetValues(folios) };
  });
}
