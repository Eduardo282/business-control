import { determineStatus, normalizeProductType } from "../../../utils/serviceStatus.js";

const ALLOWED_STATUS = new Set(["ACTIVE", "EXPIRED", "CANCELLED"]);

export function normalizeStatus(status) {
  const normalized = String(status || "").trim().toUpperCase();
  return ALLOWED_STATUS.has(normalized) ? normalized : "ACTIVE";
}

export function mapServiceRows(rows) {
  return rows.map((row) => ({
    id: row.contact_product_id,
    contact_id: row.contact_id,
    client_id: row.client_id,
    license_key: row.license_key,
    start_date: row.start_date ? new Date(row.start_date).toISOString() : null,
    expiration_date: row.expiration_date ? new Date(row.expiration_date).toISOString() : null,
    status: determineStatus(row.status, row.expiration_date),
    product: {
      id: row.product_id,
      folio: row.product_folio,
      name: row.product_name,
      category: row.product_category,
      current_price: row.current_price,
      product_type: normalizeProductType(row),
    },
    contact: row.contact_id ? {
      id: row.contact_id,
      client_id: row.client_id,
      full_name: row.contact_name,
      email: row.contact_email,
    } : null,
    client: row.client_id ? {
      id: row.client_id,
      business_name: row.business_name,
    } : null,
  }));
}

export function mapStandaloneProducts(rows) {
  const now = new Date();
  const oneYearLater = new Date(now);
  oneYearLater.setFullYear(oneYearLater.getFullYear() + 1);

  return rows.map((row) => ({
    id: `product-${row.product_id}`,
    contact_id: null,
    client_id: row.client_id || null,
    license_key: null,
    start_date: now.toISOString(),
    expiration_date: oneYearLater.toISOString(),
    status: "ACTIVE",
    product: {
      id: row.product_id,
      folio: row.product_folio,
      name: row.product_name,
      category: row.product_category,
      current_price: row.current_price,
      product_type: normalizeProductType(row),
    },
    contact: null,
    client: row.client_id ? {
      id: row.client_id,
      business_name: row.business_name,
    } : null,
  }));
}
