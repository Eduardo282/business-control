import { calculateQuotePricing } from "../../../../shared/quotePricingRules.js";

import * as contactRepository from "../../repositories/contact.repository.js";
import * as quoteRepository from "../../repositories/quote.repository.js";
import { validateEmailDeliverability } from "../../services/emailValidator.service.js";
import {
  cancelProductFulfillmentByFolio,
  insertProductFulfillmentRecord,
  resolveProductFulfillmentTarget,
} from "../../services/productFulfillmentRegistry.service.js";
import { quotePricingService } from "../../services/quotePricing.service.js";
import { sendQuoteEmailMessage } from "../../services/quoteEmailSender.service.js";
import { renderHtmlToPdf } from "../../services/quotePdfGenerator.service.js";
import { buildQuoteEmailHtml, buildQuotePdfHtml } from "../../services/quotePdfTemplate.service.js";
import { fetchFullQuote } from "../../services/quoteRepository.service.js";
import { sendEmail as enqueueEmail } from "../../utils/email.js";
import { logger } from "../../utils/logger.js";
import { isService } from "../../utils/serviceStatus.js";

import { buildDeleteQuoteUseCases } from "./application/deleteQuote.usecase.js";
import { buildQuoteEmailUseCase } from "./application/quoteEmail.usecase.js";
import { buildQuotePdfUseCase } from "./application/quotePdf.usecase.js";
import { buildQuoteQueryUseCases } from "./application/quoteQueries.usecase.js";
import { buildQuoteRequestUseCases } from "./application/quoteRequests.usecase.js";
import { buildQuoteStatusUseCases } from "./application/quoteStatus.usecase.js";
import { buildRegisterQuoteUseCase } from "./application/registerQuote.usecase.js";
import { getConnection } from "./infrastructure/quoteConnection.js";
import { resolveQuoteFolio } from "./infrastructure/quoteFolio.js";

export {
  assertGenericQuoteStatusUpdateAllowed,
  VALID_ADMIN_QUOTE_STATUSES,
} from "./domain/quoteRules.js";

/**
 * Composition root for the quotes module.
 *
 * Use cases live in ./application and receive infrastructure explicitly.
 * This file wires real adapters and keeps the public action contract stable
 * for GraphQL resolvers and existing tests.
 */
const { registerQuoteAction, registerQuoteWithConnection } = buildRegisterQuoteUseCase({
  getConnection,
  quoteRepository,
  contactRepository,
  fulfillment: { insertProductFulfillmentRecord, resolveProductFulfillmentTarget },
  isService,
});

const statusUseCases = buildQuoteStatusUseCases({
  getConnection,
  quoteRepository,
  registerQuoteWithConnection,
  fulfillment: { cancelProductFulfillmentByFolio },
});

const requestUseCases = buildQuoteRequestUseCases({
  getConnection,
  quoteRepository,
  contactRepository,
  pricingService: quotePricingService,
  resolveQuoteFolio,
  enqueueEmail,
  fetchFullQuote,
  registerQuoteWithConnection,
});

const deleteUseCases = buildDeleteQuoteUseCases({ getConnection, quoteRepository });
const queryUseCases = buildQuoteQueryUseCases({ quoteRepository });

export const generateQuotePdfAction = buildQuotePdfUseCase({
  defaultDependencies: {
    fetchFullQuote,
    buildQuotePdfHtml,
    renderHtmlToPdf,
    logger,
  },
});

export const sendQuoteEmailAction = buildQuoteEmailUseCase({
  defaultDependencies: {
    fetchFullQuote,
    renderHtmlToPdf,
    buildQuotePdfHtml,
    buildQuoteEmailHtml,
    calculateQuotePricing,
    validateEmailDeliverability,
    sendQuoteEmailMessage,
    logger,
  },
});

export { registerQuoteAction };

export const {
  acceptPortalQuoteAction,
  rejectPortalQuoteAction,
  rejectQuoteAction,
  toggleQuotePortalAction,
  updateQuoteStatusAction,
} = statusUseCases;

export const {
  requestQuoteAction,
  resolveQuoteRequestAction,
  updatePortalQuoteRequestAction,
} = requestUseCases;

export const { deletePortalQuoteAction, deleteQuoteAction } = deleteUseCases;

export const {
  dismissAllQuoteNotificationsAction,
  dismissQuoteNotificationAction,
  getPendingQuoteRequestsCountAction,
  getQuoteAction,
  getQuoteItemsAction,
  getUnreadQuoteRequestsAction,
  listPortalQuotesAction,
  listQuotesAction,
  listQuotesByClientAction,
  listQuotesByUserAction,
  markQuoteNotificationReadAction,
} = queryUseCases;
