// Run explicitly: node --experimental-test-module-mocks --test backend/tests/auth-hardening.test.js
import { beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildSchema, graphql } from "graphql";
import jwt from "jsonwebtoken";

const env = {
  JWT_SECRET: "isolated-auth-test-secret", JWT_EXPIRES_IN: "7d",
  MASTER_PASSWORD: "test-master-password", NODE_ENV: "production",
  CORS_ORIGIN: "https://portal.example.test", LOG_LEVEL: "error",
};
const query = mock.fn(() => { throw new Error("Unexpected database access"); });
const connection = {
  query,
  beginTransaction: async () => {},
  commit: async () => {},
  rollback: async () => {},
  release() {},
};
const sendEmail = mock.fn(async () => ({}));
const hashPassword = mock.fn(async (password) => `hashed:${password}`);
const comparePassword = mock.fn(async (password, hash) => hash === `hashed:${password}`);

// Replace infrastructure BEFORE importing any application module. No pool or SMTP is created.
mock.module("../src/config/env.js", { namedExports: { env } });
mock.module("../src/config/db.js", { namedExports: { pool: { query, getConnection: async () => connection } } });
mock.module("../src/utils/email.js", { namedExports: { sendEmail } });
mock.module("../src/utils/password.js", { namedExports: { hashPassword, comparePassword } });
mock.module("../src/security/authAttemptLimiter.js", { namedExports: { authAttemptLimiter: { consume: async () => {} } } });

const { signToken, verifyToken, signPurposeToken, verifyPurposeToken } = await import("../src/utils/jwt.js");
const { createMasterGrantAction, MASTER_GRANT_PURPOSE } = await import("../src/modules/users/authorization.js");
const { loginAction, registerUserAction, createRoleAction, deleteRoleAction } = await import("../src/modules/users/userActions.js");
const portal = await import("../src/modules/users/portalPasswordActions.js");
const contacts = await import("../src/modules/contacts/contactActions.js");
const { replacePortalPassword } = await import("../src/repositories/contact.repository.js");
const { createAuthMiddleware } = await import("../src/middlewares/auth.middleware.js");
const { subscribeSessionRevocations } = await import("../src/security/sessionStore.js");
const { default: resolvers } = await import("../src/graphql/resolvers/index.js");
const schema = buildSchema(readFileSync(new URL("../src/graphql/schema.graphql", import.meta.url), "utf8"));

const registration = {
  full_name: "Test User", email: "user@example.test", telefono: " 5551234567 ",
  password: "Strong!Pass9", role_name: " ventas ",
};
const contact = {
  id: 7, email: "contact@example.test", full_name: "Test Contact",
  is_active: 1, has_portal_access: 1, portal_password_hash: "hashed:old-password",
};
const forbidden = (error) => error.extensions?.code === "FORBIDDEN";
const grant = () => createMasterGrantAction({ password: env.MASTER_PASSWORD }).token;

beforeEach(() => {
  query.mock.resetCalls();
  query.mock.mockImplementation(() => { throw new Error("Unexpected database access"); });
  sendEmail.mock.resetCalls();
  hashPassword.mock.resetCalls();
  comparePassword.mock.resetCalls();
  env.NODE_ENV = "production";
  env.CORS_ORIGIN = "https://portal.example.test";
});

test("both login actions issue cookie sessions, not bearer JWT credentials", async () => {
  const calls = [];
  const ctx = { req: { headers: {} }, res: {}, sessionService: { issue: async (...args) => { calls.push(args); return { token: "", csrf_token: "csrf", expires_at: "expiry", session_id: "id" }; } } };
  query.mock.mockImplementation(async () => [[{ id: 1, password_hash: "hashed:old-password", role_name: "ADMIN" }]]);
  assert.equal((await loginAction({ email: "admin@example.test", password: "old-password" }, ctx)).token, "");
  assert.deepEqual(calls[0], ["admin", 1, "hashed:old-password", ctx.res, ctx.req]);
  query.mock.mockImplementation(async () => [[contact]]);
  assert.equal((await contacts.loginContactAction({ email: contact.email, password: "old-password" }, ctx)).token, "");
  assert.deepEqual(calls[1], ["portal", 7, "hashed:old-password", ctx.res, ctx.req]);
  await assert.rejects(loginAction({ email: "admin@example.test", password: "wrong" }, ctx));
  assert.equal(calls.length, 2);
});

test("master password grants last exactly 15 minutes and cannot authenticate sessions", () => {
  assert.equal(createMasterGrantAction({ password: "wrong" }), null);
  const result = createMasterGrantAction({ password: env.MASTER_PASSWORD });
  const payload = verifyPurposeToken(result.token, MASTER_GRANT_PURPOSE);
  assert.equal(payload.exp - payload.iat, 900);
  assert.equal(result.expiresAt, payload.exp * 1000);
  assert.throws(() => verifyToken(result.token));
  assert.throws(() => verifyPurposeToken(result.token, portal.PORTAL_RESET_PURPOSE));
  assert.equal(query.mock.callCount(), 0);
});

test("purpose-token utility rejects cross-purpose tokens and unsupported algorithms", () => {
  assert.equal(verifyToken(signToken({ userId: 1, role: "ADMIN" })).role, "ADMIN");
  assert.throws(() => verifyToken(signToken({ userId: 1, role: "ADMIN", purpose: "reset" })));
  assert.throws(() => verifyToken(jwt.sign({ userId: 1, role: "ADMIN" }, env.JWT_SECRET, { algorithm: "HS384" })));
});

test("unauthorized user and role actions fail before touching the pool or hashing", async () => {
  const invalidAuthorizations = [
    undefined, {}, { user: { userId: 2, role: "VENTAS" } },
    { user: { contactId: 7, role: "CONTACT_PORTAL" } },
    { user: { userId: 1, role: "ADMIN", purpose: "reset" } },
    { masterGrant: "forged" },
    { masterGrant: signToken({ userId: 1, role: "ADMIN" }) },
    { masterGrant: signPurposeToken({}, portal.PORTAL_RESET_PURPOSE, "15m") },
    { masterGrant: signPurposeToken({ iat: Math.floor(Date.now() / 1000) - 900 }, MASTER_GRANT_PURPOSE, "15m") },
  ];
  for (const authorization of invalidAuthorizations) {
    await assert.rejects(registerUserAction(registration, authorization), forbidden);
    await assert.rejects(createRoleAction({ name: "VENTAS" }, authorization), forbidden);
    await assert.rejects(deleteRoleAction({ id: 4 }, authorization), forbidden);
  }
  assert.equal(query.mock.callCount(), 0);
  assert.equal(hashPassword.mock.callCount(), 0);
});

for (const existingUser of [false, true]) {
  test(`registration preserves role normalization and ${existingUser ? "replacement" : "creation"} semantics`, async () => {
    query.mock.mockImplementation(async (sql) => {
      if (sql.startsWith("SELECT id, name FROM roles")) return [[{ id: 4, name: "VENTAS" }]];
      if (sql.startsWith("SELECT id FROM users")) return [existingUser ? [{ id: 12 }] : []];
      return [{ insertId: 12, affectedRows: 1 }];
    });
    const result = await registerUserAction(registration, { masterGrant: grant() });
    assert.equal(result.id, 12);
    assert.equal(result.telefono, "5551234567");
    assert.deepEqual(result.role, { id: 4, name: "VENTAS" });
    assert.deepEqual(query.mock.calls[0].arguments[1], ["VENTAS"]);
    const [sql, params] = query.mock.calls.find((call) => /(?:UPDATE|INSERT INTO) users/.test(call.arguments[0])).arguments;
    assert.match(sql, existingUser ? /UPDATE users/ : /INSERT INTO users/);
    assert.deepEqual(params, [registration.full_name, registration.email, "5551234567", "hashed:Strong!Pass9", existingUser ? 12 : 4]);
  });
}

test("master grants and admin sessions retain role creation/deletion behavior", async () => {
  query.mock.mockImplementation(async () => [{ insertId: 5, affectedRows: 1 }]);
  assert.deepEqual(await createRoleAction({ name: " support " }, { masterGrant: grant() }), { id: 5, name: "SUPPORT" });
  assert.equal(await deleteRoleAction({ id: "5" }, { user: { userId: 1, role: "ADMIN" } }), true);
  assert.deepEqual(query.mock.calls[0].arguments[1], ["SUPPORT"]);
  assert.deepEqual(query.mock.calls[1].arguments[1], ["5"]);
});

test("top-level resolver aggregate exposes only schema fields, including createMasterGrant", async () => {
  for (const [typeName, fields] of Object.entries(resolvers)) {
    const type = schema.getType(typeName);
    assert.ok(type, `Unexpected resolver type: ${typeName}`);
    if (!type.getFields) continue;
    for (const field of Object.keys(fields)) assert.ok(type.getFields()[field], `Unexpected helper: ${typeName}.${field}`);
  }
  const result = await graphql({
    schema,
    source: "mutation($password: String!) { createMasterGrant(password: $password) { token expiresAt } }",
    variableValues: { password: env.MASTER_PASSWORD },
    rootValue: { createMasterGrant: (args) => resolvers.Mutation.createMasterGrant(null, args) },
  });
  assert.equal(result.errors, undefined);
  assert.ok(result.data.createMasterGrant.token);
  assert.equal(query.mock.callCount(), 0);
  assert.equal(contacts.resetPortalPasswordAction, portal.resetPortalPasswordAction);
  assert.equal(contacts.changePortalPasswordAction, portal.changePortalPasswordAction);
});

test("resolvers forward authorization and deny direct calls before accessing the pool", async () => {
  for (const [name, input] of [
    ["registerUser", { input: registration }], ["createRole", { name: "ADMIN" }],
    ["deleteRole", { id: 1 }], ["changePortalPassword", { contactId: 7, currentPassword: "old-password", newPassword: "new-password" }],
  ]) await assert.rejects(async () => resolvers.Mutation[name](null, input, {}), forbidden);
  assert.equal(query.mock.callCount(), 0);
  query.mock.mockImplementation(async () => [{ insertId: 5 }]);
  assert.equal((await resolvers.Mutation.createRole(null, { name: "ventas", masterGrant: grant() }, {})).name, "VENTAS");
});

test("middleware rejects purpose tokens and malformed identities without querying contacts", async () => {
  for (const decoded of [null, {}, { userId: 1 }, { role: "ADMIN" }, { role: "CONTACT_PORTAL" },
    { userId: 1, role: "ADMIN", purpose: "reset" }, { contactId: 7, purpose: "portal_password_reset" }]) {
    const req = { headers: { authorization: "Bearer token" } };
    let nextCalls = 0;
    await createAuthMiddleware({ verifyTokenFn: () => decoded })(req, {}, () => nextCalls++);
    assert.equal(req.user, null);
    assert.equal(nextCalls, 1);
  }
  assert.equal(query.mock.callCount(), 0);
});

test("middleware rejects legacy bearer JWTs even for active portal contacts", async () => {
  for (const row of [contact, { ...contact, is_active: 0 }, { ...contact, has_portal_access: 0 }, null]) {
    query.mock.mockImplementation(async () => [row ? [row] : []]);
    const user = { contactId: 7, role: "CONTACT_PORTAL" };
    const req = { headers: { authorization: `Bearer ${signToken(user)}` } };
    await createAuthMiddleware()(req, {}, () => {});
    assert.equal(req.user, null);
  }
  assert.equal(query.mock.callCount(), 0);
});

async function issueReset(row = contact) {
  query.mock.mockImplementation(async () => [[row]]);
  await portal.requestPortalPasswordResetAction({ email: row.email });
  const message = sendEmail.mock.calls.at(-1).arguments[2];
  return new URL(message.match(/https?:\/\/\S+/)[0]);
}

test("reset emails use configured origin with a real 15-minute, credential-bound token", async () => {
  const url = await issueReset();
  assert.equal(url.origin, "https://portal.example.test");
  assert.equal(url.pathname, "/portal/reset-password");
  const token = url.searchParams.get("token");
  const payload = verifyPurposeToken(token, portal.PORTAL_RESET_PURPOSE);
  assert.equal(payload.exp - payload.iat, 900);
  assert.equal(payload.contactId, 7);
  assert.match(payload.credentialVersion, /^[a-f0-9]{64}$/);
  assert.ok(!JSON.stringify(payload).includes(contact.portal_password_hash));
  assert.throws(() => verifyToken(token));
});

test("reset does not email unknown, inactive, or revoked contacts", async () => {
  for (const rows of [[], [{ ...contact, is_active: 0 }], [{ ...contact, has_portal_access: 0 }]]) {
    query.mock.mockImplementation(async () => [rows]);
    assert.equal(await portal.requestPortalPasswordResetAction({ email: contact.email }), true);
  }
  assert.equal(sendEmail.mock.callCount(), 0);
});

test("production reset URLs reject localhost, insecure protocols, and embedded credentials", async () => {
  for (const origin of ["http://localhost:5173", "https://localhost", "https://127.0.0.1", "https://[::1]", "http://portal.example.test", "ftp://portal.example.test", "https://user:pass@portal.example.test"]) {
    env.CORS_ORIGIN = origin;
    await assert.rejects(issueReset());
  }
  assert.equal(sendEmail.mock.callCount(), 0);
  env.NODE_ENV = "development";
  env.CORS_ORIGIN = "http://localhost:5173";
  assert.equal((await issueReset()).origin, env.CORS_ORIGIN);
});

test("reset rejects expired, forged, session, and wrong-purpose tokens before database access", async () => {
  for (const token of ["forged", signToken({ contactId: 7 }), grant(),
    signPurposeToken({ contactId: 7, credentialVersion: "abc", iat: Math.floor(Date.now() / 1000) - 900 }, portal.PORTAL_RESET_PURPOSE, "15m")]) {
    await assert.rejects(portal.resetPortalPasswordAction({ token, newPassword: "new-password" }), /enlace/);
  }
  assert.equal(query.mock.callCount(), 0);
});

test("concurrent reset requests can only replace the expected hash once; replay fails", async () => {
  const token = (await issueReset()).searchParams.get("token");
  let currentHash = contact.portal_password_hash;
  query.mock.mockImplementation(async (sql, params) => {
    if (sql.startsWith("SELECT")) return [[{ ...contact, portal_password_hash: currentHash }]];
    if (sql.startsWith("UPDATE auth_sessions")) return [{ affectedRows: 1 }];
    const [nextHash, id, expectedHash] = params;
    assert.equal(id, 7);
    const affectedRows = currentHash === expectedHash ? 1 : 0;
    if (affectedRows) currentHash = nextHash;
    return [{ affectedRows }];
  });
  const attempts = await Promise.allSettled([
    portal.resetPortalPasswordAction({ token, newPassword: "new-password-a" }),
    portal.resetPortalPasswordAction({ token, newPassword: "new-password-b" }),
  ]);
  assert.equal(attempts.filter(({ status }) => status === "fulfilled").length, 1);
  assert.equal(attempts.filter(({ status }) => status === "rejected").length, 1);
  await assert.rejects(portal.resetPortalPasswordAction({ token, newPassword: "another-password" }), /enlace/);
});

test("credential changes, removed contacts, and revoked access invalidate existing reset links", async () => {
  const token = (await issueReset()).searchParams.get("token");
  for (const row of [null, { ...contact, portal_password_hash: "changed" }, { ...contact, is_active: 0 }, { ...contact, has_portal_access: 0 }]) {
    query.mock.mockImplementation(async () => [row ? [row] : []]);
    await assert.rejects(portal.resetPortalPasswordAction({ token, newPassword: "new-password" }), /enlace/);
  }
  assert.equal(hashPassword.mock.callCount(), 0);
});

test("password changes require the owning portal session before any lookup", async () => {
  for (const user of [undefined, { userId: 1, role: "ADMIN" }, { contactId: 8, role: "CONTACT_PORTAL" }, { contactId: 7, role: "CONTACT_PORTAL", purpose: "reset" }]) {
    await assert.rejects(portal.changePortalPasswordAction({ contactId: 7, newPassword: "new-password" }, user), forbidden);
  }
  assert.equal(query.mock.callCount(), 0);
  const user = { contactId: "7", role: "CONTACT_PORTAL" };
  query.mock.mockImplementation(async (sql) => sql.startsWith("SELECT") ? [[contact]] : [{ affectedRows: 1 }]);
  await assert.rejects(portal.changePortalPasswordAction({ contactId: 7, currentPassword: "wrong", newPassword: "new-password" }, user), /actual/);
  assert.equal(hashPassword.mock.callCount(), 0);
  assert.equal(await resolvers.Mutation.changePortalPassword(null, { contactId: 7, currentPassword: "old-password", newPassword: "new-password" }, { user }), true);
});

test("password replacement uses case-sensitive null-safe CAS and checks active portal access", async () => {
  for (const affectedRows of [0, 1]) {
    const runner = { query: async (sql, params) => {
      if (sql.startsWith("UPDATE auth_sessions")) {
        assert.deepEqual(params, ["portal", 7]);
        return [{ affectedRows: 1 }];
      }
      assert.match(sql, /BINARY portal_password_hash <=> \?/);
      assert.match(sql, /is_active = 1 AND has_portal_access = 1/);
      assert.deepEqual(params, ["new-hash", 7, null]);
      return [{ affectedRows }];
    } };
    assert.equal(await replacePortalPassword(7, null, "new-hash", runner), affectedRows === 1);
  }
  assert.equal(query.mock.callCount(), 0);
});

test("contact welcome email uses configured portal URL and rejects invalid production URLs", async () => {
  env.NODE_ENV = "production";
  env.PORTAL_URL = "https://custom-portal.example.test";
  query.mock.mockImplementation(async (sql) => {
    if (sql.startsWith("UPDATE client_contacts")) return [{ affectedRows: 1 }];
    if (sql.startsWith("UPDATE auth_sessions")) return [{ affectedRows: 1 }];
    if (sql.startsWith("SELECT")) return [[contact]];
    throw new Error(`Unexpected query: ${sql}`);
  });

  await contacts.updateContactAction(contact.id, { portal_password: "temp-pass-123" });
  assert.equal(sendEmail.mock.callCount(), 1);
  const [to, subject, text, html] = sendEmail.mock.calls[0].arguments;
  assert.equal(to, contact.email);
  assert.match(subject, /Bienvenido a Business Control/);
  assert.match(text, /https:\/\/custom-portal\.example\.test\/portal\/login/);
  assert.match(html, /https:\/\/custom-portal\.example\.test\/portal\/login/);
  assert.doesNotMatch(text, /localhost:5173/);
  assert.doesNotMatch(html, /localhost:5173/);

  // Rejects invalid portal URL in production
  env.PORTAL_URL = "http://localhost:5173";
  sendEmail.mock.resetCalls();
  await assert.rejects(
    contacts.updateContactAction(contact.id, { portal_password: "temp-pass-456" }),
    /URL del portal no es valida/,
  );
  assert.equal(sendEmail.mock.callCount(), 0);

  // Fallback to CORS_ORIGIN
  env.PORTAL_URL = "";
  env.CORS_ORIGIN = "https://cors-portal.example.test";
  sendEmail.mock.resetCalls();
  await contacts.updateContactAction(contact.id, { portal_password: "temp-pass-789" });
  assert.equal(sendEmail.mock.callCount(), 1);
  assert.match(sendEmail.mock.calls[0].arguments[2], /https:\/\/cors-portal\.example\.test\/portal\/login/);

  // Cleanup env
  env.PORTAL_URL = "";
  env.NODE_ENV = "development";
  env.CORS_ORIGIN = "http://localhost:5173";
});

for (const committed of [true, false]) {
  test(`contact outbox transaction ${committed ? "publishes revocation after commit" : "never publishes if commit fails"}`, async () => {
    const events = [];
    const originalCommit = connection.commit;
    connection.commit = async () => { events.push("commit"); if (!committed) throw new Error("commit failed"); };
    query.mock.mockImplementation(async (sql) => {
      if (sql.startsWith("SELECT")) return [[contact]];
      if (sql.startsWith("UPDATE auth_sessions")) events.push("revoke");
      return [{ affectedRows: 1 }];
    });
    sendEmail.mock.mockImplementation(async (...args) => {
      assert.equal(args[5].queryRunner, connection);
      events.push("queue");
      return {};
    });
    const unsubscribe = subscribeSessionRevocations((scope) => {
      assert.deepEqual(scope, { kind: "portal", subjectId: contact.id });
      events.push("notify");
    });
    try {
      const action = contacts.updateContactAction(contact.id, { portal_password: "new-provisional-password" });
      if (committed) await action;
      else await assert.rejects(action, /commit failed/);
      assert.deepEqual(events, committed ? ["revoke", "queue", "commit", "notify"] : ["revoke", "queue", "commit"]);
    } finally { connection.commit = originalCommit; unsubscribe(); }
  });
}
