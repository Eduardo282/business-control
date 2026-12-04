import test, { after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildSchema, getOperationAST, parse, validate } from "graphql";
import { pool } from "../src/config/db.js";
import { getSalesPage, getSalesFacets } from "../src/modules/sales/salesPage.js";
import { salesScope } from "../src/repositories/salesPage.repository.js";
import { assertQueryBudget } from "../src/graphql/queryBudget.js";
import { createSaleFormatters, formatSaleMoney, formatSaleDate, getSaleProductsSummary,
  matchesSaleSummary, normalizeSalesSearch, uniqueSaleFacetValues } from "../../shared/salesSummary.js";

after(() => pool.end());
const user = { role: "ADMIN", userId: 1 };
const input = { timeZone: "America/Mexico_City", limit: 5, offset: 0 };
const row = (id, extra = {}) => ({ id, folio: `VTA-${id}`, quote_id: id, quote_folio: `COT-${id}`,
  client_name: "\u00c1gil", contact_name: "Ana", contact_email: "ana@example.test", total: "1234.5", status: "GENERADA",
  created_at: new Date("2026-10-02T00:30:00Z"), user_id: 7, contact_id: 8, is_deleted_admin: 0,
  is_sent_to_client_portal: 1, is_deleted_portal: 0, ...extra });

function database(rows, items = []) {
  const calls = [];
  let commits = 0, rollbacks = 0, releases = 0;
  const connection = {
    async query(sql, params = []) {
      calls.push({ sql, params });
      if (/^(SET|START)/.test(sql)) return [[], []];
      if (sql.includes("FROM sale_items")) {
        const [ids, cursor, limit] = params;
        return [items.filter((item) => ids.map(String).includes(String(item.sale_id)) && item.id > cursor)
          .sort((a, b) => a.id - b.id).slice(0, limit), []];
      }
      let visible = rows.filter((sale) => sql.includes("s.contact_id = ?")
        ? sale.contact_id === params[0] && sale.is_sent_to_client_portal === 1 && sale.is_deleted_portal === 0
        : sale.is_deleted_admin === 0 && (!sql.includes("s.user_id = ?") || sale.user_id === params[0]));
      if (sql.includes("COUNT(*)")) return [[{ total: visible.length }], []];
      visible = visible.toSorted((a, b) => b.created_at - a.created_at || b.id - a.id);
      if (sql.includes("s.created_at < ?")) {
        const cursor = params.at(-4), id = params.at(-2);
        visible = visible.filter((sale) => sale.created_at < cursor || (+sale.created_at === +cursor && sale.id < id));
      }
      const limit = sql.includes("OFFSET") ? params.at(-2) : params.at(-1);
      const offset = sql.includes("OFFSET") ? params.at(-1) : 0;
      return [visible.slice(offset, offset + limit).map(({ user_id: _u, contact_id: _c,
        is_deleted_admin: _a, is_deleted_portal: _p, is_sent_to_client_portal: _s, ...sale }) => sale), []];
    },
    async commit() { commits++; }, async rollback() { rollbacks++; }, release() { releases++; }, destroy() {},
  };
  return { getConnection: async () => connection, calls, state: () => ({ commits, rollbacks, releases }) };
}

test("pure helper preserves empty-name edge, first two + remaining named products and exact normalization", () => {
  assert.equal(getSaleProductsSummary({ items: [] }), "Sin productos");
  assert.equal(getSaleProductsSummary({ items: [{ product: null }, { product: { name: "" } }] }), "");
  assert.equal(getSaleProductsSummary({ products_summary: "", items: [] }), "");
  assert.equal(getSaleProductsSummary({ items: ["A", "B", null, "C", "D"].map((name) => ({ product: { name } })) }), "A, B +2");
  assert.equal(normalizeSalesSearch("  Cotizaci\u00f3n \u00c1gil #2026!! "), "cotizacion agil 2026");
  assert.deepEqual(uniqueSaleFacetValues(["  \u00c1gil  ", "agil", "Zeta", "", "!!!", "Beta"]), ["\u00c1gil", "Beta", "Zeta"]);
});

test("request formatters equal legacy es-MX locale methods across money/date/timezone fixtures", () => {
  for (const timeZone of ["UTC", "America/Mexico_City", "Pacific/Auckland"]) {
    const formatter = createSaleFormatters(timeZone);
    for (const value of [0, null, "1234.5", -10.25]) assert.equal(formatter.money(value), formatSaleMoney(value));
    for (const value of [null, "2026-10-02T00:30:00Z", "2026-04-05T23:59:00Z"]) {
      assert.equal(formatter.date(value), formatSaleDate(value, timeZone));
    }
  }
});

test("search retains normalized joined fields, displayed money/date, summary-only products and portal lowercase differences", () => {
  const sale = { ...row(1), products_summary: "Licencia \u00c1gil, Servicio +1" };
  const formatter = createSaleFormatters(input.timeZone);
  for (const q of ["agil", "ana example test", formatter.money(sale.total), formatter.date(sale.created_at), "cot 1 agil", "servicio 1"]) {
    assert.equal(matchesSaleSummary(sale, { ...input, q }, false, formatter), true, q);
  }
  assert.equal(matchesSaleSummary(sale, { ...input, q: "third hidden product" }, false, formatter), false);
  assert.equal(matchesSaleSummary(sale, { ...input, q: "agil" }, true), false);
  assert.equal(matchesSaleSummary(sale, { ...input, q: "\u00c1GIL" }, true), true);
  assert.equal(matchesSaleSummary(sale, { ...input, q: "ana" }, true), false);
  assert.equal(matchesSaleSummary(sale, { ...input, filters: { client: "AGIL", status: "generada", folio: "vta 1" } }, false, formatter), true);
  assert.equal(matchesSaleSummary(sale, { ...input, filters: { client: "agi" } }, false, formatter), false);
});

test("unfiltered SQL page/count preserve role visibility, stable ties, narrow projection and bounded product names", async () => {
  const rows = [row(1), row(2, { user_id: 9 }), row(3, { is_deleted_admin: 1 }),
    row(4, { is_deleted_portal: 1 }), row(5, { is_sent_to_client_portal: 0 })];
  for (const [actor, expected] of [[user, [5, 4, 2, 1]], [{ role: "VENTAS", userId: 7 }, [5, 4, 1]],
    [{ role: "CONTACT_PORTAL", contactId: 8 }, [3, 2, 1]]]) {
    const db = database(rows, [{ id: 1, sale_id: 1, name: null }]);
    const result = await getSalesPage(actor, { ...input, limit: 100 }, "session", db);
    assert.deepEqual(result.rows.map((sale) => Number(sale.id)), expected);
    assert.equal(result.totalCount, expected.length);
    assert.equal(result.rows.find((sale) => sale.id === "1").products_summary, "");
    assert.equal(result.snapshotToken, null);
    assert.match(db.calls[3].sql, /ORDER BY s.created_at DESC, s.id DESC LIMIT \? OFFSET \?/);
    assert.doesNotMatch(db.calls[3].sql, /notes|description|contacts\s*\{/);
    assert.deepEqual(db.calls[2].params, salesScope(actor).params);
    assert.deepEqual(db.state(), { commits: 1, rollbacks: 0, releases: 1 });
  }
});

test("filtered search scans beyond the SQL batch then paginates matches without duplicate sale rows", async () => {
  const rows = Array.from({ length: 205 }, (_, i) => row(i + 1, { client_name: i < 5 ? "Target" : "Other" }));
  const items = rows.flatMap((sale) => [0, 1, 2].map((i) => ({ id: sale.id * 3 + i, sale_id: sale.id, name: `P${i}` })));
  const db = database(rows, items);
  const result = await getSalesPage(user, { ...input, q: "target", limit: 2, offset: 2 }, "session", db);
  assert.equal(result.totalCount, 5);
  assert.deepEqual(result.rows.map((sale) => sale.id), ["3", "2"]);
  assert.equal(result.rows[0].products_summary, "P0, P1 +1");
  assert.equal(db.calls.filter((call) => call.sql.includes("FROM sales s")).length, 3);
  for (const call of db.calls.filter((entry) => entry.sql.includes("FROM sale_items"))) {
    assert.ok(call.params[0].length <= 100); assert.equal(call.params[2], 500);
  }
});

test("large item collections remain bounded and count only truthy names", async () => {
  const db = database([row(1)], Array.from({ length: 1001 }, (_, i) => ({ id: i + 1, sale_id: 1, name: i === 1 ? null : `N${i}` })));
  const result = await getSalesPage(user, input, "session", db);
  assert.equal(result.rows[0].products_summary, "N0, N2 +998");
  assert.equal(db.calls.filter((call) => call.sql.includes("FROM sale_items")).length, 3);
});

test("facets cover scoped visible sales independently, first-wins normalized dedup and no product reads", async () => {
  const db = database([row(1, { client_name: "agil" }), row(2, { client_name: "  \u00c1gil  " }),
    row(3, { client_name: "Beta", folio: "", quote_folio: "COT-3" }), row(4, { is_deleted_admin: 1, client_name: "Hidden" })]);
  const result = await getSalesFacets(user, db);
  assert.deepEqual(result.clients, ["\u00c1gil", "Beta"]);
  assert.deepEqual(result.folios, ["COT-3", "VTA-1", "VTA-2"]);
  assert.equal(db.calls.some((call) => call.sql.includes("sale_items")), false);
});

test("export fingerprint detects changed contents, membership, timezone, scope and ordering with no partial response", async () => {
  const rows = [row(1), row(2)];
  const first = await getSalesPage(user, { ...input, exportSnapshot: true, limit: 1 }, "session", database(rows));
  const next = { ...input, exportSnapshot: true, snapshotToken: first.snapshotToken, limit: 1, offset: 1 };
  assert.equal((await getSalesPage(user, next, "session", database(rows))).rows[0].id, "1");
  for (const altered of [[row(1, { client_name: "Renamed" }), row(2)], [row(1)],
    [row(1, { created_at: new Date("2027-01-01Z") }), row(2)]]) {
    const db = database(altered);
    await assert.rejects(getSalesPage(user, next, "session", db), { extensions: { code: "SALES_EXPORT_CHANGED" } });
    assert.deepEqual(db.state(), { commits: 0, rollbacks: 1, releases: 1 });
  }
  await assert.rejects(getSalesPage(user, { ...next, timeZone: "UTC" }, "session", database(rows)), { extensions: { code: "SALES_EXPORT_CHANGED" } });
  await assert.rejects(getSalesPage(user, next, "replacement", database(rows)), { extensions: { code: "SALES_EXPORT_CHANGED" } });
});

test("invalid inputs and unsupported roles fail before obtaining a database connection", async () => {
  const db = { getConnection: () => assert.fail("Must not obtain a connection") };
  for (const invalid of [{ timeZone: "invalid" }, { limit: 101 }, { offset: -1 }, { snapshotToken: "bad" }]) {
    await assert.rejects(getSalesPage(user, { ...input, ...invalid }, "session", db), { extensions: { code: "BAD_USER_INPUT" } });
  }
  await assert.rejects(getSalesPage({ role: "SOPORTE" }, input, "session", db), { extensions: { code: "FORBIDDEN" } });
  await assert.rejects(getSalesPage({ role: "CONTACT_PORTAL" }, { ...input, filters: { client: "Agil" } }, "session", db), { extensions: { code: "BAD_USER_INPUT" } });
});

test("export-only batch size increases without changing UI limit and finite export bounds fail atomically", async () => {
  const rows = Array.from({ length: 1001 }, (_, i) => row(i + 1));
  const page = await getSalesPage(user, { ...input, exportSnapshot: true, limit: 1000 }, "session", database(rows));
  assert.equal(page.rows.length, 1000); assert.equal(page.totalCount, 1001);
  assert.match(page.snapshotToken, /^[a-f0-9]{64}$/);
  const oversized = database(Array.from({ length: 10001 }, (_, i) => row(i + 1)));
  await assert.rejects(getSalesPage(user, { ...input, exportSnapshot: true, limit: 1000 }, "session", oversized), { extensions: { code: "SALES_EXPORT_TOO_LARGE" } });
  assert.equal(oversized.state().rollbacks, 1);
});

test("additive summary schema validates and stays within existing query budgets", () => {
  const schema = buildSchema(readFileSync(new URL("../src/graphql/schema.graphql", import.meta.url), "utf8"));
  const document = parse(`query($input:SalesPageInput!){salesPage(input:$input){rows{id folio created_at total status quote_id quote_folio client_name contact_name products_summary}totalCount limit offset snapshotToken}}`);
  assert.deepEqual(validate(schema, document), []);
  assert.ok(assertQueryBudget({ schema, document, operation: getOperationAST(document), variables: { input } }).cost > 0);
  assert.equal(schema.getQueryType().getFields().sales.type.toString(), "[Sale!]!");
});
