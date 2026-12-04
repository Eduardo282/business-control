import { requireRoles } from "../../../middlewares/role.middleware.js";
import { emailOutboxRepository } from "../../../repositories/emailOutbox.repository.js";
import { deliveryResult } from "../../../services/email/outbox.js";

export async function emailDelivery(_parent, { job_id }, ctx) {
  requireRoles(ctx.user, ["ADMIN", "VENTAS"]);
  const job = await emailOutboxRepository.get(job_id);
  // No payload, recipient, SMTP response, token or password crosses this boundary.
  return job ? deliveryResult(job) : null;
}

export async function portalAccessEmailDelivery(_parent, { contact_id }, ctx) {
  requireRoles(ctx.user, ["ADMIN", "VENTAS"]);
  const job = await emailOutboxRepository.latestForEntity("portal-access", contact_id);
  return job ? deliveryResult(job) : null;
}
