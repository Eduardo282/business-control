import { resolveServiceValidityDates } from "../domain/quoteRules.js";

export function buildRegisterQuoteUseCase({
  getConnection,
  quoteRepository,
  contactRepository,
  fulfillment,
  isService,
}) {
  const { findQuoteById, registerQuote } = quoteRepository;
  const { insertContactProduct } = contactRepository;
  const { insertProductFulfillmentRecord, resolveProductFulfillmentTarget } = fulfillment;

  async function getQuoteItemsWithProduct(quoteId, queryRunner) {
    const [rows] = await queryRunner.query(
      `SELECT qi.id, qi.product_id, qi.quantity,
              p.name AS product_name, p.category AS product_category,
              p.product_type, p.folio AS product_folio
       FROM quote_items qi
       JOIN products p ON qi.product_id = p.id
       WHERE qi.quote_id = ?`,
      [quoteId],
    );
    return rows;
  }

  async function registerQuoteWithConnection(id, quote, connection) {
    if (quote.is_registered) {
      return quote;
    }

    const affected = await registerQuote(id, connection);
    if (!affected) {
      throw new Error("No se pudo registrar la cotización");
    }

    if (quote.contact_id) {
      const items = await getQuoteItemsWithProduct(id, connection);
      const serviceItems = items.filter((item) => isService(item));

      if (serviceItems.length > 0) {
        const { startDate, expirationDate } = resolveServiceValidityDates(quote.created_at);

        for (const item of serviceItems) {
          const qty = item.quantity || 1;
          for (let i = 0; i < qty; i++) {
            const contactProductId = await insertContactProduct(
              {
                client_id: quote.client_id,
                contact_id: quote.contact_id,
                product_id: item.product_id,
                license_key: null,
                start_date: startDate,
                expiration_date: expirationDate,
                status: "ACTIVE",
              },
              connection,
            );

            const target = resolveProductFulfillmentTarget(item);
            if (target) {
              await insertProductFulfillmentRecord(connection, target, {
                contact_product_id: contactProductId,
                client_id: quote.client_id,
                contact_id: quote.contact_id,
                product_id: item.product_id,
                folio: quote.folio,
                start_date: startDate,
                expiration_date: expirationDate,
                status: "ACTIVE",
              });
            }
          }
        }
      }
    }

    return findQuoteById(id, connection);
  }

  async function registerQuoteAction(id) {
    const quote = await findQuoteById(id);
    if (!quote) throw new Error("Cotización no encontrada");
    if (quote.is_registered) return quote;

    const connection = await getConnection();
    let txStarted = false;

    try {
      await connection.beginTransaction();
      txStarted = true;

      await registerQuoteWithConnection(id, quote, connection);

      await connection.commit();
      return await findQuoteById(id, connection);
    } catch (error) {
      if (txStarted) await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }

  return { registerQuoteAction, registerQuoteWithConnection };
}
