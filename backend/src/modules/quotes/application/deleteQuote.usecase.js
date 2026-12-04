export function buildDeleteQuoteUseCases({ getConnection, quoteRepository }) {
  const { deleteQuote, findPortalQuote, softDeletePortalQuote } = quoteRepository;

  async function deleteQuoteAction(id) {
    const targetId = typeof id === "object" ? id?.id : id;
    const connection = await getConnection();

    try {
      await connection.beginTransaction();
      const affected = await deleteQuote({
        quoteId: targetId,
        queryRunner: connection,
      });
      await connection.commit();
      return affected > 0;
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }

  async function deletePortalQuoteAction(id, user) {
    const connection = await getConnection();
    try {
      const quote = await findPortalQuote({
        quoteId: id,
        contactId: user.contactId,
        queryRunner: connection,
      });

      if (!quote) {
        throw new Error("Cotización no encontrada o no tienes permisos para eliminarla");
      }

      const affected = await softDeletePortalQuote({ quoteId: id, queryRunner: connection });
      return affected > 0;
    } finally {
      connection.release();
    }
  }

  return { deletePortalQuoteAction, deleteQuoteAction };
}
