import { pool } from "../../config/db.js";
import * as userRepository from "../../repositories/user.repository.js";
import * as saleRepository from "../../repositories/sale.repository.js";
import * as contactRepository from "../../repositories/contact.repository.js";
import { sendEmail } from "../../utils/email.js";

import { getConnection } from "./infrastructure/saleConnection.js";
import { buildSaleQueryUseCases } from "./application/saleQuery.usecase.js";
import { buildCreateSaleUseCases } from "./application/createSale.usecase.js";
import { buildDeleteSaleUseCases } from "./application/deleteSale.usecase.js";
import { buildSalePortalUseCases } from "./application/salePortal.usecase.js";
import { buildSaleEmailUseCase } from "./application/saleEmail.usecase.js";

const queryUseCases = buildSaleQueryUseCases({ saleRepository });
const createUseCases = buildCreateSaleUseCases({ getConnection, saleRepository, contactRepository, sendEmail });
const deleteUseCases = buildDeleteSaleUseCases({ getConnection, saleRepository });
const portalUseCases = buildSalePortalUseCases({ saleRepository });
const emailUseCases = buildSaleEmailUseCase({ saleRepository, userRepository, pool, sendEmail });

export const {
  listSalesAction,
  listPortalSalesAction,
  listSalesByUserAction,
  getSaleAction,
  getSaleItemsAction,
} = queryUseCases;

export const { createSaleFromQuoteAction } = createUseCases;

export const { deleteSaleAction, deletePortalSaleAction } = deleteUseCases;

export const { toggleSalePortalAction } = portalUseCases;

export const { sendSaleEmailAction } = emailUseCases;
