export function buildProductQueryUseCases({ productRepository }) {
  async function listProductsAction({ client_id, limit, offset } = {}) {
    return productRepository.listProducts({ client_id, limit, offset });
  }

  async function searchProductsAction(paramsOrQuery = {}, maybeClientId) {
    let q;
    let client_id;

    if (typeof paramsOrQuery === "object" && paramsOrQuery !== null) {
      q = paramsOrQuery.q;
      client_id = paramsOrQuery.client_id;
    } else {
      q = paramsOrQuery;
      client_id = maybeClientId;
    }

    const normalizedQuery = typeof q === "string" ? q.trim() : (q == null ? "" : String(q).trim());
    return productRepository.searchProducts(normalizedQuery, client_id);
  }

  async function getProductAction(idOrObj) {
    const id = typeof idOrObj === "object" && idOrObj !== null ? idOrObj.id : idOrObj;
    return productRepository.findProductById(id);
  }

  return {
    listProductsAction,
    searchProductsAction,
    getProductAction,
  };
}
