import test, { mock } from "node:test";
import assert from "node:assert/strict";
import nodemailer from "nodemailer";
import { env } from "../src/config/env.js";
import { deliverEmail as sendEmail } from "../src/utils/email.js";

const recipient = "contact@example.test";
const confirmation = { requireConfirmation: true };
const originalEnv = { ...env };
let send;
let options;
let messages;
const transport = mock.method(nodemailer, "createTransport", (config) => {
  options = config;
  return { sendMail: (message) => { messages.push(message); return send(message); } };
});
const confirmedSend = () => sendEmail(recipient, "subject", "text", "<p>html</p>", [], confirmation);

test.beforeEach(() => {
  env.SMTP_USER = "sender@example.test";
  env.SMTP_PASS = "test-only";
  messages = [];
  send = async () => ({ accepted: [recipient], rejected: [], messageId: "test-message" });
});
test.after(() => { Object.assign(env, originalEnv); transport.mock.restore(); });

test("confirmed sends reject missing SMTP configuration instead of simulating success", async () => {
  env.SMTP_PASS = "";
  await assert.rejects(confirmedSend(), { code: "EMAIL_NOT_CONFIGURED" });
  assert.equal(messages.length, 0);
});

test("all transport calls reject missing SMTP without simulation", async () => {
  env.SMTP_PASS = "";
  await assert.rejects(sendEmail(recipient, "subject", "text"), { code: "EMAIL_NOT_CONFIGURED" });
  assert.equal(messages.length, 0);
});

test("confirmed sends preserve the message and await the provider receipt", async () => {
  let release;
  send = () => new Promise((resolve) => { release = resolve; });
  let settled = false;
  const pending = confirmedSend().then((result) => { settled = true; return result; });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false);
  const receipt = { accepted: [recipient], rejected: [], messageId: "provider-id" };
  release(receipt);
  assert.equal(await pending, receipt);
  assert.deepEqual(messages[0], { from: '"Business Control" <sender@example.test>',
    to: recipient, subject: "subject", text: "text", html: "<p>html</p>", attachments: [], disableFileAccess: true, disableUrlAccess: true });
});

test("acceptance must name the intended recipient, without rejection or pending delivery", async () => {
  for (const [receipt, code] of [
    [undefined, "EMAIL_UNCONFIRMED"],
    [{ messageId: "mock-id" }, "EMAIL_UNCONFIRMED"],
    [{ accepted: [] }, "EMAIL_UNCONFIRMED"],
    [{ accepted: ["someone-else@example.test"] }, "EMAIL_UNCONFIRMED"],
    [{ accepted: [recipient], pending: [recipient] }, "EMAIL_UNCONFIRMED"],
    [{ accepted: [], rejected: [recipient] }, "EMAIL_REJECTED"],
    [{ accepted: [recipient], rejected: [recipient] }, "EMAIL_UNCONFIRMED"],
  ]) {
    send = async () => receipt;
    await assert.rejects(confirmedSend(), { code });
  }
});

test("address comparison accepts normalized string and address-object receipts", async () => {
  for (const address of ["CONTACT@EXAMPLE.TEST", { address: recipient, name: "Contact" }]) {
    send = async () => ({ accepted: [address] });
    assert.ok(await confirmedSend());
  }
});

test("confirmation preserves display-name, list, and international-domain addressing", async () => {
  for (const [to, accepted] of [
    [`Contact <${recipient}>`, [recipient]],
    [`${recipient}, second@example.test`, [recipient, "second@example.test"]],
    ["contact@ma\u00f1ana.test", ["contact@xn--maana-pta.test"]],
  ]) {
    send = async () => ({ accepted });
    assert.ok(await sendEmail(to, "subject", "text", "", [], confirmation));
  }
});

test("partial acceptance is unconfirmed and never suggests that nothing was sent", async () => {
  send = async () => ({ accepted: [recipient], rejected: ["second@example.test"] });
  await assert.rejects(sendEmail(`${recipient}, second@example.test`, "subject", "text", "", [], confirmation),
    { code: "EMAIL_UNCONFIRMED" });
  send = async () => ({ accepted: [recipient] });
  await assert.rejects(sendEmail(`${recipient}, second@example.test`, "subject", "text", "", [], confirmation),
    { code: "EMAIL_UNCONFIRMED" });
});

test("empty addressing cannot become confirmed through an empty accepted entry", async () => {
  send = async () => ({ accepted: [""] });
  await assert.rejects(sendEmail("", "subject", "text", "", [], confirmation), { code: "EMAIL_UNCONFIRMED" });
});

test("SMTP failures are typed without exposing provider or credential details", async () => {
  for (const [details, code] of [
    [{ code: "EAUTH" }, "EMAIL_UNCONFIRMED"],
    [{ code: "ESOCKET" }, "EMAIL_UNCONFIRMED"],
    [{ code: "ECONNECTION", command: "CONN" }, "EMAIL_RETRYABLE"],
    [{ code: "EDNS", command: "CONN" }, "EMAIL_RETRYABLE"],
    [{ code: "EENVELOPE", command: "RCPT TO", rejected: [recipient], responseCode: 450 }, "EMAIL_RETRYABLE"],
    [{ code: "EENVELOPE", command: "RCPT TO", rejected: [recipient], responseCode: 451 }, "EMAIL_RETRYABLE"],
    [{ code: "EENVELOPE", command: "RCPT TO", rejected: [recipient], responseCode: 550 }, "EMAIL_REJECTED"],
    [{ code: "EENVELOPE", command: "RCPT TO", rejected: [recipient], accepted: ["other@example.test"], responseCode: 450 }, "EMAIL_UNCONFIRMED"],
    [{ code: "ECONNECTION", command: "DATA" }, "EMAIL_UNCONFIRMED"],
    [{ code: "EENVELOPE", command: "RCPT TO", rejected: [recipient] }, "EMAIL_REJECTED"],
    [{ code: "EENVELOPE", command: "MAIL FROM" }, "EMAIL_UNCONFIRMED"],
  ]) {
    const cause = Object.assign(new Error("smtp-secret host.internal password"), details);
    send = async () => { throw cause; };
    await assert.rejects(confirmedSend(), (error) => {
      assert.equal(error.code, code);
      assert.equal(error.cause, cause);
      assert.doesNotMatch(error.message, /smtp-secret|host\.internal|password/);
      return true;
    });
  }
});

test("confirmed pending sends are bounded and failed work releases capacity", async () => {
  const releases = [];
  send = () => new Promise((resolve) => releases.push(resolve));
  const pending = Array.from({ length: 8 }, confirmedSend);
  await new Promise((resolve) => setImmediate(resolve));
  const rejected = assert.rejects(confirmedSend(), { code: "EMAIL_BUSY" });
  // Also release the ninth call on the old implementation so the red test cannot hang.
  await new Promise((resolve) => setImmediate(resolve));
  const callsAtCapacity = messages.length;
  releases.forEach((resolve) => resolve({ accepted: [recipient] }));
  await Promise.allSettled(pending);
  await rejected;
  assert.equal(callsAtCapacity, 8);
  send = async () => { throw new Error("failed"); };
  await assert.rejects(confirmedSend());
  send = async () => ({ accepted: [recipient] });
  assert.ok(await confirmedSend());
});

test("SMTP pool uses explicit DNS, connection, greeting, and inactivity timeouts", async () => {
  await confirmedSend();
  assert.equal(options.pool, true);
  assert.equal(options.maxConnections, 2);
  assert.equal(options.maxRequeues, 0);
  for (const field of ["dnsTimeout", "connectionTimeout", "greetingTimeout", "socketTimeout"]) {
    assert.ok(options[field] > 0 && options[field] <= 15000, field);
  }
});

test("transport preserves its PDF attachment and stable message ID", async () => {
  const message = { to: recipient, subject: "Quote", textMessage: "text", htmlBody: "<p>quote</p>",
    pdfBuffer: Buffer.from("%PDF-test"), pdfFilename: "Quote_123.pdf" };
  env.SMTP_PASS = "";
  const deliver = () => sendEmail(message.to, message.subject, message.textMessage, message.htmlBody,
    [{ filename: message.pdfFilename, content: message.pdfBuffer }], { messageId: "<stable@example.test>" });
  await assert.rejects(deliver(), { code: "EMAIL_NOT_CONFIGURED" });
  env.SMTP_PASS = "test-only";
  await deliver();
  assert.deepEqual(messages[0].attachments, [{ filename: message.pdfFilename, content: message.pdfBuffer }]);
  assert.equal(messages[0].messageId, "<stable@example.test>");
});
