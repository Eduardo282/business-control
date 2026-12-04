import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { pool } from "../src/config/db.js";
import { listProductsAction } from "../src/modules/products/productActions.js";
import { listClientsAction } from "../src/modules/clients/clientActions.js";
import { listClientsDynamic } from "../src/repositories/client.repository.js";
import { listSalesAction, listSalesByUserAction, listPortalSalesAction } from "../src/modules/sales/saleActions.js";
import { products as productsResolver } from "../src/graphql/resolvers/query/products.query.js";
import { clients as clientsResolver } from "../src/graphql/resolvers/query/clients.query.js";
import { sales as salesResolver } from "../src/graphql/resolvers/query/sales.query.js";

beforeEach((t) => {
  t.mock.method(pool, "query", async () => {
    throw new Error("Unexpected database query");
  });
});
after(() => pool.end());

test("listProductsAction forwards limit and offset to repository", async (t) => {
  let capturedQuery = null;
  let capturedParams = null;

  t.mock.method(pool, "query", async (query, params) => {
    capturedQuery = query;
    capturedParams = params;
    return [[{ id: 1, name: "Producto Paginado" }]];
  });

  const products = await listProductsAction({ client_id: 12, limit: 15, offset: 45 });

  assert.equal(products.length, 1);
  assert.equal(capturedParams.limit, 15);
  assert.equal(capturedParams.offset, 45);
  assert.equal(capturedParams.client_id, 12);
  assert.match(capturedQuery, /LIMIT :limit OFFSET :offset/);
});

test("listProductsAction without pagination returns unconstrained query", async (t) => {
  let capturedQuery = null;
  let capturedParams = null;

  t.mock.method(pool, "query", async (query, params) => {
    capturedQuery = query;
    capturedParams = params;
    return [[{ id: 1, name: "Producto Completo" }]];
  });

  const products = await listProductsAction({ client_id: 12 });

  assert.equal(products.length, 1);
  assert.equal(capturedParams.client_id, 12);
  assert.equal(capturedParams.limit, undefined);
  assert.equal(capturedParams.offset, undefined);
  assert.doesNotMatch(capturedQuery, /LIMIT :limit OFFSET :offset/);
});

test("products GraphQL resolver forwards limit and offset to listProductsAction", async (t) => {
  let capturedParams = null;

  t.mock.method(pool, "query", async (_query, params) => {
    capturedParams = params;
    return [[]];
  });

  const ctx = { user: { role: "ADMIN", userId: 1 } };
  await productsResolver(null, { client_id: 5, limit: 20, offset: 40 }, ctx);

  assert.equal(capturedParams.limit, 20);
  assert.equal(capturedParams.offset, 40);
  assert.equal(capturedParams.client_id, 5);
});

test("listClientsAction forwards limit and offset to repository", async (t) => {
  let capturedParams = null;

  t.mock.method(pool, "query", async (_query, params) => {
    capturedParams = params;
    return [[{ id: 1, business_name: "Cliente Paginado" }]];
  });

  const clients = await listClientsAction({ limit: 10, offset: 30 });

  assert.equal(clients.length, 1);
  assert.deepEqual(capturedParams, [10, 30]);
});

test("listClientsAction without pagination returns unconstrained query", async (t) => {
  let capturedQuery = null;
  let capturedParams = null;

  t.mock.method(pool, "query", async (query, params) => {
    capturedQuery = query;
    capturedParams = params;
    return [[{ id: 1, business_name: "Cliente Completo" }]];
  });

  const clients = await listClientsAction();

  assert.equal(clients.length, 1);
  assert.equal(capturedParams, undefined);
  assert.doesNotMatch(capturedQuery, /LIMIT \? OFFSET \?/);
});

test("clients GraphQL resolver forwards limit and offset to listClientsAction", async (t) => {
  let capturedParams = null;

  t.mock.method(pool, "query", async (_query, params) => {
    capturedParams = params;
    return [[]];
  });

  const ctx = { user: { role: "ADMIN", userId: 1 } };
  await clientsResolver(null, { limit: 25, offset: 50 }, ctx);

  assert.deepEqual(capturedParams, [25, 50]);
});

test("listSalesAction forwards limit and offset to repository", async (t) => {
  let capturedParams = null;

  t.mock.method(pool, "query", async (_query, params) => {
    capturedParams = params;
    return [[{ id: 1, total: 100 }]];
  });

  const sales = await listSalesAction({ limit: 12, offset: 24 });

  assert.equal(sales.length, 1);
  assert.deepEqual(capturedParams, [12, 24]);
});

test("listSalesAction without pagination returns unconstrained query", async (t) => {
  let capturedQuery = null;
  let capturedParams = null;

  t.mock.method(pool, "query", async (query, params) => {
    capturedQuery = query;
    capturedParams = params;
    return [[{ id: 1, total: 100 }]];
  });

  const sales = await listSalesAction();

  assert.equal(sales.length, 1);
  assert.equal(capturedParams, undefined);
  assert.doesNotMatch(capturedQuery, /LIMIT \? OFFSET \?/);
});

test("sales GraphQL resolver forwards limit and offset for ADMIN, VENTAS and CONTACT_PORTAL", async (t) => {
  // 1. ADMIN
  let adminParams = null;
  t.mock.method(pool, "query", async (_query, params) => {
    adminParams = params;
    return [[]];
  });
  await salesResolver(null, { limit: 8, offset: 16 }, { user: { role: "ADMIN", userId: 1 } });
  assert.deepEqual(adminParams, [8, 16]);

  // 2. VENTAS
  let ventasParams = null;
  t.mock.method(pool, "query", async (_query, params) => {
    ventasParams = params;
    return [[]];
  });
  await salesResolver(null, { limit: 5, offset: 10 }, { user: { role: "VENTAS", userId: 99 } });
  assert.deepEqual(ventasParams, [99, 5, 10]);

  // 3. CONTACT_PORTAL
  let portalParams = null;
  t.mock.method(pool, "query", async (_query, params) => {
    portalParams = params;
    return [[]];
  });
  await salesResolver(null, { limit: 7, offset: 14 }, { user: { role: "CONTACT_PORTAL", contactId: 88 } });
  assert.deepEqual(portalParams, [88, 7, 14]);
});

test("listSalesByUserAction forwards limit and offset when provided, and omits when omitted", async (t) => {
  let capturedQuery = null;
  let capturedParams = null;

  t.mock.method(pool, "query", async (query, params) => {
    capturedQuery = query;
    capturedParams = params;
    return [[{ id: 10 }]];
  });

  // With pagination
  await listSalesByUserAction(42, { limit: 10, offset: 20 });
  assert.match(capturedQuery, /LIMIT \? OFFSET \?/);
  assert.deepEqual(capturedParams, [42, 10, 20]);

  // Without pagination
  await listSalesByUserAction(42);
  assert.doesNotMatch(capturedQuery, /LIMIT \? OFFSET \?/);
  assert.deepEqual(capturedParams, [42]);
});

test("listPortalSalesAction forwards limit and offset when provided, and omits when omitted", async (t) => {
  let capturedQuery = null;
  let capturedParams = null;

  t.mock.method(pool, "query", async (query, params) => {
    capturedQuery = query;
    capturedParams = params;
    return [[{ id: 20 }]];
  });

  // With pagination
  await listPortalSalesAction(55, { limit: 6, offset: 12 });
  assert.match(capturedQuery, /LIMIT \? OFFSET \?/);
  assert.deepEqual(capturedParams, [55, 6, 12]);

  // Without pagination
  await listPortalSalesAction(55);
  assert.doesNotMatch(capturedQuery, /LIMIT \? OFFSET \?/);
  assert.deepEqual(capturedParams, [55]);
});

test("listClientsDynamic repository function handles pagination safely", async (t) => {
  let capturedQuery = null;

  t.mock.method(pool, "query", async (query) => {
    capturedQuery = query;
    return [[]];
  });

  // With pagination
  await listClientsDynamic(["id", "business_name"], " ORDER BY `business_name` ASC", { limit: 15, offset: 30 });
  assert.match(capturedQuery, /LIMIT 15 OFFSET 30/);

  // Without pagination
  await listClientsDynamic(["id", "business_name"], " ORDER BY `business_name` ASC");
  assert.doesNotMatch(capturedQuery, /LIMIT/);
});

