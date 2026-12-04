const PRODUCT_FOLIO_PREFIXES = {
  PRODUCT: "PRD",
  CONTPAQI: "PRD",
  SERVICE: "SRV",
};

export function buildProductFolio(productId, productType) {
  const prefix = PRODUCT_FOLIO_PREFIXES[productType] || PRODUCT_FOLIO_PREFIXES.PRODUCT;
  return `${prefix}-${String(productId).padStart(6, "0")}`;
}

const PRODUCT_FIELD_LABELS = {
  name: "nombre",
  category: "categoría",
  users_count: "usuarios",
  description: "descripción",
};

export function buildProductUpdateSummary(fields) {
  const labels = Object.keys(fields)
    .map((key) => PRODUCT_FIELD_LABELS[key] || key)
    .join(", ");

  return labels ? `Datos editados: ${labels}` : "Datos del producto editados";
}
