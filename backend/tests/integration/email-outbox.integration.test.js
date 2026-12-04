import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { pool } from "../../src/config/db.js";
import { env } from "../../src/config/env.js";
import { prepareIsolatedTestDatabase, assertSafeTestDatabaseName } from "../helpers/testDatabase.js";
import { enqueueEmail } from "../../src/services/email/outbox.js";
import { decryptPayload } from "../../src/services/email/outboxCrypto.js";
import { createOutboxRepository } from "../../src/repositories/emailOutbox.repository.js";
import { createEmailWorker } from "../../src/services/email/worker.js";
import { updateContactAction } from "../../src/modules/contacts/contactActions.js";
import { findContactById } from "../../src/repositories/contact.repository.js";

const repository = createOutboxRepository();
let actors;
test.before(async () => {
  assert.equal(process.env.NODE_ENV, "test");
  assert.equal(process.env.RUN_INTEGRATION_TESTS, "true");
  assertSafeTestDatabaseName(process.env.MYSQL_TEST_DATABASE);
  actors = await prepareIsolatedTestDatabase();
  // Per-process disposable key, never read from .env or logged.
  env.EMAIL_OUTBOX_KEY = randomBytes(32).toString("hex");
  env.PORTAL_URL = "https://portal.example.test";
});
test.after(async () => { env.EMAIL_OUTBOX_KEY = ""; await pool.end(); });
test.beforeEach(async () => { await pool.query("DELETE FROM email_outbox"); });
const enqueue = (options = {}) => enqueueEmail("contact@example.test", "subject", "text", "<p>body</p>", [], options);
const worker = (overrides = {}) => createEmailWorker({ configured: () => true, guard: async () => {},
  deliver: async () => {}, log: { error() {} }, ...overrides });

test("concurrent identical enqueue and competing claims produce one durable job and one owner", async () => {
  const results = await Promise.all(Array.from({ length: 12 }, () => enqueue()));
  assert.equal(new Set(results.map((row) => row.job_id)).size, 1);
  const claims = await Promise.all(Array.from({ length: 8 }, () => repository.claim()));
  assert.equal(claims.filter(Boolean).length, 1);
  const job = await repository.get(results[0].job_id);
  assert.equal(job.attempts, 1);
  assert.equal(decryptPayload(job.payload, job.id).text, "text");
});

test("same request intent deduplicates; an explicit later intent can send identical content", async () => {
  const requestId = randomUUID();
  const first = await enqueue({ requestId });
  assert.equal((await enqueue({ requestId })).job_id, first.job_id);
  assert.equal((await enqueue({ requestId: randomUUID() })).job_id, first.job_id);
  await worker().tick();
  assert.notEqual((await enqueue({ requestId: randomUUID() })).job_id, first.job_id);
});

test("different concurrent intents cannot submit identical active content twice", async () => {
  const results = await Promise.all(Array.from({ length: 10 }, () => enqueue({ requestId: randomUUID() })));
  assert.equal(new Set(results.map((row) => row.job_id)).size, 1);
});

test("coalesced intents remain associated with the original receipt after reconciliation", async () => {
  const requestA = randomUUID();
  const requestB = randomUUID();
  const original = await enqueue({ requestId: requestA });
  assert.equal((await enqueue({ requestId: requestB })).job_id, original.job_id);
  await worker().tick();
  assert.equal((await enqueue({ requestId: requestB })).job_id, original.job_id);
  assert.notEqual((await enqueue({ requestId: randomUUID() })).job_id, original.job_id);
});

test("unfenced legacy jobs block new enqueue and worker startup until verified", async () => {
  const id = randomUUID();
  await pool.query(`INSERT INTO email_outbox (id, dedup_key, message_id, payload, kind, state)
    VALUES (?, ?, ?, 'legacy-encrypted-payload', 'notification', 'uncertain')`, [id, "f".repeat(64), `${id}@test`]);
  await assert.rejects(repository.assertReady(), /Legacy email jobs/);
  await assert.rejects(enqueue(), { code: "EMAIL_OUTBOX_UNAVAILABLE" });
  await repository.verifyDelivery(id, "not-sent");
  await repository.assertReady();
});

test("manual verification reconciles acceptance without resending and rejects active jobs", async () => {
  const result = await enqueue();
  await assert.rejects(repository.verifyDelivery(result.job_id, "not-sent"), /Only uncertain/);
  const job = await repository.claim();
  await repository.sending(job);
  await repository.finish(job, "uncertain", "EMAIL_UNCONFIRMED");
  await assert.rejects(repository.verifyDelivery(job.id, "accepted"), /timestamp/);
  const acceptedAt = new Date(Date.now() - 1000);
  await repository.verifyDelivery(job.id, "accepted", acceptedAt);
  let sends = 0;
  await worker({ deliver: async () => { sends++; } }).tick();
  const verified = await repository.get(job.id);
  assert.equal(verified.state, "accepted");
  assert.equal(verified.accepted_at.getTime(), acceptedAt.getTime());
  assert.ok(verified.reconciled_at);
  assert.equal(sends, 0);
  await assert.rejects(repository.verifyDelivery(job.id, "not-sent"), /Only uncertain/);
});

test("expired legacy sending jobs can be verified before starting the new worker", async () => {
  const id = randomUUID();
  await pool.query(`INSERT INTO email_outbox (id, dedup_key, message_id, payload, kind, state, lease_until)
    VALUES (?, ?, ?, 'legacy-encrypted-payload', 'notification', 'sending', DATE_ADD(NOW(3), INTERVAL 5 MINUTE))`,
  [id, "e".repeat(64), `${id}@test`]);
  await assert.rejects(repository.verifyDelivery(id, "not-sent"), /Only uncertain/);
  await pool.query("UPDATE email_outbox SET lease_until = DATE_SUB(NOW(3), INTERVAL 1 SECOND) WHERE id = ?", [id]);
  await repository.verifyDelivery(id, "accepted", new Date(Date.now() - 1000));
  await repository.reconcile(id);
  await repository.assertReady();
  assert.equal((await repository.get(id)).state, "accepted");
});

test("manual not-sent verification releases quarantine but never requeues the old intent", async () => {
  const requestId = randomUUID();
  const result = await enqueue({ requestId });
  const job = await repository.claim();
  await repository.sending(job);
  await repository.finish(job, "uncertain", "EMAIL_UNCONFIRMED");
  await repository.verifyDelivery(job.id, "not-sent");
  assert.equal((await enqueue({ requestId })).delivery_status, "failed");
  assert.notEqual((await enqueue({ requestId: randomUUID() })).job_id, result.job_id);
});

test("a live owner can persist late acceptance after another worker expires its sending lease", async () => {
  const result = await enqueue();
  const job = await repository.claim();
  await repository.sending(job);
  await pool.query("UPDATE email_outbox SET lease_until = DATE_SUB(NOW(3), INTERVAL 1 SECOND) WHERE id = ?", [job.id]);
  await repository.recover();
  assert.equal((await repository.get(job.id)).state, "uncertain");
  await repository.finish(job, "accepted");
  await repository.reconcile(job.id);
  assert.equal((await repository.get(result.job_id)).state, "accepted");
});

test("lost acknowledgement of an accepted receipt retries persistence, never SMTP", async () => {
  const result = await enqueue();
  let writes = 0;
  let sends = 0;
  await worker({ repository: { ...repository, finish: async (...args) => {
    await repository.finish(...args);
    if (++writes === 1) throw new Error("acknowledgement lost");
  } }, deliver: async () => { sends++; } }).tick();
  assert.equal((await repository.get(result.job_id)).state, "accepted");
  assert.equal(sends, 1);
  assert.equal(writes, 2);
});

test("definitely-unsent temporary failure backs off and retries at most three times", async () => {
  const result = await enqueue();
  let sends = 0;
  const retrying = worker({ deliver: async () => { sends++; throw Object.assign(new Error("temporary"), { code: "EMAIL_RETRYABLE" }); } });
  for (let i = 0; i < 3; i++) {
    await pool.query("UPDATE email_outbox SET available_at = NOW(3) WHERE id = ?", [result.job_id]);
    await retrying.tick();
  }
  assert.equal((await repository.get(result.job_id)).state, "failed");
  await retrying.tick();
  assert.equal(sends, 3);
});

test("twenty orphaned receipts do not starve a later valid reconciliation", async () => {
  for (let i = 0; i < 20; i++) {
    await enqueue({ kind: "quote", entityId: 900000 + i, requestId: randomUUID() });
    const job = await repository.claim();
    await repository.sending(job);
    await repository.finish(job, "accepted");
  }
  const valid = await enqueue({ requestId: randomUUID() });
  const job = await repository.claim();
  await repository.sending(job);
  await repository.finish(job, "accepted");
  await worker().tick();
  await worker().tick();
  assert.ok((await repository.get(valid.job_id)).reconciled_at);
});

test("deleted quote and sale jobs are stopped before the SMTP boundary", async () => {
  let sends = 0;
  for (const documentKind of ["quote", "sale"]) {
    const result = await enqueue({ kind: documentKind, entityId: 999999,
      guard: { documentKind, entityId: 999999 } });
    await createEmailWorker({ configured: () => true, deliver: async () => { sends++; }, log: { error() {} } }).tick();
    assert.equal((await repository.get(result.job_id)).error_code, "EMAIL_SUPERSEDED");
  }
  assert.equal(sends, 0);
});

test("restart recovers preparing with backoff but never resends interrupted sending", async () => {
  const first = await enqueue({ requestId: randomUUID() });
  const claimed = await repository.claim();
  await pool.query("UPDATE email_outbox SET lease_until = DATE_SUB(NOW(3), INTERVAL 1 SECOND) WHERE id = ?", [first.job_id]);
  await repository.recover();
  assert.equal((await repository.get(first.job_id)).state, "queued");
  assert.equal(await repository.sending(claimed), false);
  await pool.query("UPDATE email_outbox SET available_at = NOW(3) WHERE id = ?", [first.job_id]);
  const next = await repository.claim();
  assert.equal(await repository.sending(next), true);
  await pool.query("UPDATE email_outbox SET lease_until = DATE_SUB(NOW(3), INTERVAL 1 SECOND) WHERE id = ?", [first.job_id]);
  let sends = 0;
  await worker({ deliver: async () => { sends++; } }).tick();
  assert.equal(sends, 0);
  assert.equal((await repository.get(first.job_id)).state, "uncertain");
});

test("SMTP acceptance with failed receipt persistence is never retried", async () => {
  const result = await enqueue();
  let sends = 0;
  await worker({ repository: { ...repository, finish: async () => { throw new Error("receipt unavailable"); } },
    deliver: async () => { sends++; } }).tick();
  assert.equal((await repository.get(result.job_id)).state, "sending");
  await pool.query("UPDATE email_outbox SET lease_until = DATE_SUB(NOW(3), INTERVAL 1 SECOND) WHERE id = ?", [result.job_id]);
  await worker({ deliver: async () => { sends++; } }).tick();
  assert.equal((await repository.get(result.job_id)).state, "uncertain");
  assert.equal(sends, 1);
});

test("accepted receipt reconciles the business timestamp after restart without SMTP", async () => {
  const [insert] = await pool.query("INSERT INTO quotes (client_id, user_id, folio, status, total) VALUES (?, ?, ?, 'ACEPTADA', 10)",
    [actors.clientId, actors.adminUserId, `OUT-${Date.now()}`]);
  const result = await enqueue({ kind: "quote", entityId: insert.insertId });
  let sends = 0;
  await worker({ repository: { ...repository, reconcile: async () => { throw new Error("business write unavailable"); } },
    deliver: async () => { sends++; } }).tick();
  const accepted = await repository.get(result.job_id);
  assert.equal(accepted.state, "accepted");
  assert.equal(accepted.reconciled_at, null);
  await worker({ deliver: async () => { sends++; } }).tick();
  const [[quote]] = await pool.query(`SELECT email_sent_at, status,
    email_sent_at = CAST(? AS DATETIME) AS receipt_matches FROM quotes WHERE id = ?`, [accepted.accepted_at, insert.insertId]);
  assert.equal(quote.status, "ACEPTADA");
  // MySQL applies its configured fractional-second conversion to the legacy column.
  assert.equal(quote.receipt_matches, 1);
  assert.ok((await repository.get(result.job_id)).reconciled_at);
  assert.equal(sends, 1);
});

test("portal credentials and encrypted job commit together; key failure rolls back access", async () => {
  const before = await findContactById(actors.contactId);
  const key = env.EMAIL_OUTBOX_KEY;
  env.EMAIL_OUTBOX_KEY = "";
  try {
    await assert.rejects(updateContactAction(actors.contactId, { has_portal_access: true, portal_password: "disposable-new-password" }),
      { code: "EMAIL_OUTBOX_NOT_CONFIGURED" });
  } finally { env.EMAIL_OUTBOX_KEY = key; }
  assert.equal((await findContactById(actors.contactId)).portal_password_hash, before.portal_password_hash);
  const result = await updateContactAction(actors.contactId, { has_portal_access: true, portal_password: "disposable-new-password" });
  assert.equal(result.email_delivery.delivery_status, "queued");
  const job = await repository.get(result.email_delivery.job_id);
  assert.ok(!job.payload.includes("disposable-new-password"));
  assert.ok(decryptPayload(job.payload, job.id).text.includes("disposable-new-password"));
  const repeated = await updateContactAction(actors.contactId, { has_portal_access: true, portal_password: "disposable-new-password" });
  assert.equal(repeated.email_delivery.job_id, job.id);
});

test("superseded portal credentials never reach SMTP", async () => {
  const first = await updateContactAction(actors.contactId, { has_portal_access: true, portal_password: "first-disposable-password" });
  await updateContactAction(actors.contactId, { has_portal_access: false });
  let sends = 0;
  const guardedWorker = createEmailWorker({ configured: () => true, deliver: async () => { sends++; }, log: { error() {} } });
  await guardedWorker.tick();
  assert.equal((await repository.get(first.email_delivery.job_id)).error_code, "EMAIL_SUPERSEDED");
  assert.equal(sends, 0);
});

test("password A then B then A creates a current credential-version job", async () => {
  const setPassword = (password) => updateContactAction(actors.contactId, { has_portal_access: true, portal_password: password });
  const first = await setPassword("password-A");
  await setPassword("password-B");
  const latest = await setPassword("password-A");
  assert.notEqual(latest.email_delivery.job_id, first.email_delivery.job_id);
  const current = await findContactById(actors.contactId);
  const { credentialDigest } = await import("../../src/services/email/outboxCrypto.js");
  const job = await repository.get(latest.email_delivery.job_id);
  assert.equal(decryptPayload(job.payload, job.id).guard.credentialDigest, credentialDigest(current.portal_password_hash));
});
