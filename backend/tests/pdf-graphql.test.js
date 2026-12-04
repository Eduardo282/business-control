import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { PdfWorkError } from "../src/services/pdf/pdfErrors.js";
import { withPdfErrors } from "../src/graphql/pdfErrors.js";
import { EmailDeliveryError } from "../src/errors/emailErrors.js";

const actionsUrl = new URL("../src/modules/quotes/quoteActions.js", import.meta.url);
const original = await import(actionsUrl.href);
let failure;
let calls = 0;
let owner = 7;
let payload = { success: true, message: "Correo enviado correctamente.", email_sent_at: "2026-09-24T00:00:00.000Z" };
mock.module(actionsUrl.href, { namedExports: { ...original,
  generateQuotePdfAction: async () => { calls += 1; if (failure) throw failure; return "JVBERg=="; },
  sendQuoteEmailAction: async () => { calls += 1; if (failure) throw failure; return payload; },
  getQuoteAction: async () => ({ id: 1, contact_id: owner, is_registered: 1, is_sent_to_client_portal: 1, is_deleted_portal: 0 }),
} });
const { createApolloGraphqlServer } = await import("../src/server/createApolloGraphqlServer.js");
const { generateQuotePdfAction } = original;

test("PDF GraphQL errors retain typed codes and successful response contracts", async () => {
  const server = createApolloGraphqlServer();
  await server.start();
  try {
    const operations = [
      ["query { generateQuotePdf(quote_id: 1) }", "generateQuotePdf", "JVBERg=="],
      ['mutation { sendQuoteEmail(quote_id: 1, contact_email: "example@test.local", message: "text") { success message email_sent_at } }', "sendQuoteEmail", payload],
    ];
    for (const [query, field, expected] of operations) {
      for (const code of ["PDF_BUSY", "PDF_TIMEOUT", "PDF_UNAVAILABLE", "PDF_RENDER_FAILED"]) {
        failure = new PdfWorkError(code);
        const response = await server.executeOperation({ query }, { contextValue: { user: { id: 1, role: "ADMIN" } } });
        const body = response.body.singleResult;
        assert.equal(body.errors[0].extensions.code, code);
        assert.deepEqual(body.errors[0].path, [field]);
        assert.equal(body.data, null);
      }
      failure = undefined;
      const response = await server.executeOperation({ query }, { contextValue: { user: { id: 1, role: "ADMIN" } } });
      assert.equal(response.body.singleResult.errors, undefined);
      assert.deepEqual(JSON.parse(JSON.stringify(response.body.singleResult.data[field])), expected);
    }
  } finally { await server.stop(); }
});

test("PDF error mapping does not weaken portal ownership or authentication", async () => {
  const server = createApolloGraphqlServer();
  await server.start();
  failure = undefined;
  try {
    const query = "query { generateQuotePdf(quote_id: 1) }";
    calls = 0;
    const unauthenticated = await server.executeOperation({ query }, { contextValue: {} });
    assert.equal(unauthenticated.body.singleResult.errors[0].extensions.code, "UNAUTHENTICATED");
    const contextValue = { user: { role: "CONTACT_PORTAL", contactId: 8 } };
    const denied = await server.executeOperation({ query }, { contextValue });
    assert.equal(denied.body.singleResult.errors[0].extensions.code, "FORBIDDEN");
    assert.equal(calls, 0);
    owner = 8;
    const allowed = await server.executeOperation({ query }, { contextValue });
    assert.equal(allowed.body.singleResult.errors, undefined);
    assert.equal(allowed.body.singleResult.data.generateQuotePdf, "JVBERg==");
  } finally { await server.stop(); }
});

test("download action preserves raw base64 and propagates render failures", async () => {
  const dependencies = {
    fetchFullQuote: async () => ({ id: 1, folio: "ABC123" }),
    buildQuotePdfHtml: () => "unchanged-html",
    renderHtmlToPdf: async (html, options) => {
      assert.equal(html, "unchanged-html"); assert.deepEqual(options, { folio: "ABC123" });
      return Buffer.from("%PDF-test");
    },
    logger: { info() {} },
  };
  assert.equal(await generateQuotePdfAction(1, dependencies), Buffer.from("%PDF-test").toString("base64"));
  const error = new PdfWorkError("PDF_BUSY");
  await assert.rejects(generateQuotePdfAction(1, { ...dependencies, renderHtmlToPdf: async () => { throw error; } }), (cause) => cause === error);
  const unrelated = new Error("Unrelated failure");
  await assert.rejects(withPdfErrors(() => { throw unrelated; }), (cause) => cause === unrelated);
});

test("email errors and accepted-but-unrecorded receipts preserve the GraphQL contract", async () => {
  const server = createApolloGraphqlServer();
  await server.start();
  const query = 'mutation { sendQuoteEmail(quote_id: 1, contact_email: "example@test.local", message: "text") { success message email_sent_at } }';
  try {
    for (const code of ["EMAIL_BUSY", "EMAIL_NOT_CONFIGURED", "EMAIL_REJECTED", "EMAIL_UNCONFIRMED"]) {
      failure = new EmailDeliveryError(code, new Error("private SMTP details"));
      const response = await server.executeOperation({ query }, { contextValue: { user: { id: 1, role: "VENTAS" } } });
      const error = response.body.singleResult.errors[0];
      assert.equal(error.extensions.code, code);
      assert.equal(error.message, failure.message);
      assert.doesNotMatch(JSON.stringify(error), /private SMTP details/);
      assert.equal(response.body.singleResult.data, null);
    }
    failure = undefined;
    payload = { success: true, message: "SMTP accepted but record failed. Do not resend.", email_sent_at: null };
    const response = await server.executeOperation({ query }, { contextValue: { user: { id: 1, role: "ADMIN" } } });
    assert.equal(response.body.singleResult.errors, undefined);
    assert.deepEqual(JSON.parse(JSON.stringify(response.body.singleResult.data.sendQuoteEmail)), payload);
    for (const user of [undefined, { role: "CONTACT_PORTAL", contactId: 1 }]) {
      calls = 0;
      const denied = await server.executeOperation({ query }, { contextValue: { user } });
      assert.ok(denied.body.singleResult.errors);
      assert.equal(calls, 0);
    }
  } finally { await server.stop(); }
});
