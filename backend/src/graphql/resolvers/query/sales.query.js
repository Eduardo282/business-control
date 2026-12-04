import { forbidden, notFound } from "../../../errors/appErrors.js";
import { requireRoles } from "../../../middlewares/role.middleware.js";
import { getSaleAction } from "../../../modules/sales/saleActions.js";
import { listPortalSalesAction, listSalesAction, listSalesByUserAction } from "../../../modules/sales/saleActions.js";
import { canContactAccessSale } from "../../policies/saleAccess.policy.js";
import { getSalesPage, getSalesFacets } from "../../../modules/sales/salesPage.js";

export const salesPage = (_parent, { input }, ctx) => getSalesPage(ctx.user, input, ctx.session?.id);
export const salesFacets = (_parent, _args, ctx) => getSalesFacets(ctx.user);

export const sales = async (_parent, { limit, offset }, ctx) => {
  requireRoles(ctx.user, ["ADMIN", "VENTAS", "CONTACT_PORTAL"]);
  if (ctx.user.role === "CONTACT_PORTAL") {
    return listPortalSalesAction(ctx.user.contactId, { limit, offset });
  }
  if (ctx.user.role === "VENTAS") {
    return listSalesByUserAction(ctx.user.userId || ctx.user.id, { limit, offset });
  }
  return listSalesAction({ limit, offset });
};

export const sale = async (_parent, { id }, ctx) => {
  requireRoles(ctx.user, ["ADMIN", "VENTAS", "CONTACT_PORTAL"]);
  const found = await getSaleAction(id);
  if (!found) throw notFound("Venta no encontrada");

  if (ctx.user.role === "CONTACT_PORTAL" && !canContactAccessSale(found, ctx.user.contactId)) {
    throw forbidden();
  }

  return found;
};
