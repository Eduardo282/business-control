export function buildDeleteSaleUseCases({ getConnection, saleRepository }) {
  async function deleteSaleAction(id) {
    const targetId = typeof id === "object" ? id?.id : id;
    const connection = await getConnection();

    try {
      await connection.beginTransaction();
      const rowsAffected = await saleRepository.deleteSale({
        saleId: targetId,
        queryRunner: connection,
      });
      await connection.commit();
      return rowsAffected > 0;
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }

  async function deletePortalSaleAction({ id, contactId }) {
    const rowsAffected = await saleRepository.softDeletePortalSale({ saleId: id, contactId });
    return rowsAffected > 0;
  }

  return {
    deleteSaleAction,
    deletePortalSaleAction,
  };
}
