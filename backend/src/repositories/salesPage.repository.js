import { productsSummary } from "../../../shared/salesSummary.js";

const BATCH_SIZE = 100;
const COLUMNS = `s.id, s.folio, s.created_at, s.total, s.status, s.quote_id, q.folio AS quote_folio,
  CASE WHEN c.id IS NULL THEN s.client_name ELSE c.business_name END AS client_name,
  CASE WHEN cc.id IS NULL THEN s.contact_name ELSE cc.full_name END AS contact_name,
  cc.email AS contact_email`;
const JOINS = `FROM sales s LEFT JOIN quotes q ON q.id = s.quote_id
  LEFT JOIN clients c ON c.id = s.client_id LEFT JOIN client_contacts cc ON cc.id = s.contact_id`;

export function salesScope(user) {
  if (user.role === "CONTACT_PORTAL") return {
    sql: "s.contact_id = ? AND s.is_sent_to_client_portal = 1 AND s.is_deleted_portal = 0", params: [user.contactId],
  };
  if (user.role === "VENTAS") return { sql: "s.is_deleted_admin = 0 AND s.user_id = ?", params: [user.userId || user.id] };
  return { sql: "s.is_deleted_admin = 0", params: [] };
}

function normalizeRow(row) {
  return { ...row, id: String(row.id), quote_id: row.quote_id == null ? null : String(row.quote_id),
    created_at: new Date(row.created_at).toISOString(), total: Number(row.total), contact_email: row.contact_email || null };
}

async function addProductSummaries(rows, connection) {
  if (!rows.length) return rows;
  const summaries = new Map(rows.map((row) => [String(row.id), { first: [], names: 0, items: 0 }]));
  let cursor = 0;
  // Bound both sale IDs and item rows; keep only two names and counts per sale.
  while (true) {
    const [items] = await connection.query(`SELECT si.id, si.sale_id, p.name
      FROM sale_items si LEFT JOIN products p ON p.id = si.product_id
      WHERE si.sale_id IN (?) AND si.id > ? ORDER BY si.id ASC LIMIT ?`, [[...summaries.keys()], cursor, 500]);
    for (const item of items) {
      const summary = summaries.get(String(item.sale_id));
      summary.items += 1;
      if (item.name) {
        summary.names += 1;
        if (summary.first.length < 2) summary.first.push(item.name);
      }
    }
    if (items.length < 500) break;
    cursor = items.at(-1).id;
  }
  return rows.map((row) => {
    const summary = summaries.get(String(row.id));
    return { ...normalizeRow(row), products_summary: productsSummary(summary.first, summary.names, summary.items) };
  });
}

export async function countScopedSales(scope, connection) {
  const [rows] = await connection.query(`SELECT COUNT(*) AS total FROM sales s WHERE ${scope.sql}`, scope.params);
  return Number(rows[0].total);
}

export async function readSalesSummaryPage(scope, { limit, offset }, connection) {
  const [rows] = await connection.query(`SELECT ${COLUMNS} ${JOINS} WHERE ${scope.sql}
    ORDER BY s.created_at DESC, s.id DESC LIMIT ? OFFSET ?`, [...scope.params, limit, offset]);
  return addProductSummaries(rows, connection);
}

export async function* scanSalesSummaries(scope, connection, { products = true } = {}) {
  let cursor;
  while (true) {
    const cursorSql = cursor ? " AND (s.created_at < ? OR (s.created_at = ? AND s.id < ?))" : "";
    const params = [...scope.params, ...(cursor ? [cursor.created_at, cursor.created_at, cursor.id] : []), BATCH_SIZE];
    const [rows] = await connection.query(`SELECT ${COLUMNS} ${JOINS} WHERE ${scope.sql}${cursorSql}
      ORDER BY s.created_at DESC, s.id DESC LIMIT ?`, params);
    yield products ? await addProductSummaries(rows, connection) : rows.map(normalizeRow);
    if (rows.length < BATCH_SIZE) break;
    cursor = rows.at(-1);
  }
}
