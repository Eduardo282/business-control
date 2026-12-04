import {
  assertGenericQuoteStatusUpdateAllowed,
  isRequestStatus,
} from "../domain/quoteRules.js";

export function buildQuoteStatusUseCases({
  getConnection,
  quoteRepository,
  registerQuoteWithConnection,
  fulfillment = {},
}) {
  const {
    findPortalQuote,
    findQuoteById,
    updatePortalQuoteResponseStatus,
    updateQuotePortalStatus,
    updateQuoteStatus,
  } = quoteRepository;
  const { cancelProductFulfillmentByFolio } = fulfillment;

  function buildPortalResponseAction({ status, deniedMessage, invalidStatusMessage }) {
    return async function respondToPortalQuote(id, user) {
      const connection = await getConnection();
      try {
        const quote = await findPortalQuote({
          quoteId: id,
          contactId: user.contactId,
          queryRunner: connection,
        });

        if (!quote) throw new Error(deniedMessage);
        if (quote.status !== "ENVIADA") throw new Error(invalidStatusMessage);

        const affected = await updatePortalQuoteResponseStatus(
          { quoteId: id, status, expectedStatuses: ["ENVIADA"] },
          connection,
        );

        if (affected === 0) throw new Error("La cotización ya fue respondida");

        if (status === "RECHAZADA" && quote.folio && typeof cancelProductFulfillmentByFolio === "function") {
          await cancelProductFulfillmentByFolio(connection, {
            folio: quote.folio,
            contact_id: user.contactId,
          });
        }

        return affected > 0;
      } finally {
        connection.release();
      }
    };
  }

  const acceptPortalQuoteAction = buildPortalResponseAction({
    status: "ACEPTADA",
    deniedMessage: "Cotización no encontrada o no tienes permisos para aceptarla",
    invalidStatusMessage: "Solo puedes aceptar cotizaciones enviadas",
  });

  const rejectPortalQuoteAction = buildPortalResponseAction({
    status: "RECHAZADA",
    deniedMessage: "Cotización no encontrada o no tienes permisos para rechazarla",
    invalidStatusMessage: "Solo puedes rechazar cotizaciones enviadas",
  });

  async function rejectQuoteAction(id) {
    const connection = await getConnection();
    try {
      const quote = await findQuoteById(id, connection);

      if (!quote || quote.is_deleted_admin) {
        throw new Error("Cotización no encontrada");
      }

      if (!isRequestStatus(quote.status)) {
        throw new Error("Solo se pueden rechazar solicitudes de cotización");
      }

      const affected = await updateQuoteStatus({ quoteId: id, status: "RECHAZADA" }, connection);

      return affected > 0;
    } finally {
      connection.release();
    }
  }

  async function toggleQuotePortalAction(id, access, contact_id) {
    const connection = await getConnection();
    try {
      await connection.beginTransaction();
      const quote = await findQuoteById(id, connection);
      if (!quote) throw new Error("Cotización no encontrada");

      if (access && !quote.is_registered) {
        await registerQuoteWithConnection(id, quote, connection);
      }

      const affected = await updateQuotePortalStatus(
        {
          quoteId: id,
          isSentToClientPortal: access ? 1 : 0,
          contactId: contact_id,
        },
        connection,
      );

      await connection.commit();
      return affected > 0;
    } catch (err) {
      await connection.rollback();
      throw err;
    } finally {
      connection.release();
    }
  }

  async function updateQuoteStatusAction(id, status) {
    const connection = await getConnection();
    let txStarted = false;

    try {
      await connection.beginTransaction();
      txStarted = true;

      const currentQuote = await findQuoteById(id, connection);
      assertGenericQuoteStatusUpdateAllowed(currentQuote);

      const affected = await updateQuoteStatus({ quoteId: id, status }, connection);
      if (!affected) {
        throw new Error("Cotización no encontrada");
      }

      await connection.commit();
      return await findQuoteById(id, connection);
    } catch (error) {
      if (txStarted) {
        await connection.rollback();
      }
      throw error;
    } finally {
      connection.release();
    }
  }

  return {
    acceptPortalQuoteAction,
    rejectPortalQuoteAction,
    rejectQuoteAction,
    toggleQuotePortalAction,
    updateQuoteStatusAction,
  };
}
