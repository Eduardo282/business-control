import { pool } from "../../config/db.js";
import * as contactRepository from "../../repositories/contact.repository.js";
import { findProductByIdLean, normalizeCatalogProductType } from "../../repositories/product.repository.js";
import { sessions } from "../../security/sessions.js";
import { publishSessionRevocation } from "../../security/sessionStore.js";
import { credentialDigest } from "../../services/email/outboxCrypto.js";
import {
  insertProductFulfillmentRecord,
  resolveProductFulfillmentTarget,
} from "../../services/productFulfillmentRegistry.service.js";
import { sendEmail } from "../../utils/email.js";
import { comparePassword, hashPassword } from "../../utils/password.js";
import { buildPortalUrl } from "../../utils/portalUrl.js";

import { buildContactLoginUseCase } from "./application/contactLogin.usecase.js";
import { buildContactProductUseCases } from "./application/contactProducts.usecase.js";
import { buildContactProfileUseCases } from "./application/contactProfile.usecase.js";

/**
 * Composition root for the contacts module.
 *
 * Use cases live in ./application and receive infrastructure explicitly.
 * Connections are resolved per call so pool replacements keep working.
 */
const getConnection = () => pool.getConnection();

export const {
  bulkCreateContactsAction,
  createContactAction,
  deleteContactAction,
  getContactAction,
  listContactsByClientAction,
  updateContactAction,
} = buildContactProfileUseCases({
  getConnection,
  contactRepository,
  passwords: { comparePassword, hashPassword },
  portalAccess: { buildPortalUrl, credentialDigest },
  sendEmail,
  publishSessionRevocation,
});

export const {
  createContactProductAction,
  deleteContactProductAction,
  deletePortalContactProductAction,
  listContactProductsAction,
} = buildContactProductUseCases({
  getConnection,
  contactRepository,
  catalog: { findProductByIdLean, normalizeCatalogProductType },
  fulfillment: { insertProductFulfillmentRecord, resolveProductFulfillmentTarget },
});

export const loginContactAction = buildContactLoginUseCase({
  contactRepository,
  comparePassword,
  defaultSessionService: sessions,
});

export {
  changePortalPasswordAction,
  requestPortalPasswordResetAction,
  resetPortalPasswordAction,
} from "../users/portalPasswordActions.js";
