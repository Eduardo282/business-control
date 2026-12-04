import {
  buildClientCreateRecord,
  buildClientUpdateRecord,
  unwrapClientUpdate,
  unwrapId,
  unwrapSearchQuery,
} from "../domain/clientRules.js";

export function buildClientDirectoryUseCases({ clientRepository }) {
  const {
    bulkCreateClients,
    createClient,
    findClientById,
    listClients,
    searchClients,
    updateClient,
  } = clientRepository;

  return {
    async listClientsAction(pagination = {}) {
      return listClients(pagination);
    },

    async getClientAction(idOrObj) {
      return findClientById(unwrapId(idOrObj));
    },

    async searchClientsAction(params) {
      return searchClients(unwrapSearchQuery(params));
    },

    async createClientAction({ created_by_user_id, ...fields }) {
      const record = buildClientCreateRecord(fields);
      const insertId = await createClient({ created_by_user_id, ...record });

      return { id: insertId, ...record };
    },

    async updateClientAction(idOrObj, inputObj) {
      const { id, input } = unwrapClientUpdate(idOrObj, inputObj);

      await updateClient(id, buildClientUpdateRecord(input));
      return findClientById(id);
    },

    async bulkCreateClientsAction({ inputs, created_by_user_id }) {
      return bulkCreateClients(inputs, created_by_user_id);
    },
  };
}
