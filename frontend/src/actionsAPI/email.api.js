import { gql } from "../utils/graphqlClient";

const intents = new Map();

export async function getEmailDeliveryApi(job_id) {
  const data = await gql(`query EmailDelivery($job_id: ID!) {
    emailDelivery(job_id: $job_id) { success message job_id delivery_status email_sent_at }
  }`, { job_id });
  return data.emailDelivery;
}

export async function getPortalAccessEmailDeliveryApi(contact_id) {
  const data = await gql(`query PortalAccessEmailDelivery($contact_id: ID!) {
    portalAccessEmailDelivery(contact_id: $contact_id) { success message job_id delivery_status email_sent_at }
  }`, { contact_id });
  return data.portalAccessEmailDelivery;
}

// Keep the same intent through network failures and pending/uncertain receipts.
// Only a confirmed terminal result allows the next click to create a new send.
export async function withEmailIntent(key, send, requestId) {
  const intent = requestId ? { id: requestId } : intents.get(key) || { id: crypto.randomUUID() };
  if (!requestId) intents.set(key, intent);
  const result = intent.jobId ? await getEmailDeliveryApi(intent.jobId) : await send(intent.id);
  if (result?.job_id) intent.jobId = result.job_id;
  if (result?.delivery_status === "failed" || (result?.delivery_status === "accepted" && result.email_sent_at)) {
    intents.delete(key);
  }
  return result;
}

const PENDING_DELIVERY_STATES = new Set(["queued", "preparing", "sending"]);
const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Accepted-but-unreconciled is still transient: the worker records email_sent_at right after.
export function isEmailDeliveryPending(result) {
  const status = result?.delivery_status;
  return PENDING_DELIVERY_STATES.has(status) || (status === "accepted" && !result?.email_sent_at);
}

// Follows an outbox job until it settles so the UI can react without a page reload.
// Lookup failures keep the last known receipt; it never resubmits the email.
export async function waitForEmailDelivery(receipt, { intervalMs = 2000, maxAttempts = 30, sleep = defaultSleep } = {}) {
  let current = receipt;
  for (let attempt = 0; attempt < maxAttempts && current?.job_id && isEmailDeliveryPending(current); attempt += 1) {
    await sleep(intervalMs);
    try {
      current = (await getEmailDeliveryApi(current.job_id)) || current;
    } catch {
      break;
    }
  }
  return current;
}

export function emailNotice(result) {
  const status = result?.delivery_status;
  if (status === "failed") return { title: "Correo no enviado", type: "error" };
  if (status === "uncertain") return { title: "Envío no confirmado", type: "warning" };
  if (["queued", "preparing", "sending"].includes(status)) return { title: "Correo pendiente", type: "warning" };
  if (status === "accepted" || (!status && result?.success)) {
    return result.email_sent_at ? { title: "Correo aceptado", type: "success" }
      : { title: "Correo aceptado; registro pendiente", type: "warning" };
  }
  return { title: "Envío no confirmado", type: "warning" };
}
