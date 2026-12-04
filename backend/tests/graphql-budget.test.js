import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { buildSchema, getOperationAST, graphql, parse, validate } from "graphql";
import { ApolloServer } from "@apollo/server";
import { assertQueryBudget, graphqlDocumentGuard, installResultBudgets, queryBudgetPlugin, queryLimits } from "../src/graphql/queryBudget.js";

const schema = buildSchema(readFileSync(new URL("../src/graphql/schema.graphql", import.meta.url), "utf8"));
const saleFields = "id folio created_at total status email_sent_at is_sent_to_client_portal portal_sent_at notes quote { id folio } client { id business_name rfc address contacts { id full_name email has_portal_access } } contact { id full_name email phone position_title has_portal_access } user { full_name email } items { id quantity base_unit_price unit_price discount total product { id folio name category description users_count } }";
function check(source, variables, limits) {
  const document = parse(source);
  assert.deepEqual(validate(schema, document), [], "Budget fixtures must be valid GraphQL operations");
  return assertQueryBudget({ schema, document, operation: getOperationAST(document), variables, limits });
}
const costError = { extensions: { code: "QUERY_COST_LIMIT", http: { status: 400 } } };
const inputError = { extensions: { code: "QUERY_INPUT_LIMIT", http: { status: 400 } } };
test("normal list/detail operations remain within the budget", () => {
  for (const query of [
    "{ clients { id business_name email1 contacts { id full_name email } } }",
    "{ quotes { id folio status client { id business_name } contact { id full_name email } items { id quantity product { id name category } } } }",
    '{ quote(id:"1") { id items { id product { id price_history { id price } } } } }',
    '{ generateQuotePdf(quote_id:"1") }',
    `{ sales { ${saleFields} } }`,
  ]) assert.ok(check(query).cost > 0);
});
test("cost control includes aliases, fragments, nesting and coerced variables", () => {
  assert.throws(() => check("{ a:clients { id } b:clients { id } }", {}, { maxCost: 9000 }), costError);
  assert.throws(() => check("{ clients { ...Deep } } fragment Deep on Client { contacts { active_services { client { contacts { active_services { product { id } } } } } } }"), costError);
  assert.ok(check("query($n:Int=10){clients(limit:$n){id}}", {}, { maxCost: 15 }).cost <= 15);
  assert.throws(() => check("query($n:Int!){clients(limit:$n){id}}", { n: 100 }, { maxCost: 15 }), costError);
  assert.throws(() => check('{ a:generateQuotePdf(quote_id:"1") b:generateQuotePdf(quote_id:"2") }'), costError);
});
test("literal and variable bulk inputs are rejected before execution", () => {
  const input = { business_name: "Client" };
  assert.throws(() => check("mutation($rows:[CreateClientInput!]!){bulkCreateClients(inputs:$rows){id}}", { rows: [input, input] }, { maxInputItems: 1 }), inputError);
  assert.throws(() => check('mutation{bulkCreateClients(inputs:[{business_name:"A"},{business_name:"B"}]){id}}', {}, { maxInputItems: 1 }), inputError);
  assert.throws(() => queryLimits({ maxCost: NaN }), /Invalid/);
  assert.throws(() => check("mutation($rows:[CreateClientInput!]!){bulkCreateClients(inputs:$rows){id}}", { rows: [{}, {}] }, { maxInputItems: 1 }), inputError);
  let nested = {};
  for (let i = 0; i < 40; i++) nested = { child: nested };
  assert.throws(() => check("mutation($rows:[CreateClientInput!]!){bulkCreateClients(inputs:$rows){id}}", { rows: [nested] }), inputError);
  assert.throws(() => check("mutation($rows:[CreateClientInput!]!){bulkCreateClients(inputs:$rows){id}}", { rows: Array.from({ length: 100 }, () => ({})) }), /business_name/);
});
test("heavy operation limits follow active merged GraphQL response fields", () => {
  assert.ok(check('{ generateQuotePdf(quote_id:"1") other:generateQuotePdf(quote_id:"2") @skip(if:true) }'));
  assert.ok(check('query($active:Boolean!){ generateQuotePdf(quote_id:"1") other:generateQuotePdf(quote_id:"2") @include(if:$active) }', { active: false }));
  assert.ok(check('{ generateQuotePdf(quote_id:"1") ...Pdf } fragment Pdf on Query { generateQuotePdf(quote_id:"1") }'));
  assert.throws(() => check('query($active:Boolean!){ generateQuotePdf(quote_id:"1") other:generateQuotePdf(quote_id:"2") @include(if:$active) }', { active: true }), costError);
});
test("matching fragments have the same execution cost while distinct aliases remain charged", () => {
  const fragment = `fragment SaleFields on Sale { ${saleFields} }`;
  const single = check(`{sales{...SaleFields}} ${fragment}`);
  const repeated = check(`{sales{...SaleFields ...SaleFields}} ${fragment}`);
  assert.equal(repeated.cost, single.cost);
  assert.ok(check("{clients(limit:10){a:id b:id}}").cost > check("{clients(limit:10){id}}").cost);
});
test("aliases and structural limits cannot inflate otherwise cheap queries", () => {
  const code = costError;
  assert.throws(() => check(`{ ${"x".repeat(129)}:me { id } }`), code);
  assert.throws(() => check("{ a:me { id } b:me { id } }", {}, { maxRootFields: 1 }), code);
  assert.throws(() => check("{ me { id email full_name } }", {}, { maxSelections: 3 }), code);
});
test("async oversized lists propagate typed errors rather than unhandled rejections or truncation", async () => {
  const isolatedSchema = buildSchema("type Query { rows:[String!]! }");
  installResultBudgets(isolatedSchema, { maxListItems: 2 });
  const result = await graphql({ schema: isolatedSchema, source: "{rows}", rootValue: { rows: async () => ["a", "b", "c"] }, contextValue: {} });
  assert.equal(result.data, null);
  assert.equal(result.errors[0].extensions.code, "QUERY_RESULT_LIMIT");
});
test("Apollo checks cost before resolvers and aggregates response bytes", async () => {
  let calls = 0;
  const server = new ApolloServer({ typeDefs: "type Query { a:String b:String }", resolvers: {
    Query: { a: () => { calls++; return "a".repeat(70); }, b: () => "b".repeat(70) },
  }, plugins: [queryBudgetPlugin({ maxCost: 2, maxResponseBytes: 130 })] });
  try {
    const blocked = await server.executeOperation({ query: "{ x:a y:a z:a }" });
    assert.equal(blocked.body.singleResult.errors[0].extensions.code, "QUERY_COST_LIMIT");
    assert.equal(blocked.http.status, 400);
    assert.equal(calls, 0);
    const oversized = await server.executeOperation({ query: "{a b}" });
    assert.equal(oversized.body.singleResult.errors[0].extensions.code, "QUERY_RESULT_LIMIT");
    assert.equal(oversized.body.singleResult.data, undefined);
  } finally { await server.stop(); }
});
test("HTTP document guard rejects oversized malformed source before Apollo and accepts exact boundaries", () => {
  const limit = queryLimits().maxQueryBytes;
  const guard = graphqlDocumentGuard();
  let continued = 0;
  const next = () => continued++;
  const response = { status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
  for (const method of ["GET", "POST"]) {
    const source = `${" ".repeat(limit)}{`;
    const request = method === "GET" ? { method, query: { query: source } } : { method, body: { query: source } };
    guard(request, response, next);
    assert.equal(response.code, 413);
    assert.equal(response.body.errors[0].extensions.code, "QUERY_COST_LIMIT");
  }
  assert.equal(continued, 0);
  guard({ method: "POST", body: { query: " ".repeat(limit) } }, response, next);
  guard({ method: "GET", query: { query: null } }, response, next);
  assert.equal(continued, 2);
});
test("Apollo rejects oversized direct operations and enforces execution field counts", async () => {
  let calls = 0;
  const server = new ApolloServer({ typeDefs: "type Query { a:String }", resolvers: {
    Query: { a: () => { calls++; return "ok"; } },
  }, plugins: [queryBudgetPlugin({ maxQueryBytes: 100, maxResolvedFields: 2 })] });
  try {
    const tooLong = await server.executeOperation({ query: `${" ".repeat(101)}{a}` });
    assert.equal(tooLong.body.singleResult.errors[0].extensions.code, "QUERY_COST_LIMIT");
    assert.equal(tooLong.http.status, 413);
    assert.equal(calls, 0);
    const fields = await server.executeOperation({ query: "{x:a y:a z:a}" });
    assert.equal(fields.body.singleResult.errors[0].extensions.code, "QUERY_RESULT_LIMIT");
    assert.equal(calls, 2);
    assert.equal(fields.body.singleResult.data, undefined);
  } finally { await server.stop(); }
});
test("object-list completion is rejected once before expanding nullable aliases or meta fields", async () => {
  let childCalls = 0;
  const server = new ApolloServer({ typeDefs: "type Row { text:String } type Query { rows:[Row] }", resolvers: {
    Query: { rows: () => Array.from({ length: 5 }, () => ({ text: "value" })) },
    Row: { text: () => { childCalls++; return "value"; } },
  }, plugins: [queryBudgetPlugin({ maxResolvedFields: 10 })] });
  try {
    for (const query of ["{rows{a:text b:text c:text}}", "{rows{a:__typename b:__typename c:__typename}}"]) {
      const result = await server.executeOperation({ query });
      assert.equal(result.body.singleResult.errors.length, 1);
      assert.equal(result.body.singleResult.errors[0].extensions.code, "QUERY_RESULT_LIMIT");
      assert.equal(result.body.singleResult.data, undefined);
      assert.equal(childCalls, 0);
    }
  } finally { await server.stop(); }
});
test("meta-field keys and values consume the response budget before list completion", async () => {
  const server = new ApolloServer({ typeDefs: "type Row { text:String } type Query { rows:[Row] }", resolvers: {
    Query: { rows: () => Array.from({ length: 5 }, () => ({})) },
  }, plugins: [queryBudgetPlugin({ maxResponseBytes: 70 })] });
  try {
    const result = await server.executeOperation({ query: "{rows{a:__typename b:__typename}}" });
    assert.equal(result.body.singleResult.errors.length, 1);
    assert.equal(result.body.singleResult.errors[0].extensions.code, "QUERY_RESULT_LIMIT");
    assert.equal(result.body.singleResult.data, undefined);
  } finally { await server.stop(); }
});
test("invalid coerced variables are client errors before any resolver executes", async () => {
  let calls = 0;
  const server = new ApolloServer({ typeDefs: "input RowInput { name:String! } type Query { rows(n:Int):[String] } type Mutation { save(row:RowInput!):Boolean }", resolvers: {
    Query: { rows: () => { calls++; return []; } },
    Mutation: { save: () => { calls++; return true; } },
  }, plugins: [queryBudgetPlugin()] });
  try {
    for (const request of [
      { query: "query($n:Int!){rows(n:$n)}", variables: { n: "invalid" } },
      { query: "query($n:Int!){rows(n:$n)}", variables: {} },
      { query: "mutation($row:RowInput!){save(row:$row)}", variables: { row: {} } },
    ]) {
      const result = await server.executeOperation(request);
      assert.equal(result.http.status, 400);
      assert.equal(result.body.singleResult.errors[0].extensions.code, "BAD_USER_INPUT");
      assert.equal(calls, 0);
    }
  } finally { await server.stop(); }
});
test("hash-only persisted queries use the resolved document size limit", async () => {
  const source = `${" ".repeat(101)}{a}`;
  const hash = createHash("sha256").update(source).digest("hex");
  const entries = new Map([[`apq:${hash}`, source]]);
  const cache = { async get(key) { return entries.get(key); },
    async set(key, value) { entries.set(key, value); }, async delete(key) { return entries.delete(key); } };
  let calls = 0;
  const server = new ApolloServer({ typeDefs: "type Query { a:String }", resolvers: {
    Query: { a: () => { calls++; return "ok"; } },
  }, persistedQueries: { cache }, plugins: [queryBudgetPlugin({ maxQueryBytes: 100 })] });
  try {
    const result = await server.executeOperation({ extensions: { persistedQuery: { version: 1, sha256Hash: hash } } });
    assert.equal(result.http.status, 413);
    assert.equal(result.body.singleResult.errors[0].extensions.code, "QUERY_COST_LIMIT");
    assert.equal(calls, 0);
  } finally { await server.stop(); }
});
