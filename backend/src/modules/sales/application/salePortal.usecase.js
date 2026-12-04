export function buildSalePortalUseCases({ saleRepository }) {
  async function toggleSalePortalAction(id, access, contactId) {
    const isSentToClientPortal = access ? 1 : 0;
    
    const rowsAffected = await saleRepository.updateSalePortalStatus({
      saleId: id,
      isSentToClientPortal,
      contactId,
    });

    if (!rowsAffected) {
      throw new Error("No se pudo actualizar el acceso al portal de la venta.");
    }

    return await saleRepository.findSaleById(id);
  }

  return {
    toggleSalePortalAction,
  };
}
