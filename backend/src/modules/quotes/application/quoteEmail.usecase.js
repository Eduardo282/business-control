export function buildQuoteEmailUseCase({ defaultDependencies }) {
  return async function sendQuoteEmailAction(
    { quote_id, contact_email, message, prefetchedQuote, request_id },
    dependencies = defaultDependencies,
  ) {
    const {
      fetchFullQuote: fetchQuote,
      renderHtmlToPdf: renderPdf,
      buildQuotePdfHtml: buildPdfHtml,
      buildQuoteEmailHtml: buildEmailHtml,
      calculateQuotePricing: calcPricing,
      validateEmailDeliverability: validateEmail,
      sendQuoteEmailMessage: sendEmail,
      logger: actionLogger,
    } = dependencies;

    const trackingId = `quote-email-${quote_id}-${Date.now()}`;
    const startedAt = Date.now();

    const [quote, emailValidation] = await Promise.all([
      prefetchedQuote ? Promise.resolve(prefetchedQuote) : fetchQuote(quote_id),
      validateEmail(contact_email),
    ]);

    if (!emailValidation.valid) {
      actionLogger.warn(`[${trackingId}] Send blocked for ${contact_email}: ${emailValidation.reason}`);
      throw new Error(`No se pudo enviar el correo: ${emailValidation.reason}`);
    }

    const pdfHtml = buildPdfHtml(quote);
    const folio = quote.folio || `#${quote.id}`;

    const pricingData = calcPricing({ items: quote.items || [] });
    const emailHtml = buildEmailHtml(quote, message, pricingData);
    const subject = `Cotización ${folio} - ${quote.client.business_name}`;
    const pdfFilename = `Cotizacion_${String(folio).replace(/[^a-zA-Z0-9-_]+/g, "_")}.pdf`;

    // Persist the prepared attachment; the worker owns SMTP and business reconciliation.
    const pdfBuffer = await renderPdf(pdfHtml, { folio });

    const result = await sendEmail({
      to: contact_email,
      subject,
      textMessage: message,
      htmlBody: emailHtml,
      pdfBuffer,
      pdfFilename,
      quoteId: quote_id,
      identity: { quoteId: quote.id, total: quote.total, items: quote.items, message, subject },
      requestId: request_id,
    });
    actionLogger.info(`[${trackingId}] Quote email job recorded (${Date.now() - startedAt}ms)`);
    return result;
  };
}
