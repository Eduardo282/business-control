import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { pool } from "../src/config/db.js";
import { searchProductsAction } from "../src/modules/products/productActions.js";
import { searchProducts as searchProductsResolver } from "../src/graphql/resolvers/query/products.query.js";

beforeEach((t) => {
  t.mock.method(pool, "query", async () => {
    throw new Error("Unexpected database query");
  });
});
after(() => pool.end());

test("searchProductsAction supports named parameter object without searching for undefined", async (t) => {
  let capturedQuery = null;
  let capturedParams = null;

  t.mock.method(pool, "query", async (query, params) => {
    capturedQuery = query;
    capturedParams = params;
    return [[{ id: 1, name: "Laptop Pro", folio: "PRD-000001", category: "Hardware" }]];
  });

  const results = await searchProductsAction({ q: "laptop", client_id: 42 });

  assert.equal(results.length, 1);
  assert.equal(results[0].name, "Laptop Pro");
  assert.equal(capturedParams.q, "%laptop%");
  assert.equal(capturedParams.client_id, 42);
  assert.match(capturedQuery, /client_id = :client_id/);
});

test("searchProductsAction supports positional arguments (q, client_id)", async (t) => {
  let capturedParams = null;

  t.mock.method(pool, "query", async (_query, params) => {
    capturedParams = params;
    return [[{ id: 2, name: "Mouse Inalámbrico", folio: "PRD-000002", category: "Accesorios" }]];
  });

  const results = await searchProductsAction("mouse", "99");

  assert.equal(results.length, 1);
  assert.equal(results[0].name, "Mouse Inalámbrico");
  assert.equal(capturedParams.q, "%mouse%");
  assert.equal(capturedParams.client_id, "99");
});

test("searchProductsAction normalizes undefined or empty query without searching for %undefined%", async (t) => {
  let capturedParams = null;

  t.mock.method(pool, "query", async (_query, params) => {
    capturedParams = params;
    return [[]];
  });

  await searchProductsAction();

  assert.equal(capturedParams.q, "%%");
  assert.equal(capturedParams.q.includes("undefined"), false);
});

test("searchProducts query resolver validates authentication and permissions", async (t) => {
  // 1. Unauthenticated
  await assert.rejects(
    searchProductsResolver(null, { q: "test" }, {}),
    { extensions: { code: "UNAUTHENTICATED" } },
  );

  // 2. Unauthorized role
  await assert.rejects(
    searchProductsResolver(null, { q: "test" }, { user: { role: "GUEST" } }),
    { extensions: { code: "FORBIDDEN" } },
  );

  // 3. Portal contact uses ctx.user.clientId
  let portalParams = null;
  t.mock.method(pool, "query", async (_query, params) => {
    portalParams = params;
    return [[{ id: 3, name: "Servicio Cloud", folio: "SRV-000001", category: "Servicios" }]];
  });

  const portalCtx = { user: { role: "CONTACT_PORTAL", clientId: 77 } };
  const portalResults = await searchProductsResolver(null, { q: "cloud", client_id: 999 }, portalCtx);

  assert.equal(portalResults.length, 1);
  assert.equal(portalParams.q, "%cloud%");
  assert.equal(portalParams.client_id, 77); // Uses portal client ID, ignores client_id in args

  // 4. Backoffice roles (ADMIN, VENTAS, SOPORTE) pass supplied client_id
  for (const role of ["ADMIN", "VENTAS", "SOPORTE"]) {
    let boParams = null;
    t.mock.method(pool, "query", async (_query, params) => {
      boParams = params;
      return [[]];
    });

    const boCtx = { user: { role, userId: 1 } };
    await searchProductsResolver(null, { q: "monitor", client_id: 55 }, boCtx);

    assert.equal(boParams.q, "%monitor%");
    assert.equal(boParams.client_id, 55);
  }
});
