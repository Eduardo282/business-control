import { resolveUserId, buildSaleFolio, buildSaleNotificationHtml } from "../domain/sale.domain.js";

export function buildCreateSaleUseCases({ getConnection, saleRepository, contactRepository, sendEmail }) {
  async function createSaleFromQuoteAction(input, user) {
    const quoteId = input?.quote_id;
    const quoteItemIds = Array.from(
      new Set((input?.quote_item_ids || []).map((id) => String(id))),
    );

    if (!quoteId) throw new Error("La cotización es requerida.");
    if (!quoteItemIds.length) {
      throw new Error("Selecciona al menos un producto para vender.");
    }

    const connection = await getConnection();

    try {
      await connection.beginTransaction();

      const quote = await saleRepository.findAcceptedQuoteForSale(quoteId, connection);
      if (!quote) {
        throw new Error("Solo se pueden vender productos de cotizaciones aceptadas.");
      }

      const quoteItems = await saleRepository.findQuoteItemsForSale({
        quoteId,
        quoteItemIds,
      }, connection);

      if (quoteItems.length !== quoteItemIds.length) {
        throw new Error("Uno o más productos no pertenecen a la cotización.");
      }

      const soldItemIds = await saleRepository.findSoldQuoteItemIds({ quoteItemIds }, connection);
      if (soldItemIds.length > 0) {
        throw new Error("Uno o más productos ya fueron vendidos.");
      }

      const total = quoteItems.reduce(
        (sum, item) => sum + (Number(item.total) || 0),
        0,
      );
      const saleId = await saleRepository.createSale({
        quote_id: quote.id,
        client_id: quote.client_id,
        contact_id: quote.contact_id,
        user_id: resolveUserId(user),
        total,
        notes: input?.notes || null,
      }, connection);

      await saleRepository.insertSaleItems(connection, {
        saleId,
        items: quoteItems,
      });

      await saleRepository.updateSaleFolio({
        saleId,
        folio: buildSaleFolio(saleId),
        queryRunner: connection,
      });

      const createdSale = await saleRepository.findSaleById(saleId, connection);

      // Automatically enable portal access and send email notification
      if (quote.contact_id) {
          await saleRepository.updateSalePortalStatus({
            saleId: saleId,
            isSentToClientPortal: 1,
            contactId: quote.contact_id,
          }, connection);

          const contact = await contactRepository.findContactById(quote.contact_id, connection);
          if (contact && contact.email) {
            const subject = `Venta #${createdSale.folio} Generada`;
            const text = `Se ha generado la venta #${createdSale.folio}. Puedes consultarla en tu portal.`;
            const html = buildSaleNotificationHtml({
              contactName: contact.full_name || "Cliente",
              folio: createdSale.folio,
              total: createdSale.total,
            });
            await sendEmail(contact.email, subject, text, html, [], {
              kind: "sale-notification", entityId: saleId, queryRunner: connection,
              requestId: `sale-created-${String(saleId).padStart(16, "0")}`,
              guard: { documentKind: "sale", entityId: saleId, deliveryContactId: quote.contact_id },
            });
          }
      }

      const result = await saleRepository.findSaleById(saleId, connection);
      await connection.commit();
      return result;
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }

  return {
    createSaleFromQuoteAction,
  };
}
