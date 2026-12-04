export function buildQuoteRequestUseCases({
  getConnection,
  quoteRepository,
  contactRepository,
  pricingService,
  resolveQuoteFolio,
  enqueueEmail,
  fetchFullQuote,
  registerQuoteWithConnection,
}) {
  const {
    acceptResolvedQuoteRequest,
    createQuote,
    fetchProductsForQuote,
    findContactRequestedQuoteForUpdate,
    findPortalQuote,
    findQuoteById,
    insertQuoteItems,
    replaceQuoteItems,
    resolveQuoteRequest,
    updateQuoteTotal,
  } = quoteRepository;
  const { findContactById } = contactRepository;

  async function priceRequestedItems(items, connection) {
    const productIds = items.map((item) => item.product_id);
    const products = await fetchProductsForQuote(productIds, connection);
    return pricingService.calculate({
      items: items.map((item) => ({
        product_id: item.product_id,
        quantity: item.quantity,
        discount: 0,
      })),
      products,
    });
  }

  async function requestQuoteAction(input, user) {
    const { items } = input;
    const client_id = user.clientId;
    const contact_id = user.contactId;

    const connection = await getConnection();

    try {
      await connection.beginTransaction();

      const pricing = await priceRequestedItems(items, connection);
      const folio = await resolveQuoteFolio({ queryRunner: connection });

      const quoteId = await createQuote({
        folio,
        client_id,
        contact_id,
        total: pricing.total,
        notes: "Solicitud de cotización desde Portal de Contacto",
        status: "SOLICITADA",
        is_contact_requested: 1,
        is_registered: 1,
        is_sent_to_client_portal: 1,
      }, connection);

      await insertQuoteItems(connection, { quoteId, items: pricing.items });

      await connection.commit();

      return {
        id: quoteId,
        folio,
        client_id,
        contact_id,
        user_id: null,
        total: pricing.total,
        subtotal: pricing.subtotal,
        iva: pricing.iva,
        status: "SOLICITADA",
        is_contact_requested: true,
        is_registered: true,
        notes: "Solicitud desde portal",
        created_at: new Date(),
        items: pricing.items,
      };
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }

  async function resolveQuoteRequestAction(requestId, input, user) {
    const { client_id, contact_id, items, notes, folio: inputFolio } = input;

    const connection = await getConnection();

    try {
      await connection.beginTransaction();

      const existing = await findContactRequestedQuoteForUpdate(requestId, connection);
      if (!existing) {
        throw new Error("Solicitud no válida o ya procesada");
      }

      const productIds = items.map((item) => item.product_id);
      const products = await fetchProductsForQuote(productIds, connection);
      const pricing = pricingService.calculate({ items, products });

      const userId = user.id || user.userId;
      const folio = await resolveQuoteFolio({
        explicitFolio: inputFolio || existing.folio,
        queryRunner: connection,
        excludeQuoteId: requestId,
      });
      const resolved = await resolveQuoteRequest({
        quoteId: requestId,
        folio,
        client_id,
        contact_id: contact_id || null,
        user_id: userId,
        total: pricing.total,
        notes,
        queryRunner: connection,
      });
      if (resolved === 0) {
        throw new Error("Solicitud no válida o ya procesada");
      }

      await replaceQuoteItems(connection, {
        quoteId: requestId,
        items: pricing.items,
      });

      const resolvedQuote = await findQuoteById(requestId, connection);
      await registerQuoteWithConnection(requestId, resolvedQuote, connection);

      await acceptResolvedQuoteRequest(requestId, connection);

      const recipient = contact_id ? await findContactById(contact_id, connection) : null;
      if (recipient?.email) {
        await enqueueEmail(recipient.email, `Cotización ${folio}`, "", "", [], {
          kind: "quote", entityId: requestId, queryRunner: connection,
          requestId: `quote-resolved-${String(requestId).padStart(16, "0")}`,
          guard: { documentKind: "quote", entityId: requestId, deliveryContactId: contact_id },
          preparation: { type: "resolved-quote", quoteId: requestId },
        });
      }

      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }

    const fullQuote = await fetchFullQuote(requestId);

    return {
      ...fullQuote,
      status: "ENVIADA",
    };
  }

  async function updatePortalQuoteRequestAction(quoteId, input, user) {
    const { items } = input;

    const connection = await getConnection();
    try {
      await connection.beginTransaction();

      const quote = await findPortalQuote({
        quoteId,
        contactId: user.contactId,
        queryRunner: connection,
      });

      if (!quote) {
        throw new Error("Cotización no encontrada o no tienes permisos para editarla");
      }
      if (quote.status !== "SOLICITADA" && quote.status !== "PENDIENTE") {
        throw new Error("Solo puedes editar cotizaciones pendientes o solicitadas");
      }

      const pricing = await priceRequestedItems(items, connection);
      const folio = await resolveQuoteFolio({
        explicitFolio: quote.folio,
        queryRunner: connection,
        excludeQuoteId: quoteId,
      });

      await replaceQuoteItems(connection, {
        quoteId,
        items: pricing.items,
      });

      await updateQuoteTotal({
        quoteId,
        total: pricing.total,
        folio,
        queryRunner: connection,
      });

      await connection.commit();

      return {
        id: quoteId,
        total: pricing.total,
        folio,
        subtotal: pricing.subtotal,
        iva: pricing.iva,
        status: quote.status,
        is_registered: Boolean(quote.is_registered),
      };
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }

  return {
    requestQuoteAction,
    resolveQuoteRequestAction,
    updatePortalQuoteRequestAction,
  };
}
