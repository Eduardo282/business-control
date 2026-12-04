import test from "node:test";
import assert from "node:assert/strict";

import { sendQuoteEmailAction } from "../src/modules/quotes/quoteActions.js";
import {
  findUnreadQuoteRequests,
  markQuoteEmailSent,
  registerQuote,
  updatePortalQuoteResponseStatus,
  updateQuotePortalStatus,
} from "../src/repositories/quote.repository.js";

const quote = {
  id: 42,
  folio: "ABC123",
  client: {
    business_name: "Cliente de prueba",
  },
  items: [],
};

function createDependencies(overrides = {}) {
  return {
    fetchFullQuote: async () => quote,
    renderHtmlToPdf: async () => Buffer.from("pdf"),
    buildQuotePdfHtml: () => "<html>PDF</html>",
    buildQuoteEmailHtml: () => "<html>Email</html>",
    calculateQuotePricing: () => ({
      items: [],
      grossSubtotal: 0,
      subtotal: 0,
      totalDiscount: 0,
      iva: 0,
      total: 0,
    }),
    validateEmailDeliverability: async () => ({ valid: true, reason: "OK" }),
    sendQuoteEmailMessage: async () => queued,
    markQuoteEmailSent: async () => 1,
    logger: {
      info() {},
      warn() {},
      error() {},
    },
    ...overrides,
  };
}

const input = {
  quote_id: 42,
  contact_email: "contact@example.com",
  message: "Cotización adjunta",
};
const queued = { success: false, delivery_status: "queued", job_id: "test-job", email_sent_at: null };

test("waits for durable enqueue without recording SMTP acceptance", async () => {
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  let smtpResolved = false;
  let persisted = false;
  const dependencies = createDependencies({
    sendQuoteEmailMessage: async () => {
      await pending;
      smtpResolved = true;
      return queued;
    },
    markQuoteEmailSent: async () => { persisted = true; return 1; },
  });
  let completed = false;
  const action = sendQuoteEmailAction(input, dependencies).then((result) => { completed = true; return result; });
  await new Promise((resolve) => setImmediate(resolve));
  const stateBeforeAcceptance = { completed, persisted };
  release();
  const result = await action;
  assert.deepEqual(stateBeforeAcceptance, { completed: false, persisted: false });
  assert.deepEqual(result, queued);
  assert.equal(persisted, false);

  assert.equal(smtpResolved, true);
});

test("does not persist or dispatch email until PDF preparation succeeds", async () => {
  let release;
  const pdf = new Promise((resolve) => { release = resolve; });
  const calls = [];
  const action = sendQuoteEmailAction(input, createDependencies({
    renderHtmlToPdf: () => pdf,
    markQuoteEmailSent: async () => { calls.push("persist"); return 1; },
    sendQuoteEmailMessage: async (message) => { calls.push("enqueue"); assert.equal(message.pdfBuffer.toString(), "prepared-pdf"); return queued; },
  }));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, []);
  release(Buffer.from("prepared-pdf"));
  assert.equal((await action).success, false);
  assert.deepEqual(calls, ["enqueue"]);
});

test("PDF saturation and rendering failures never record or dispatch email", async () => {
  for (const code of ["PDF_BUSY", "PDF_TIMEOUT", "PDF_UNAVAILABLE", "PDF_RENDER_FAILED"]) {
    const failure = Object.assign(new Error(code), { code });
    await assert.rejects(sendQuoteEmailAction(input, createDependencies({
      renderHtmlToPdf: async () => { throw failure; },
      markQuoteEmailSent: () => assert.fail("PDF failure must not record delivery"),
      sendQuoteEmailMessage: () => assert.fail("PDF failure must not send email"),
    })), (error) => error === failure);
  }
});

test("enqueue never writes the business email timestamp", async () => {
  const calls = [];
  const dependencies = createDependencies({
    sendQuoteEmailMessage: async () => {
      calls.push("smtp");
    },
    markQuoteEmailSent: async (quoteId) => {
      calls.push("persist");
      assert.equal(quoteId, 42);
      return 1;
    },
  });

  await sendQuoteEmailAction(input, dependencies);

  assert.deepEqual(calls, ["smtp"]);
});

test("SMTP failure is reported and never records an email timestamp", async () => {
  const errors = [];
  const failure = new Error("SMTP unavailable");
  const dependencies = createDependencies({
    sendQuoteEmailMessage: async () => {
      throw failure;
    },
    markQuoteEmailSent: () => assert.fail("Rejected SMTP must not record a send"),
    logger: {
      info() {},
      warn() {},
      error(...args) { errors.push(args); },
    },
  });

  await assert.rejects(sendQuoteEmailAction(input, dependencies), (error) => error === failure);
  assert.equal(errors.length, 0);
});

test("queued response remains pending without invoking old timestamp persistence", async () => {
  for (const persist of [async () => 0, async () => { throw new Error("DB unavailable"); }]) {
    let sends = 0;
    const result = await sendQuoteEmailAction(input, createDependencies({
      sendQuoteEmailMessage: async () => { sends += 1; return queued; },
      markQuoteEmailSent: persist,
    }));
    assert.equal(result.success, false);
    assert.equal(result.email_sent_at, null);
    assert.equal(result.delivery_status, "queued");
    assert.equal(sends, 1);
  }
});

test("rejects blocked email addresses without sending or changing status", async () => {
  let emailWasSent = false;
  let statusWasUpdated = false;
  const dependencies = createDependencies({
    validateEmailDeliverability: async () => ({
      valid: false,
      reason: "Dirección inválida",
    }),
    sendQuoteEmailMessage: async () => {
      emailWasSent = true;
    },
    markQuoteEmailSent: async () => {
      statusWasUpdated = true;
    },
  });

  await assert.rejects(
    sendQuoteEmailAction(input, dependencies),
    /Dirección inválida/,
  );
  assert.equal(emailWasSent, false);
  assert.equal(statusWasUpdated, false);
});

test("always generates PDF server-side (ignores pdf_base64)", async () => {
  let renderPdfCalled = false;
  const dependencies = createDependencies({
    renderHtmlToPdf: async () => {
      renderPdfCalled = true;
      return Buffer.from("server-pdf");
    },
  });

  // Even if someone passes pdf_base64, it should be ignored
  const inputWithPdf = { ...input, pdf_base64: "some-base64-data" };
  await sendQuoteEmailAction(inputWithPdf, dependencies);

  assert.equal(renderPdfCalled, true, "Server-side PDF rendering should always be called");
});

test("fetches quote and validates email concurrently", async () => {
  let releaseValidation;
  const validationPending = new Promise((resolve) => {
    releaseValidation = resolve;
  });
  let fetchStarted = false;

  const dependencies = createDependencies({
    fetchFullQuote: async () => {
      fetchStarted = true;
      return quote;
    },
    validateEmailDeliverability: async () => {
      await validationPending;
      return { valid: true, reason: "OK" };
    },
  });

  const actionPromise = sendQuoteEmailAction(input, dependencies);
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(
    fetchStarted,
    true,
    "Quote fetch should start concurrently with email validation",
  );

  releaseValidation();
  await actionPromise;
});

test("persists email delivery independently from the commercial status", async () => {
  let executedSql = "";
  let executedParams = [];
  const queryRunner = {
    query: async (sql, params) => {
      executedSql = sql;
      executedParams = params;
      return [{ affectedRows: 1 }];
    },
  };

  const affectedRows = await markQuoteEmailSent(42, queryRunner);

  assert.equal(affectedRows, 1);
  assert.match(executedSql, /email_sent_at = NOW\(\)/);
  assert.match(
    executedSql,
    /WHEN status IN \('ACEPTADA', 'RECHAZADA'\) THEN status/,
  );
  assert.match(executedSql, /ELSE 'ENVIADA'/);
  assert.doesNotMatch(
    executedSql,
    /is_sent_to_client_portal = 1 THEN 'ACEPTADA'/,
  );
  assert.deepEqual(executedParams, [42]);
});

test("publishing a registered quote to the portal marks it as sent", async () => {
  let executedSql = "";
  let executedParams = [];
  const queryRunner = {
    query: async (sql, params) => {
      executedSql = sql;
      executedParams = params;
      return [{ affectedRows: 1 }];
    },
  };

  const affectedRows = await updateQuotePortalStatus(
    {
      quoteId: 42,
      isSentToClientPortal: 1,
      contactId: 17,
    },
    queryRunner,
  );

  assert.equal(affectedRows, 1);
  assert.match(
    executedSql,
    /WHEN \? = 1 AND is_registered = 1 THEN 'ENVIADA'/,
  );
  assert.doesNotMatch(executedSql, /THEN 'ACEPTADA'/);
  assert.deepEqual(executedParams, [1, 17, 1, 42]);
});

test("registering a quote with a portal contact marks it as sent", async () => {
  let executedSql = "";
  const queryRunner = {
    query: async (sql) => {
      executedSql = sql;
      return [{ affectedRows: 1 }];
    },
  };

  const affectedRows = await registerQuote(42, queryRunner);

  assert.equal(affectedRows, 1);
  assert.match(
    executedSql,
    /WHEN contact_id IS NOT NULL THEN 'ENVIADA'/,
  );
  assert.doesNotMatch(executedSql, /THEN 'ACEPTADA'/);
});

test("portal quote responses store a response timestamp and reopen admin notification", async () => {
  let executedSql = "";
  let executedParams = [];
  const queryRunner = {
    query: async (sql, params) => {
      executedSql = sql;
      executedParams = params;
      return [{ affectedRows: 1 }];
    },
  };

  const affectedRows = await updatePortalQuoteResponseStatus(
    { quoteId: 42, status: "ACEPTADA" },
    queryRunner,
  );

  assert.equal(affectedRows, 1);
  assert.match(executedSql, /portal_responded_at = NOW\(\)/);
  assert.match(executedSql, /notification_read = 0/);
  assert.match(executedSql, /status IN \(\?, \?, \?\)/);
  assert.match(executedSql, /portal_responded_at IS NULL/);
  assert.deepEqual(executedParams, [
    "ACEPTADA",
    42,
    "SOLICITADA",
    "PENDIENTE",
    "ENVIADA",
  ]);
});

test("admin quote notifications only include accepted quotes that came from portal responses", async () => {
  let executedSql = "";
  const queryRunner = {
    query: async (sql) => {
      executedSql = sql;
      return [[]];
    },
  };

  await findUnreadQuoteRequests(queryRunner);

  assert.match(executedSql, /status = 'SOLICITADA'/);
  assert.match(executedSql, /status IN \('ACEPTADA', 'RECHAZADA'\)/);
  assert.match(executedSql, /portal_responded_at IS NOT NULL/);
});
