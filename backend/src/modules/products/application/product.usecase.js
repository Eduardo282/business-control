import { buildProductFolio, buildProductUpdateSummary } from "../domain/product.domain.js";

export function buildProductUseCases({ getConnection, productRepository }) {
  async function createProductAction({
    name,
    category,
    price,
    description,
    users_count,
    client_id,
    product_type,
  }) {
    const safeType = productRepository.normalizeCatalogProductType(product_type);
    const conn = await getConnection();
    try {
      await conn.beginTransaction();

      const safeUsersCount = safeType === "SERVICE" ? 1 : users_count || 0;

      const productId = await productRepository.insertProduct(
        {
          name,
          category,
          current_price: price,
          description: description || null,
          users_count: safeUsersCount,
          client_id: client_id || null,
          product_type: safeType,
        },
        conn,
      );

      await productRepository.upsertProductCategoryType(category, safeType, conn);

      const folio = buildProductFolio(productId, safeType);
      await productRepository.updateProduct(productId, { folio }, conn);
      await productRepository.insertPriceHistory({ product_id: productId, price }, conn);
      const updateHistoryId = await productRepository.insertProductUpdateHistory(
        {
          product_id: productId,
          update_version: 1,
          change_type: "CREATED",
          summary: "Registro inicial del producto",
        },
        conn,
      );

      await conn.commit();
      const now = new Date();
      return {
        id: productId,
        folio,
        name,
        category,
        current_price: price,
        users_count: safeUsersCount,
        description,
        client_id,
        product_type: safeType,
        update_version: 1,
        created_at: now,
        updated_at: now,
        price_history: [],
        update_history: [
          {
            id: updateHistoryId,
            product_id: productId,
            update_version: 1,
            change_type: "CREATED",
            summary: "Registro inicial del producto",
            changed_at: now,
          },
        ],
      };
    } catch (e) {
      await conn.rollback();
      throw e;
    } finally {
      conn.release();
    }
  }

  async function updateProductAction(id, { name, category, description, users_count }) {
    const conn = await getConnection();
    try {
      await conn.beginTransaction();

      const current = await productRepository.findProductByIdLean(id, conn);
      if (!current) throw new Error("Producto no encontrado");

      const fields = {};

      if (name !== undefined && String(current.name ?? "") !== String(name ?? "")) {
        fields.name = name;
      }
      if (category !== undefined && String(current.category ?? "") !== String(category ?? "")) {
        fields.category = category;
      }
      if (
        users_count !== undefined &&
        Number(current.users_count || 0) !== Number(users_count || 0)
      ) {
        fields.users_count = users_count;
      }
      if (
        description !== undefined &&
        String(current.description ?? "") !== String(description ?? "")
      ) {
        fields.description = description;
      }

      if (Object.keys(fields).length > 0) {
        await productRepository.updateProduct(id, fields, conn, { bumpRevision: true });
        const updated = await productRepository.findProductByIdLean(id, conn);
        await productRepository.insertProductUpdateHistory(
          {
            product_id: id,
            update_version: updated.update_version,
            change_type: "DETAILS",
            summary: buildProductUpdateSummary(fields),
          },
          conn,
        );
      }

      await conn.commit();
    } catch (error) {
      await conn.rollback();
      throw error;
    } finally {
      conn.release();
    }

    return await productRepository.findProductById(id);
  }

  async function updateProductPriceAction(id, price) {
    const conn = await getConnection();
    try {
      await conn.beginTransaction();

      const current = await productRepository.findProductByIdLean(id, conn);
      if (!current) throw new Error("Producto no encontrado");

      await productRepository.updateProduct(id, { current_price: price }, conn, { bumpRevision: true });
      await productRepository.insertPriceHistory({ product_id: id, price }, conn);
      const updated = await productRepository.findProductByIdLean(id, conn);

      await productRepository.insertProductUpdateHistory(
        {
          product_id: id,
          update_version: updated.update_version,
          change_type: "PRICE",
          summary: `Actualización de precio a $${Number(price).toLocaleString("es-MX", { minimumFractionDigits: 2 })}`,
        },
        conn,
      );

      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }

    return await productRepository.findProductById(id);
  }

  async function deleteProductAction(idOrObj) {
    const id = typeof idOrObj === "object" && idOrObj !== null ? idOrObj.id : idOrObj;
    if (!id) return false;
    const rowsAffected = await productRepository.deleteProduct(id);
    return rowsAffected > 0;
  }

  async function clearProductPriceHistoryAction(idOrObj) {
    const id = typeof idOrObj === "object" && idOrObj !== null ? (idOrObj.id ?? idOrObj.product_id) : idOrObj;
    return productRepository.clearPriceHistory(id);
  }

  return {
    createProductAction,
    updateProductAction,
    updateProductPriceAction,
    deleteProductAction,
    clearProductPriceHistoryAction,
  };
}
