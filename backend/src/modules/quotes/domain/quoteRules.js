export const QUOTE_VALIDITY_DAYS = 15;

export const VALID_ADMIN_QUOTE_STATUSES = new Set([
  "PENDIENTE",
  "ENVIADA",
  "ACEPTADA",
  "RECHAZADA",
  "CANCELADA",
]);

const DAY_IN_MS = 24 * 60 * 60 * 1000;

export function assertGenericQuoteStatusUpdateAllowed(quote) {
  if (!quote) {
    throw new Error("Cotización no encontrada");
  }
  if (quote.is_contact_requested) {
    throw new Error("Las cotizaciones solicitadas por el contacto no pueden cambiarse mediante actualización genérica.");
  }
}

export function isRequestStatus(status) {
  return status === "SOLICITADA" || status === "PENDIENTE";
}

export function resolveServiceValidityDates(createdAt) {
  const startDate = new Date(createdAt);
  const expirationDate = new Date(startDate.getTime() + QUOTE_VALIDITY_DAYS * DAY_IN_MS);
  return {
    startDate: startDate.toISOString().split("T")[0],
    expirationDate: expirationDate.toISOString().split("T")[0],
  };
}
