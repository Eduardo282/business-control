export function buildQuotePdfUseCase({ defaultDependencies }) {
  return async function generateQuotePdfAction(input, dependencies = defaultDependencies) {
    const quote_id = typeof input === "object" ? input?.quote_id || input?.id : input;
    const {
      fetchFullQuote: fetchQuote,
      buildQuotePdfHtml: buildHtml,
      renderHtmlToPdf: renderPdf,
      logger: actionLogger,
    } = dependencies;

    const trackingId = `quote-pdf-${quote_id}-${Date.now()}`;
    const quote = await fetchQuote(quote_id);
    const pdfHtml = buildHtml(quote);
    const folio = quote.folio || `#${quote.id}`;
    const pdfBuffer = await renderPdf(pdfHtml, { folio });

    actionLogger.info(`[${trackingId}] PDF generated for quote ${folio} (${pdfBuffer.length} bytes)`);
    return Buffer.from(pdfBuffer).toString("base64");
  };
}
