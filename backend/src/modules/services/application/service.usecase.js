import { mapServiceRows, mapStandaloneProducts, normalizeStatus } from "../domain/service.domain.js";

export function buildServiceUseCases({ serviceRepository }) {
  async function listAllServicesAction() {
    try {
      const cpRows = await serviceRepository.getAssignedServices();
      const assignedResults = mapServiceRows(cpRows);

      const standaloneRows = await serviceRepository.getStandaloneServices();
      const standaloneResults = mapStandaloneProducts(standaloneRows);

      return [...assignedResults, ...standaloneResults];
    } catch (error) {
      if (error.code !== "ER_NO_SUCH_TABLE") {
        throw error;
      }

      const legacyRows = await serviceRepository.getLegacyAssignedServices();
      const assignedResults = mapServiceRows(legacyRows);

      try {
        const standaloneRows = await serviceRepository.getStandaloneServices();
        const standaloneResults = mapStandaloneProducts(standaloneRows);
        return [...assignedResults, ...standaloneResults];
      } catch {
        return assignedResults;
      }
    }
  }

  async function updateContactProductDatesAction(id, { start_date, expiration_date, status, license_key }) {
    if (String(id).startsWith("product-")) {
      throw new Error("Este servicio aún no tiene asignación. Asígnelo a un contacto primero para editar su vigencia.");
    }

    const normalizedStatus = status !== undefined && status !== null ? normalizeStatus(status) : undefined;

    const row = await serviceRepository.updateContactProductDatesTx(id, {
      start_date,
      expiration_date,
      status: normalizedStatus,
      license_key,
    });

    return {
      id: row.id,
      contact_id: row.contact_id,
      client_id: row.client_id,
      license_key: row.license_key,
      start_date: row.start_date ? new Date(row.start_date).toISOString() : null,
      expiration_date: row.expiration_date ? new Date(row.expiration_date).toISOString() : null,
      status: row.status,
      product: {
        id: row.product_id,
        name: row.product_name,
        category: row.product_category,
      },
    };
  }

  return {
    listAllServicesAction,
    updateContactProductDatesAction,
  };
}
