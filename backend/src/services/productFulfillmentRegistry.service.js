import { normalizeProductType } from "../utils/serviceStatus.js";

const PRODUCT_FULFILLMENT_TARGETS = [
  {
    type: "SERVICE",
    tableName: "services",
    foreignKeyPrefix: "services",
    keywords: ["servicio"],
  },
];


export function resolveProductFulfillmentTarget(product = {}) {
  const normalizedType = normalizeProductType(product);
  return (
    PRODUCT_FULFILLMENT_TARGETS.find((target) => target.type === normalizedType) || null
  );
}

export async function insertProductFulfillmentRecord(
  connection,
  target,
  {
    contact_product_id,
    client_id,
    contact_id,
    product_id,
    folio,
    start_date,
    expiration_date,
    status = "ACTIVE",
  },
) {
  if (!target) return;
  if (target.type !== "SERVICE" || target.tableName !== "services") {
    throw new Error("Unsupported product fulfillment target");
  }

  await connection.query(
    `INSERT INTO ${target.tableName} (
      contact_product_id,
      client_id,
      contact_id,
      product_id,
      folio,
      start_date,
      expiration_date,
      status
    ) VALUES (
      :contact_product_id,
      :client_id,
      :contact_id,
      :product_id,
      :folio,
      :start_date,
      :expiration_date,
      :status
    )`,
    {
      contact_product_id,
      client_id,
      contact_id,
      product_id,
      folio,
      start_date,
      expiration_date,
      status,
    },
  );
}

export async function cancelProductFulfillmentByFolio(
  connection,
  { folio, contact_id },
) {
  if (!folio) return 0;
  try {
    const contactFilter = contact_id ? " AND contact_id = :contact_id" : "";
    const sContactFilter = contact_id ? " AND s.contact_id = :contact_id" : "";

    await connection.query(
      `UPDATE services
       SET status = 'CANCELLED'
       WHERE folio = :folio${contactFilter}`,
      { folio, contact_id },
    );

    const [result] = await connection.query(
      `UPDATE contact_products cp
       JOIN services s ON s.contact_product_id = cp.id
       SET cp.status = 'CANCELLED'
       WHERE s.folio = :folio${sContactFilter}`,
      { folio, contact_id },
    );

    return result?.affectedRows || 0;
  } catch (err) {
    if (err.code !== "ER_NO_SUCH_TABLE") throw err;
    return 0;
  }
}
