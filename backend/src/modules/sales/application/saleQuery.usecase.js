export function buildSaleQueryUseCases({ saleRepository }) {
  async function listSalesAction(pagination = {}) {
    return saleRepository.listSales(pagination);
  }

  async function listPortalSalesAction(contactId, pagination = {}) {
    return saleRepository.listPortalSalesByContact(contactId, pagination);
  }

  async function listSalesByUserAction(userId, pagination = {}) {
    return saleRepository.listSalesByUserId(userId, pagination);
  }

  async function getSaleAction(idOrObj) {
    const id = typeof idOrObj === "object" && idOrObj !== null ? idOrObj.id : idOrObj;
    return saleRepository.findSaleById(id);
  }

  async function getSaleItemsAction(saleId) {
    return saleRepository.findSaleItemsBySaleId(saleId);
  }

  return {
    listSalesAction,
    listPortalSalesAction,
    listSalesByUserAction,
    getSaleAction,
    getSaleItemsAction,
  };
}
