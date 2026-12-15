export const SALES_EXPORT_BATCH_SIZE = 500;
export const SALES_EXPORT_MAX_ROWS = 15_000;
export const SALES_EXPORT_MAX_BYTES = 64 * 1024 * 1024;

export function normalizeSalesSearch(value) {
  return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

export function formatSaleMoney(value) {
  const numeric = Number(value);
  return (Number.isFinite(numeric) ? numeric : 0).toLocaleString("es-MX", { style: "currency", currency: "MXN" });
}

export function formatSaleDate(value, timeZone) {
  if (!value) return "\u2014";
  return new Date(value).toLocaleDateString("es-MX", timeZone ? { timeZone } : undefined);
}

export function createSaleFormatters(timeZone) {
  const money = new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" });
  const date = new Intl.DateTimeFormat("es-MX", { timeZone });
  return {
    money: (value) => money.format(Number(value || 0)),
    date: (value) => value ? date.format(new Date(value)) : "\u2014",
  };
}

export function productsSummary(firstNames, nameCount, itemCount) {
  if (!itemCount) return "Sin productos";
  const visible = firstNames.slice(0, 2).join(", ");
  return nameCount > 2 ? `${visible} +${nameCount - 2}` : visible;
}

export function getSaleProductsSummary(sale) {
  if (typeof sale.products_summary === "string") return sale.products_summary;
  const items = sale.items || [];
  const names = items.map((item) => item.product?.name).filter(Boolean);
  return productsSummary(names, names.length, items.length);
}

export function saleFolio(sale) { return sale.folio || sale.quote_folio || sale.quote?.folio || ""; }
export function saleStatus(sale) { return String(sale.status || "Sin estado").toUpperCase(); }

export function matchesSaleSummary(sale, { q = "", filters = {}, timeZone }, portal = false, formatters) {
  const summary = getSaleProductsSummary(sale);
  if (portal) {
    const search = q.trim().toLowerCase();
    return !search || [sale.id, sale.folio, sale.quote_folio, summary].join(" ").toLowerCase().includes(search);
  }
  const client = sale.client_name || "";
  const status = saleStatus(sale);
  const search = normalizeSalesSearch(q);
  const text = normalizeSalesSearch([sale.id, sale.folio, sale.quote_folio, client,
    sale.contact_name, sale.contact_email, summary, status, formatters ? formatters.money(sale.total) : formatSaleMoney(sale.total),
    formatters ? formatters.date(sale.created_at) : formatSaleDate(sale.created_at, timeZone)].join(" "));
  return (!search || text.includes(search)) &&
    (!normalizeSalesSearch(filters.client) || normalizeSalesSearch(client) === normalizeSalesSearch(filters.client)) &&
    (!normalizeSalesSearch(filters.status) || normalizeSalesSearch(status) === normalizeSalesSearch(filters.status)) &&
    (!normalizeSalesSearch(filters.folio) || normalizeSalesSearch(saleFolio(sale)) === normalizeSalesSearch(filters.folio));
}

/**
 * Deduplicate and sort facet values ignoring case and accents.
 * @param {Array<string>} values
 * @returns {Array<string>}
 */
export function uniqueSaleFacetValues(values) {
  const unique = new Map();
  for (const value of values) {
    const safe = String(value || "").trim();
    const key = normalizeSalesSearch(safe);
    if (key && !unique.has(key)) unique.set(key, safe);
  }
  return [...unique.values()].sort((a, b) => a.localeCompare(b, "es", { sensitivity: "base" }));
}


export function isLargeExport(rowCount) {
  return Number(rowCount) > SALES_EXPORT_MAX_ROWS;
}

