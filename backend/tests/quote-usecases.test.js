import assert from "node:assert/strict";
import test from "node:test";

import { buildDeleteQuoteUseCases } from "../src/modules/quotes/application/deleteQuote.usecase.js";
import { buildQuoteRequestUseCases } from "../src/modules/quotes/application/quoteRequests.usecase.js";
import { buildQuoteStatusUseCases } from "../src/modules/quotes/application/quoteStatus.usecase.js";
import {
  assertGenericQuoteStatusUpdateAllowed,
  resolveServiceValidityDates,
} from "../src/modules/quotes/domain/quoteRules.js";

function createConnection(log = []) {
  return {
    log,
    beginTransaction: async () => log.push("begin"),
    commit: async () => log.push("commit"),
    rollback: async () => log.push("rollback"),
    release: () => log.push("release"),
  };
}

test("portal accept/reject require ownership, SENT status and an unanswered quote", async () => {
  const connection = createConnection();
  const updates = [];
  const repo = {
    findPortalQuote: async () => repo.quote,
    updatePortalQuoteResponseStatus: async (args) => { updates.push(args); return repo.affected; },
    findQuoteById: async () => null,
    updateQuotePortalStatus: async () => 1,
    updateQuoteStatus: async () => 1,
  };
  const { acceptPortalQuoteAction, rejectPortalQuoteAction } = buildQuoteStatusUseCases({
    getConnection: async () => connection,
    quoteRepository: repo,
    registerQuoteWithConnection: async () => {},
  });
  const user = { contactId: 9 };

  repo.quote = null;
  await assert.rejects(acceptPortalQuoteAction(1, user), /no tienes permisos para aceptarla/);
  await assert.rejects(rejectPortalQuoteAction(1, user), /no tienes permisos para rechazarla/);

  repo.quote = { status: "PENDIENTE" };
  await assert.rejects(acceptPortalQuoteAction(1, user), /Solo puedes aceptar/);
  await assert.rejects(rejectPortalQuoteAction(1, user), /Solo puedes rechazar/);

  repo.quote = { status: "ENVIADA" };
  repo.affected = 0;
  await assert.rejects(acceptPortalQuoteAction(1, user), /ya fue respondida/);

  repo.affected = 1;
  assert.equal(await acceptPortalQuoteAction(1, user), true);
  assert.equal(await rejectPortalQuoteAction(2, user), true);
  assert.deepEqual(updates.slice(-2), [
    { quoteId: 1, status: "ACEPTADA", expectedStatuses: ["ENVIADA"] },
    { quoteId: 2, status: "RECHAZADA", expectedStatuses: ["ENVIADA"] },
  ]);
  assert.equal(connection.log.filter((entry) => entry === "release").length, 7);
});

test("rejectPortalQuoteAction cancels fulfillment services when quote has a folio", async () => {
  const connection = createConnection();
  const repo = {
    findPortalQuote: async () => ({ status: "ENVIADA", folio: "COT-001" }),
    updatePortalQuoteResponseStatus: async () => 1,
  };
  let cancelledWith = null;
  const fulfillment = {
    cancelProductFulfillmentByFolio: async (_conn, params) => { cancelledWith = params; return 1; },
  };
  const { rejectPortalQuoteAction } = buildQuoteStatusUseCases({
    getConnection: async () => connection,
    quoteRepository: repo,
    registerQuoteWithConnection: async () => {},
    fulfillment,
  });
  const user = { contactId: 12 };
  const ok = await rejectPortalQuoteAction(1, user);
  assert.equal(ok, true);
  assert.deepEqual(cancelledWith, { folio: "COT-001", contact_id: 12 });
});

test("admin reject only applies to requested quotes and ignores admin-deleted ones", async () => {
  const connection = createConnection();
  const repo = { findQuoteById: async () => repo.quote, updateQuoteStatus: async () => 1 };
  const { rejectQuoteAction } = buildQuoteStatusUseCases({
    getConnection: async () => connection,
    quoteRepository: repo,
    registerQuoteWithConnection: async () => {},
  });

  repo.quote = { status: "SOLICITADA", is_deleted_admin: 1 };
  await assert.rejects(rejectQuoteAction(1), /Cotización no encontrada/);
  repo.quote = { status: "ACEPTADA" };
  await assert.rejects(rejectQuoteAction(1), /Solo se pueden rechazar solicitudes/);
  repo.quote = { status: "PENDIENTE" };
  assert.equal(await rejectQuoteAction(1), true);
});

test("generic status update rolls back for contact-requested quotes and commits otherwise", async () => {
  const connection = createConnection();
  const repo = {
    findQuoteById: async () => repo.quote,
    updateQuoteStatus: async () => repo.affected,
  };
  const { updateQuoteStatusAction } = buildQuoteStatusUseCases({
    getConnection: async () => connection,
    quoteRepository: repo,
    registerQuoteWithConnection: async () => {},
  });

  repo.quote = { id: 1, is_contact_requested: 1 };
  await assert.rejects(updateQuoteStatusAction(1, "ENVIADA"), /no pueden cambiarse/);
  assert.deepEqual(connection.log, ["begin", "rollback", "release"]);

  connection.log.length = 0;
  repo.quote = { id: 1 };
  repo.affected = 1;
  assert.deepEqual(await updateQuoteStatusAction(1, "ENVIADA"), repo.quote);
  assert.deepEqual(connection.log, ["begin", "commit", "release"]);
});

test("toggling portal access registers an unregistered quote inside the same transaction", async () => {
  const connection = createConnection();
  const registered = [];
  const repo = {
    findQuoteById: async () => ({ id: 3, is_registered: 0 }),
    updateQuotePortalStatus: async (args) => { registered.push(args); return 1; },
  };
  const { toggleQuotePortalAction } = buildQuoteStatusUseCases({
    getConnection: async () => connection,
    quoteRepository: repo,
    registerQuoteWithConnection: async (id, quote, trx) => {
      assert.equal(trx, connection);
      connection.log.push(`register:${id}`);
    },
  });

  assert.equal(await toggleQuotePortalAction(3, true, 8), true);
  assert.deepEqual(connection.log, ["begin", "register:3", "commit", "release"]);
  assert.deepEqual(registered, [{ quoteId: 3, isSentToClientPortal: 1, contactId: 8 }]);
});

test("deletion normalizes ids, rolls back on failure and checks portal ownership", async () => {
  const connection = createConnection();
  const seen = [];
  const repo = {
    deleteQuote: async ({ quoteId }) => { seen.push(quoteId); if (quoteId === 99) throw new Error("db"); return 1; },
    findPortalQuote: async () => repo.portalQuote,
    softDeletePortalQuote: async () => 1,
  };
  const { deleteQuoteAction, deletePortalQuoteAction } = buildDeleteQuoteUseCases({
    getConnection: async () => connection,
    quoteRepository: repo,
  });

  assert.equal(await deleteQuoteAction({ id: 5 }), true);
  assert.equal(await deleteQuoteAction(6), true);
  assert.deepEqual(seen, [5, 6]);
  await assert.rejects(deleteQuoteAction(99), /db/);
  assert.ok(connection.log.includes("rollback"));

  repo.portalQuote = null;
  await assert.rejects(deletePortalQuoteAction(1, { contactId: 1 }), /no tienes permisos para eliminarla/);
  repo.portalQuote = { id: 1 };
  assert.equal(await deletePortalQuoteAction(1, { contactId: 1 }), true);
});

function createRequestHarness(overrides = {}) {
  const connection = createConnection();
  const calls = [];
  const quoteRepository = {
    acceptResolvedQuoteRequest: async () => calls.push("accept"),
    createQuote: async (data) => { calls.push(["createQuote", data]); return 77; },
    fetchProductsForQuote: async () => [{ id: 1 }],
    findContactRequestedQuoteForUpdate: async () => ({ folio: "REQ1" }),
    findPortalQuote: async () => ({ status: "SOLICITADA", folio: "REQ1", is_registered: 1 }),
    findQuoteById: async () => ({ id: 77 }),
    insertQuoteItems: async (_trx, data) => calls.push(["insertItems", data]),
    replaceQuoteItems: async (_trx, data) => calls.push(["replaceItems", data]),
    resolveQuoteRequest: async () => 1,
    updateQuoteTotal: async (data) => calls.push(["updateTotal", data]),
    ...overrides.quoteRepository,
  };
  const useCases = buildQuoteRequestUseCases({
    getConnection: async () => connection,
    quoteRepository,
    contactRepository: { findContactById: async () => ({ email: "a@b.test" }) },
    pricingService: {
      calculate: ({ items }) => ({ items: items.map((item) => ({ ...item, unit_price: 10 })), subtotal: 10, iva: 1.6, total: 11.6 }),
    },
    resolveQuoteFolio: async ({ explicitFolio }) => explicitFolio || "AUTO1",
    enqueueEmail: async (...args) => calls.push(["email", args[0], args[1]]),
    fetchFullQuote: async (id) => ({ id, status: "OLD" }),
    registerQuoteWithConnection: async () => calls.push("register"),
    ...overrides.deps,
  });
  return { connection, calls, useCases };
}

test("portal quote requests are priced server-side without discounts and committed once", async () => {
  const { connection, calls, useCases } = createRequestHarness();
  const result = await useCases.requestQuoteAction(
    { items: [{ product_id: 1, quantity: 2, discount: 50 }] },
    { clientId: 4, contactId: 5 },
  );

  const [, insertedItems] = calls.find((call) => call[0] === "insertItems");
  assert.equal(insertedItems.items[0].discount, 0);
  assert.equal(result.status, "SOLICITADA");
  assert.equal(result.total, 11.6);
  assert.equal(result.folio, "AUTO1");
  assert.deepEqual(connection.log, ["begin", "commit", "release"]);
});

test("request creation rolls back when persistence fails", async () => {
  const { connection, useCases } = createRequestHarness({
    quoteRepository: { createQuote: async () => { throw new Error("insert failed"); } },
  });
  await assert.rejects(useCases.requestQuoteAction({ items: [] }, { clientId: 1, contactId: 1 }), /insert failed/);
  assert.deepEqual(connection.log, ["begin", "rollback", "release"]);
});

test("resolving a request registers, accepts, enqueues email and returns an ENVIADA quote", async () => {
  const { connection, calls, useCases } = createRequestHarness();
  const result = await useCases.resolveQuoteRequestAction(
    10,
    { client_id: 1, contact_id: 2, items: [{ product_id: 1, quantity: 1 }], notes: "n" },
    { id: 3 },
  );

  assert.deepEqual(calls.filter((call) => typeof call === "string"), ["register", "accept"]);
  assert.ok(calls.some((call) => call[0] === "email" && call[1] === "a@b.test" && call[2] === "Cotización REQ1"));
  assert.deepEqual(result, { id: 10, status: "ENVIADA" });
  assert.deepEqual(connection.log, ["begin", "commit", "release"]);
});

test("resolving fails closed for already-processed requests", async () => {
  const missing = createRequestHarness({ quoteRepository: { findContactRequestedQuoteForUpdate: async () => null } });
  await assert.rejects(
    missing.useCases.resolveQuoteRequestAction(1, { items: [] }, { id: 1 }),
    /Solicitud no válida o ya procesada/,
  );
  assert.deepEqual(missing.connection.log, ["begin", "rollback", "release"]);

  const raced = createRequestHarness({ quoteRepository: { resolveQuoteRequest: async () => 0 } });
  await assert.rejects(
    raced.useCases.resolveQuoteRequestAction(1, { items: [{ product_id: 1, quantity: 1 }] }, { userId: 1 }),
    /Solicitud no válida o ya procesada/,
  );
});

test("portal request edits are limited to owned pending/requested quotes", async () => {
  const denied = createRequestHarness({ quoteRepository: { findPortalQuote: async () => null } });
  await assert.rejects(denied.useCases.updatePortalQuoteRequestAction(1, { items: [] }, { contactId: 1 }), /no tienes permisos para editarla/);

  const wrongStatus = createRequestHarness({ quoteRepository: { findPortalQuote: async () => ({ status: "ENVIADA" }) } });
  await assert.rejects(wrongStatus.useCases.updatePortalQuoteRequestAction(1, { items: [] }, { contactId: 1 }), /pendientes o solicitadas/);

  const ok = createRequestHarness();
  const result = await ok.useCases.updatePortalQuoteRequestAction(1, { items: [{ product_id: 1, quantity: 3 }] }, { contactId: 1 });
  assert.deepEqual(result, { id: 1, total: 11.6, folio: "REQ1", subtotal: 10, iva: 1.6, status: "SOLICITADA", is_registered: true });
});

test("quote domain rules stay pure and deterministic", () => {
  assert.throws(() => assertGenericQuoteStatusUpdateAllowed(null), /no encontrada/);
  assert.throws(() => assertGenericQuoteStatusUpdateAllowed({ is_contact_requested: true }), /no pueden cambiarse/);
  assert.doesNotThrow(() => assertGenericQuoteStatusUpdateAllowed({ is_contact_requested: false }));
  assert.deepEqual(resolveServiceValidityDates("2026-01-01T00:00:00.000Z"), {
    startDate: "2026-01-01",
    expirationDate: "2026-01-16",
  });
});
