import { calculateQuotePricing } from "../../../../shared/quotePricingRules.js";
import { fetchFullQuote } from "../quoteRepository.service.js";
import { buildQuoteEmailHtml, buildQuotePdfHtml } from "../quotePdfTemplate.service.js";
import { renderHtmlToPdf } from "../quotePdfGenerator.service.js";
import { validateEmailDeliverability } from "../emailValidator.service.js";

export async function prepareEmailPayload(payload) {
  if (!payload.preparation) return payload;
  if (payload.preparation.type !== "resolved-quote") throw new Error("Unknown email preparation");
  const validation = await validateEmailDeliverability(payload.to);
  if (!validation.valid) throw Object.assign(new Error("Invalid recipient"), { code: "EMAIL_RECIPIENT_INVALID" });
  const quote = await fetchFullQuote(payload.preparation.quoteId);
  const folio = quote.folio || `#${quote.id}`;
  const total = Number(quote.total || 0).toLocaleString("es-MX", { minimumFractionDigits: 2 });
  const text = `Estimado ${quote.contact?.full_name || "cliente"},

Adjunto encontrará la cotización ${folio} por un total de $${total}.

Quedo a su disposición para agendar y revisar cualquier ajuste que considere necesario.

Saludos,
${quote.user?.full_name || "Equipo de Ventas"}`;
  const pdf = await renderHtmlToPdf(buildQuotePdfHtml(quote), { folio });
  return { ...payload, subject: `Cotización ${folio} - ${quote.client.business_name}`, text,
    html: buildQuoteEmailHtml(quote, text, calculateQuotePricing({ items: quote.items || [] })),
    attachments: [{ filename: `Cotizacion_${String(folio).replace(/[^a-zA-Z0-9-_]+/g, "_")}.pdf`, content: Buffer.from(pdf) }] };
}
