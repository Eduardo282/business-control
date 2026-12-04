import { pool } from "../../config/db.js";
import * as clientRepository from "../../repositories/client.repository.js";
import { publishSessionRevocation, revokeSessions } from "../../security/sessionStore.js";

import { buildClientDirectoryUseCases } from "./application/clientDirectory.usecase.js";
import { buildDeleteClientUseCase } from "./application/deleteClient.usecase.js";

/**
 * Composition root for the clients module.
 *
 * Use cases live in ./application and receive infrastructure explicitly.
 * Connections are resolved per call so pool replacements keep working.
 */
export const {
  bulkCreateClientsAction,
  createClientAction,
  getClientAction,
  listClientsAction,
  searchClientsAction,
  updateClientAction,
} = buildClientDirectoryUseCases({ clientRepository });

export const deleteClientAction = buildDeleteClientUseCase({
  getConnection: () => pool.getConnection(),
  revokeSessions,
  publishSessionRevocation,
});
