import { randomUUID } from "node:crypto";
import { emailOutboxRepository } from "../../repositories/emailOutbox.repository.js";
import { encryptPayload, fingerprint, outboxKey } from "./outboxCrypto.js";
import { EmailDeliveryError } from "../../errors/emailErrors.js";

export function deliveryResult(job) {
  const messages = {
    queued: "Correo en cola; pendiente de aceptacion SMTP.",
    preparing: "Correo en preparacion; pendiente de aceptacion SMTP.",
    sending: "Correo en proceso; no lo reenvies sin verificar.",
    accepted: job.reconciled_at ? "Correo aceptado por SMTP."
      : "Correo aceptado por SMTP; registro pendiente. No lo reenvies.",
    failed: "No se envio el correo. Revisa la configuracion o el destinatario.",
    uncertain: "Envio no confirmado. Requiere verificacion manual; no se reintentara automaticamente.",
  };
  return { success: job.state === "accepted", job_id: job.id,
    delivery_status: job.state, message: messages[job.state],
    email_sent_at: job.state === "accepted" && job.reconciled_at ? job.accepted_at : null };
}

export async function enqueueEmail(to, subject, text, html, attachments = [], options = {}) {
  const key = outboxKey();
  const id = randomUUID();
  const normalizedAttachments = attachments.map(({ filename, content }) => {
    if (!Buffer.isBuffer(content) && !(content instanceof Uint8Array)) throw new EmailDeliveryError("EMAIL_PAYLOAD_INVALID");
    return { filename, content: Buffer.from(content).toString("base64"), encoding: "base64" };
  });
  const payload = { to, subject, text, html, attachments: normalizedAttachments,
    guard: options.guard || null, preparation: options.preparation || null };
  const serialized = JSON.stringify(payload);
  if (Buffer.byteLength(serialized) > 8 * 1024 * 1024) throw new EmailDeliveryError("EMAIL_PAYLOAD_INVALID");
  // Semantic quote identity excludes PDF metadata that changes on each render.
  if (options.requestId != null && !/^[A-Za-z0-9_-]{16,128}$/.test(options.requestId)) {
    throw new EmailDeliveryError("EMAIL_PAYLOAD_INVALID");
  }
  const identity = options.requestId ? { requestId: options.requestId }
    : { content: options.identity ?? payload, window: Math.floor(Date.now() / 300000) };
  const job = { id, message_id: `<${id}@business-control.outbox>`, kind: options.kind || "notification",
    entity_id: options.entityId || null,
    dedup_key: fingerprint([options.kind || "notification", options.entityId || null, to, identity], key),
    content_key: fingerprint([options.kind || "notification", options.entityId || null, to, options.identity ?? payload], key),
    payload: encryptPayload(payload, id, key) };
  try {
    return deliveryResult(await (options.repository || emailOutboxRepository).insert(job, options.queryRunner));
  } catch {
    throw new EmailDeliveryError("EMAIL_OUTBOX_UNAVAILABLE");
  }
}
