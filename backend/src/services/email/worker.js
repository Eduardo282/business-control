import { env } from "../../config/env.js";
import { pool } from "../../config/db.js";
import { logger } from "../../utils/logger.js";
import { closeEmailTransport, deliverEmail } from "../../utils/email.js";
import { emailOutboxRepository } from "../../repositories/emailOutbox.repository.js";
import { credentialDigest, decryptPayload, outboxKey } from "./outboxCrypto.js";
import { prepareEmailPayload } from "./preparePayload.js";

export async function checkPayloadGuard(payload) {
  const guard = payload.guard;
  if (!guard) return;
  if (guard.expiresAt && Date.now() >= guard.expiresAt) throw Object.assign(new Error("Expired email"), { code: "EMAIL_EXPIRED" });
  if (guard.documentKind) {
    const table = { quote: "quotes", sale: "sales" }[guard.documentKind];
    if (!table) throw new Error("Invalid document guard");
    const [rows] = await pool.query(`SELECT id FROM ${table} WHERE id = ?`, [guard.entityId]);
    if (!rows.length) throw Object.assign(new Error("Deleted document"), { code: "EMAIL_SUPERSEDED" });
  }
  if (guard.deliveryContactId) {
    const [rows] = await pool.query("SELECT email, is_active FROM client_contacts WHERE id = ?", [guard.deliveryContactId]);
    if (!rows[0]?.is_active || rows[0].email !== payload.to) {
      throw Object.assign(new Error("Changed contact"), { code: "EMAIL_SUPERSEDED" });
    }
  }
  if (guard.contactId) {
    const [rows] = await pool.query("SELECT email, is_active, has_portal_access, portal_password_hash FROM client_contacts WHERE id = ?", [guard.contactId]);
    const contact = rows[0];
    if (!contact?.is_active || !contact.has_portal_access || contact.email !== payload.to
      || credentialDigest(contact.portal_password_hash) !== guard.credentialDigest) {
      throw Object.assign(new Error("Superseded credentials"), { code: "EMAIL_SUPERSEDED" });
    }
  }
}

export function createEmailWorker({ repository = emailOutboxRepository, decrypt = decryptPayload,
  deliver = deliverEmail, guard = checkPayloadGuard, prepare = prepareEmailPayload,
  configured = () => Boolean(env.SMTP_USER && env.SMTP_PASS), log = logger } = {}) {
  let active = null;
  let timer = null;
  let stopped = false;

  async function processJob(job) {
    let payload;
    try {
      if (!configured()) throw Object.assign(new Error("SMTP unavailable"), { code: "EMAIL_NOT_CONFIGURED" });
      payload = decrypt(job.payload, job.id);
      await guard(payload);
      payload = await prepare(payload);
      // Recheck after potentially slow PDF preparation, before the SMTP boundary.
      await guard(payload);
    } catch (error) {
      const permanent = ["EMAIL_EXPIRED", "EMAIL_SUPERSEDED", "EMAIL_RECIPIENT_INVALID"].includes(error.code);
      const code = permanent || error.code === "EMAIL_NOT_CONFIGURED" ? error.code : "EMAIL_PREPARATION_FAILED";
      await repository.preparationFailed(job, code, !permanent);
      return;
    }
    // No SMTP call until the fenced sending transition has durably succeeded.
    if (!await repository.sending(job)) return;
    let state = "accepted";
    let code = null;
    try {
      await deliver(payload.to, payload.subject, payload.text, payload.html, payload.attachments, { messageId: job.message_id });
    } catch (error) {
      const safeRetry = ["EMAIL_RETRYABLE", "EMAIL_BUSY", "EMAIL_NOT_CONFIGURED"].includes(error.code);
      state = safeRetry ? (job.attempts < 3 ? "queued" : "failed")
        : error.code === "EMAIL_REJECTED" ? "failed" : "uncertain";
      code = safeRetry ? error.code : state === "failed" ? "EMAIL_REJECTED" : "EMAIL_UNCONFIRMED";
    }
    const acceptedAt = new Date();
    let persisted = false;
    for (let attempt = 0; attempt < 3 && !persisted; attempt++) {
      try {
        await repository.finish(job, state, code, acceptedAt);
        persisted = true;
      } catch { /* Retry only the receipt, never the SMTP operation. */ }
    }
    if (!persisted) {
      // A lost COMMIT acknowledgement can mean the accepted receipt IS durable.
      // Never overwrite it and never retry SMTP. Recovery handles remaining sending rows.
      log.error("Email receipt persistence unavailable; job requires verification", { jobId: job.id });
      return;
    }
    if (state === "accepted") {
      try { await repository.reconcile(job.id); }
      catch { log.error("Email business reconciliation pending", { jobId: job.id }); }
    }
  }

  async function run() {
    await repository.recover();
    for (const job of await repository.pendingReconciliation()) {
      try { await repository.reconcile(job.id); }
      catch { log.error("Email business reconciliation pending", { jobId: job.id }); }
    }
    const job = await repository.claim();
    if (job) await processJob(job);
  }

  return {
    tick() {
      if (stopped) return Promise.resolve();
      if (!active) active = run().finally(() => { active = null; });
      return active;
    },
    start(intervalMs = 2000) {
      if (timer || stopped) return;
      timer = setInterval(() => { this.tick().catch(() => log.error("Email worker unavailable; check database and migration")); }, intervalMs);
      timer.unref?.();
    },
    async stop() {
      stopped = true;
      clearInterval(timer);
      timer = null;
      await active;
    },
  };
}

export async function startConfiguredEmailWorker() {
  if (!env.EMAIL_WORKER_ENABLED || env.NODE_ENV === "test") return null;
  outboxKey();
  if (!env.SMTP_USER || !env.SMTP_PASS) throw new Error("Email worker requires SMTP configuration");
  // Fail startup clearly rather than silently starting without the migration.
  await emailOutboxRepository.assertReady();
  const worker = createEmailWorker();
  worker.start();
  return worker;
}

export async function stopEmailWorker(worker, { timeoutMs = 10000, close = closeEmailTransport, log = logger } = {}) {
  let timer;
  try {
    const drained = await Promise.race([
      Promise.resolve().then(() => worker?.stop()).then(() => true),
      new Promise((resolve) => { timer = setTimeout(() => resolve(false), timeoutMs); }),
    ]);
    if (!drained) log.error("Email drain deadline reached; in-flight jobs require receipt recovery");
  } catch {
    log.error("Email drain failed; in-flight jobs require receipt recovery");
  } finally {
    clearTimeout(timer);
    try { close(); } catch { log.error("Email transport close failed"); }
  }
}
