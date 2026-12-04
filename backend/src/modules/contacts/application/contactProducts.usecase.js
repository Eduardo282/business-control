import { forbidden } from "../../../errors/appErrors.js";
import {
  isServiceAssignment,
  normalizeStoredStatus,
  toServiceAssignmentView,
} from "../domain/contactRules.js";

export function buildContactProductUseCases({
  getConnection,
  contactRepository,
  catalog,
  fulfillment,
}) {
  const {
    deleteContactProduct,
    deleteContactProductForContact,
    findContactById,
    findContactProductForContact,
    insertContactProduct,
    listContactProducts,
  } = contactRepository;
  const { findProductByIdLean, normalizeCatalogProductType } = catalog;
  const { insertProductFulfillmentRecord, resolveProductFulfillmentTarget } = fulfillment;

  /** Creates a contact product / service assignment. */
  async function createContactProductAction({
    contact_id,
    product_id,
    license_key,
    start_date,
    expiration_date,
    status,
  }) {
    const connection = await getConnection();
    let txStarted = false;

    try {
      await connection.beginTransaction();
      txStarted = true;

      const contact = await findContactById(contact_id, connection);
      if (!contact) throw new Error("Contact not found");
      const client_id = contact.client_id;
      const normalizedStatus = normalizeStoredStatus(status);

      const product = await findProductByIdLean(product_id, connection);
      if (!product) {
        throw new Error("Product not found");
      }

      normalizeCatalogProductType(product.product_type);
      const target = resolveProductFulfillmentTarget(product);

      const contactProductId = await insertContactProduct(
        {
          client_id,
          contact_id,
          product_id,
          license_key,
          start_date,
          expiration_date,
          status: normalizedStatus,
        },
        connection,
      );

      await insertProductFulfillmentRecord(connection, target, {
        contact_product_id: contactProductId,
        client_id,
        contact_id,
        product_id,
        folio: license_key,
        start_date,
        expiration_date,
        status: normalizedStatus,
      });

      await connection.commit();

      return {
        id: contactProductId,
        client_id,
        contact_id,
        product_id,
        license_key,
        start_date,
        expiration_date,
        status: normalizedStatus,
      };
    } catch (error) {
      if (txStarted) {
        await connection.rollback();
      }
      throw error;
    } finally {
      connection.release();
    }
  }

  /** Lists services assigned to a contact (non-service products are excluded). */
  async function listContactProductsAction(contact_id) {
    const rows = await listContactProducts(contact_id);
    return rows.filter(isServiceAssignment).map(toServiceAssignmentView);
  }

  async function deleteContactProductAction(id) {
    await deleteContactProduct(id);
    return true;
  }

  /** Deletes a portal service for the authenticated portal contact. */
  async function deletePortalContactProductAction(id, user) {
    const connection = await getConnection();

    try {
      const row = await findContactProductForContact(id, user.contactId, connection);

      if (!row) {
        throw new Error("Servicio no encontrado.");
      }

      if (!isServiceAssignment(row)) {
        throw forbidden("Solo puedes eliminar servicios.");
      }

      const affected = await deleteContactProductForContact(id, user.contactId, connection);

      return affected > 0;
    } finally {
      connection.release();
    }
  }

  return {
    createContactProductAction,
    deleteContactProductAction,
    deletePortalContactProductAction,
    listContactProductsAction,
  };
}
