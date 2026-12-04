export function buildProductCategoryUseCases({ productRepository }) {
  async function listCategoriesAction() {
    return productRepository.listProductCategories();
  }

  async function createCategoryAction(name) {
    const safeName = String(name || "").trim();
    if (!safeName) throw new Error("El nombre de la categoría no puede estar vacío.");

    return productRepository.insertProductCategory(safeName);
  }

  async function assignCategoryTypeAction(name, productType) {
    const safeName = String(name || "").trim();
    if (!safeName) throw new Error("El nombre de la categoría no puede estar vacío.");

    return productRepository.upsertProductCategoryType(
      safeName,
      productRepository.normalizeCatalogProductType(productType),
    );
  }

  async function deleteCategoryAction(id) {
    const affected = await productRepository.deleteProductCategory(id);
    return affected > 0;
  }

  return {
    listCategoriesAction,
    createCategoryAction,
    assignCategoryTypeAction,
    deleteCategoryAction,
  };
}
