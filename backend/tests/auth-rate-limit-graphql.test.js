import { after, before, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ApolloServer } from "@apollo/server";
import { createAuthAttemptLimiter } from "../src/security/authAttemptLimiter.js";
import { rateLimited } from "../src/errors/appErrors.js";

const login = mock.fn(async () => ({ token: "", csrf_token: "admin-csrf", expires_at: "2026-10-02T00:00:00.000Z", session_id: "admin-id" }));
const portalLogin = mock.fn(async () => ({ token: "", csrf_token: "portal-csrf", expires_at: "2026-10-02T00:00:00.000Z", session_id: "portal-id" }));
const register = mock.fn(async () => ({ id: "42" }));
const verify = mock.fn(({ password }) => password === "correct");
const grant = mock.fn(() => null);
const recovery = mock.fn(async () => true);
const reset = mock.fn(async () => true);
const change = mock.fn(async () => true);
mock.module("../src/modules/users/userActions.js", { namedExports: { loginAction: login, registerUserAction: register } });
mock.module("../src/modules/contacts/contactActions.js", { namedExports: { loginContactAction: portalLogin } });
mock.module("../src/modules/users/authorization.js", { namedExports: { verifyMasterPasswordAction: verify, createMasterGrantAction: grant } });
mock.module("../src/modules/users/portalPasswordActions.js", { namedExports: {
  requestPortalPasswordResetAction: recovery, resetPortalPasswordAction: reset, changePortalPasswordAction: change,
} });
const mutations = await import("../src/graphql/resolvers/mutation/auth.mutation.js");
const server = new ApolloServer({
  typeDefs: readFileSync(new URL("../src/graphql/schema.graphql", import.meta.url), "utf8"),
  resolvers: { Mutation: { ...mutations } },
});
let limiter;
const context = () => ({ clientIp: "192.0.2.1", authAttemptLimiter: limiter });
before(() => server.start());
after(() => server.stop());
beforeEach(() => {
  limiter = createAuthAttemptLimiter();
  for (const fn of [login, portalLogin, register, verify, grant, recovery, reset, change]) fn.mock.resetCalls();
});
async function execute(query, variables = {}, contextValue = context()) {
  const response = await server.executeOperation({ query, variables }, { contextValue });
  assert.equal(response.body.kind, "single");
  return response.body.singleResult;
}

test("GraphQL aliases charge every password attempt, including variable arguments", async () => {
  const fields = Array.from({ length: 11 }, (_, i) => `a${i}: verifyMasterPassword(password: $password)`).join("\n");
  const result = await execute(`mutation Bulk($password: String!) { ${fields} }`, { password: "wrong" });
  assert.equal(verify.mock.callCount(), 10);
  assert.equal(result.errors[0].extensions.code, "RATE_LIMITED");
  assert.ok(result.errors[0].extensions.details.retryAfterSeconds > 0);
  assert.deepEqual(result.errors[0].path, ["a10"]);
});

test("shared master budget cannot be bypassed using the older boolean endpoint", async () => {
  for (let i = 0; i < 10; i += 1) {
    const result = await execute("mutation { createMasterGrant(password: \"wrong\") { token } }");
    assert.equal(result.errors, undefined);
  }
  const result = await execute("mutation { verifyMasterPassword(password: \"wrong\") }");
  assert.equal(result.errors[0].extensions.code, "RATE_LIMITED");
  assert.equal(verify.mock.callCount(), 0);
  assert.equal(grant.mock.callCount(), 10);
});

test("fragments, merged fields and skipped fields count actual executions only", async () => {
  const result = await execute(`mutation($skip: Boolean!) {
    ...Check ...Check
    ignored: verifyMasterPassword(password: "wrong") @skip(if: $skip)
  } fragment Check on Mutation { checked: verifyMasterPassword(password: "correct") }`, { skip: true });
  assert.deepEqual({ ...result.data }, { checked: true });
  assert.equal(verify.mock.callCount(), 1);
  for (let i = 0; i < 9; i += 1) {
    assert.equal((await execute('mutation { verifyMasterPassword(password: "correct") }')).errors, undefined);
  }
  assert.equal((await execute('mutation { verifyMasterPassword(password: "correct") }')).errors[0].extensions.code, "RATE_LIMITED");
});

test("login returns session metadata without bearer credentials below limits", async () => {
  const result = await execute(`mutation {
    login(input: { email: "Admin@Example.test", password: "password" }) { token csrf_token expires_at session_id }
    loginContact(email: "portal@example.test", password: "password") { token csrf_token expires_at session_id }
    requestPortalPasswordReset(email: "unknown@example.test")
  }`);
  assert.equal(result.errors, undefined);
  assert.equal(result.data.login.token, "");
  assert.equal(result.data.loginContact.token, "");
  assert.equal(result.data.login.csrf_token, "admin-csrf");
  assert.equal(result.data.loginContact.session_id, "portal-id");
  assert.equal(result.data.requestPortalPasswordReset, true);
  assert.deepEqual({ ...login.mock.calls[0].arguments[0] }, { email: "Admin@Example.test", password: "password" });
});

test("recovery requests stop before email work, while ordinary queries still work", async () => {
  for (let i = 0; i < 3; i += 1) await execute('mutation { requestPortalPasswordReset(email: "user@example.test") }');
  const result = await execute('mutation { requestPortalPasswordReset(email: " USER@EXAMPLE.TEST ") }');
  assert.equal(result.errors[0].extensions.code, "RATE_LIMITED");
  assert.equal(recovery.mock.callCount(), 3);
  assert.equal((await execute("query { __typename }")).data.__typename, "Query");
});

test("every sensitive resolver rejects before calling the action when throttled", async () => {
  const args = { input: { email: "user@example.test" }, email: "user@example.test", password: "password",
    token: "reset-token", contactId: "7", currentPassword: "old", newPassword: "new" };
  const ctx = { clientIp: "192.0.2.1", authAttemptLimiter: { consume() { throw rateLimited(20); } } };
  for (const resolver of Object.values(mutations)) {
    await assert.rejects(() => resolver(null, args, ctx), (error) => error.extensions.code === "RATE_LIMITED");
  }
  for (const fn of [login, portalLogin, register, verify, grant, recovery, reset, change]) assert.equal(fn.mock.callCount(), 0);
});
