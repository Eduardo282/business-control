import test from "node:test";
import assert from "node:assert/strict";
import { env, validateEnv } from "../src/config/env.js";
import { encryptPayload, decryptPayload, outboxKey } from "../src/services/email/outboxCrypto.js";
import { enqueueEmail, deliveryResult } from "../src/services/email/outbox.js";
import { createEmailWorker, stopEmailWorker } from "../src/services/email/worker.js";

const key = Buffer.alloc(32, 42);
const payload = { to: "contact@example.test", subject: "Subject", text: "secret-password", attachments: [] };

test("production requires an independent valid outbox encryption key", () => {
  const original = { ...env };
  Object.assign(env, { NODE_ENV: "production", JWT_SECRET: "test-only-secure-secret", SESSION_CSRF_SECRET: "test-only-csrf-secret-at-least-32-characters", MASTER_PASSWORD: "test",
    ZERO_BOUNCE_API_KEY: "test", SMTP_USER: "test", SMTP_PASS: "test", EMAIL_OUTBOX_KEY: "" });
  try {
    assert.throws(validateEnv, /EMAIL_OUTBOX_KEY/);
    env.EMAIL_OUTBOX_KEY = key.toString("hex");
    assert.doesNotThrow(validateEnv);
  } finally { Object.assign(env, original); }
});

test("encrypted payload is authenticated against the job, ciphertext and key", () => {
  const encrypted = encryptPayload(payload, "job-a", key);
  assert.ok(!encrypted.includes(payload.text));
  assert.deepEqual(decryptPayload(encrypted, "job-a", key), payload);
  assert.throws(() => decryptPayload(encrypted, "job-b", key));
  assert.throws(() => decryptPayload(encrypted, "job-a", Buffer.alloc(32, 43)));
  const parts = encrypted.split(".");
  const ciphertext = Buffer.from(parts[3], "base64");
  ciphertext[0] ^= 1;
  parts[3] = ciphertext.toString("base64");
  assert.throws(() => decryptPayload(parts.join("."), "job-a", key));
  assert.throws(() => outboxKey(""), { code: "EMAIL_OUTBOX_NOT_CONFIGURED" });
});

test("legacy success is true only after SMTP acceptance; pending never invents a date", () => {
  for (const state of ["queued", "preparing", "sending", "failed", "uncertain"]) {
    assert.equal(deliveryResult({ id: "job", state }).success, false);
    assert.equal(deliveryResult({ id: "job", state }).email_sent_at, null);
  }
  const accepted = { id: "job", state: "accepted", accepted_at: new Date() };
  assert.equal(deliveryResult(accepted).success, true);
  assert.equal(deliveryResult(accepted).email_sent_at, null);
  assert.equal(deliveryResult({ ...accepted, reconciled_at: new Date() }).email_sent_at, accepted.accepted_at);
});

test("nullable request IDs are absent; malformed IDs cannot insert; queue failures are typed", async () => {
  const original = env.EMAIL_OUTBOX_KEY;
  env.EMAIL_OUTBOX_KEY = key.toString("hex");
  let inserts = 0;
  const repository = { insert: async (job) => { inserts++; return { ...job, state: "queued" }; } };
  try {
    for (const requestId of [undefined, null, "request-intent-123456"]) {
      const result = await enqueueEmail(payload.to, payload.subject, payload.text, "", [], { requestId, repository });
      assert.equal(result.delivery_status, "queued");
    }
    await assert.rejects(enqueueEmail(payload.to, "", "", "", [], { requestId: "bad", repository }), { code: "EMAIL_PAYLOAD_INVALID" });
    assert.equal(inserts, 3);
    await assert.rejects(enqueueEmail(payload.to, "", "", "", [], {
      repository: { insert: async () => { throw new Error("private database details"); } },
    }), { code: "EMAIL_OUTBOX_UNAVAILABLE" });
  } finally { env.EMAIL_OUTBOX_KEY = original; }
});

function fixture(overrides = {}) {
  const job = { id: "job", message_id: "stable-message", claim_token: "owner", attempts: 1 };
  const events = [];
  const repository = {
    recover: async () => {}, pendingReconciliation: async () => [], claim: async () => job,
    sending: async () => { events.push("sending"); return true; },
    preparationFailed: async (_job, code, retry) => events.push(["preparation", code, retry]),
    finish: async (_job, state, code) => events.push(["finish", state, code]),
    reconcile: async () => events.push("reconcile"), ...overrides.repository,
  };
  const worker = createEmailWorker({ decrypt: () => payload, configured: () => true,
    guard: async () => {}, prepare: async (value) => value,
    deliver: async (...args) => { events.push(["smtp", args.at(-1).messageId]); },
    log: { error() {} }, ...overrides, repository });
  return { worker, events, repository };
}

test("durable sending fence precedes SMTP and receipt precedes business reconciliation", async () => {
  const { worker, events } = fixture();
  await worker.tick();
  assert.deepEqual(events, ["sending", ["smtp", "stable-message"], ["finish", "accepted", null], "reconcile"]);
});

test("lost ownership, stale credentials and preparation failures never submit to SMTP", async () => {
  const lost = fixture({ repository: { sending: async () => false } });
  await lost.worker.tick();
  assert.deepEqual(lost.events, []);
  for (const [code, retry] of [["EMAIL_SUPERSEDED", false], ["EMAIL_EXPIRED", false], ["PDF_BUSY", true]]) {
    const failed = fixture({ prepare: async () => { throw Object.assign(new Error("preparation"), { code }); } });
    await failed.worker.tick();
    assert.deepEqual(failed.events, [["preparation", retry ? "EMAIL_PREPARATION_FAILED" : code, retry]]);
  }
});

test("only definitely-unsent errors return to the queue; ambiguous receipts stay uncertain", async () => {
  for (const [code, state] of [["EMAIL_RETRYABLE", "queued"], ["EMAIL_REJECTED", "failed"], ["EMAIL_UNCONFIRMED", "uncertain"]]) {
    const { worker, events } = fixture({ deliver: async () => { throw Object.assign(new Error("transport"), { code }); } });
    await worker.tick();
    assert.equal(events[1][1], state);
    assert.ok(!events.includes("reconcile"));
  }
});

test("receipt persistence retries never perform a second SMTP submission", async () => {
  let writes = 0;
  let sends = 0;
  const { worker, events } = fixture({
    deliver: async () => { sends++; },
    repository: { finish: async () => { if (++writes < 3) throw new Error("lost acknowledgement"); } },
  });
  await worker.tick();
  assert.equal(writes, 3);
  assert.equal(sends, 1);
  assert.ok(events.includes("reconcile"));
});

test("parallel ticks share active work and shutdown is bounded without requeueing", async () => {
  let release;
  const blocked = new Promise((resolve) => { release = resolve; });
  let sends = 0;
  const { worker } = fixture({ deliver: async () => { sends++; await blocked; } });
  const first = worker.tick();
  const second = worker.tick();
  assert.equal(first, second);
  await new Promise((resolve) => setImmediate(resolve));
  let closed = 0;
  await stopEmailWorker(worker, { timeoutMs: 5, close: () => { closed++; }, log: { error() {} } });
  assert.equal(closed, 1);
  release();
  await first;
  await worker.tick();
  assert.equal(sends, 1);
});
