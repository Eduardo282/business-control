import { mock, test } from "node:test";
import assert from "node:assert/strict";

mock.module("../src/config/db.js", { namedExports: { pool: { query() { throw new Error("Unexpected database access"); } } } });
const { createSessionService, parseCookies, sessionKind } = await import("../src/security/sessions.js");
const { credentialBinding, digest, createMysqlSessionStore } = await import("../src/security/sessionStore.js");
const { createCsrfMiddleware, allowedOrigins } = await import("../src/security/sessionHttp.js");
const { createSessionObserver } = await import("../src/security/sessionObserver.js");
const { createAuthMiddleware } = await import("../src/middlewares/auth.middleware.js");

function harness({ secure = false } = {}) {
  let time = 1700000000000;
  const identities = {
    admin: { id: 1, full_name: "Admin", email: "admin@example.test", password_hash: "hash-a", is_active: 1, role_id: 2, role_name: "ADMIN" },
    portal: { id: 3, full_name: "Contact", email: "contact@example.test", portal_password_hash: "hash-p", client_id: 4,
      is_active: 1, has_portal_access: 1, is_deleted: 0, client_deleted: 0 },
  };
  const records = new Map(), cookies = new Map(), cleared = [];
  const store = {
    async create(session, expected) {
      const row = identities[session.kind];
      assert.equal(expected, session.kind === "admin" ? row.password_hash : row.portal_password_hash);
      records.set(session.tokenHash, { id: session.id, kind: session.kind, subject_id: session.subjectId,
        credential_binding: credentialBinding(session.kind, row), csrf_token: session.csrfToken, expires_at: new Date(session.expiresAt) });
      return row;
    },
    async find(hash, kind) { const row = records.get(hash); return row?.kind === kind ? row : null; },
    async identity(kind) { return identities[kind]; },
    async revoke(id) { for (const row of records.values()) if (row.id === id) row.revoked_at = new Date(time); },
  };
  const service = createSessionService({ store, secret: "test-secret-with-at-least-32-characters", secure, ttlMs: 60000, now: () => time });
  const response = { cookie(name, value, options) { cookies.set(name, { value, options }); },
    clearCookie(name, options) { cleared.push({ name, options }); cookies.delete(name); } };
  const header = () => [...cookies].map(([key, { value }]) => `${key}=${value}`).join("; ");
  return { service, store, identities, records, cookies, cleared, response, header, advance: (ms) => { time += ms; } };
}

test("opaque sessions coexist; login payload contains no credential and only hashes are persisted", async () => {
  const h = harness();
  const admin = await h.service.issue("admin", 1, "hash-a", h.response);
  const portal = await h.service.issue("portal", 3, "hash-p", h.response);
  assert.equal(admin.token, ""); assert.equal(portal.token, "");
  assert.ok(admin.session_id && portal.session_id);
  const token = h.cookies.get("bc_admin_session").value;
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.ok(h.records.has(digest(token)));
  assert.ok(!JSON.stringify([...h.records]).includes(token));
  assert.ok(!JSON.stringify(portal).includes("hash-p"));
  assert.equal((await h.service.authenticate(h.header(), "admin")).user.role, "ADMIN");
  assert.equal((await h.service.authenticate(h.header(), "portal")).user.contactId, 3);
  await h.service.logout({ headers: { cookie: h.header() } }, h.response, "portal");
  assert.equal(await h.service.authenticate(h.header(), "portal"), null);
  assert.ok(await h.service.authenticate(h.header(), "admin"));
});

test("Secure cookies use __Host- names, no Domain, HttpOnly, strict SameSite and root Path", async () => {
  const h = harness({ secure: true });
  await h.service.issue("admin", 1, "hash-a", h.response);
  const cookie = h.cookies.get("__Host-bc_admin_session");
  assert.deepEqual(cookie.options, { httpOnly: true, secure: true, sameSite: "strict", path: "/", maxAge: 60000 });
  assert.equal(cookie.options.domain, undefined);
  h.service.bootstrap("portal", h.response);
  assert.ok(h.cookies.has("__Host-bc_portal_csrf"));
});

test("pre-login CSRF requires matching signed cookie and kind and expires", () => {
  const h = harness();
  const csrf = h.service.bootstrap("admin", h.response);
  assert.equal(h.service.bootstrap("admin", h.response, { headers: { cookie: h.header() } }), csrf);
  const request = { headers: { cookie: h.header(), "x-csrf-token": csrf } };
  assert.equal(h.service.verifyCsrf(request, "admin", null), true);
  assert.equal(h.service.verifyCsrf(request, "portal", null), false);
  assert.equal(h.service.verifyCsrf({ headers: { "x-csrf-token": csrf } }, "admin", null), false);
  const forged = csrf.slice(0, -1) + (csrf.endsWith("a") ? "b" : "a");
  assert.equal(h.service.verifyCsrf({ headers: { cookie: `bc_admin_csrf=${forged}`, "x-csrf-token": forged } }, "admin", null), false);
  h.advance(900000);
  assert.equal(h.service.verifyCsrf(request, "admin", null), false);
});

test("authenticated CSRF is session bound and preauth cannot substitute for it", async () => {
  const h = harness();
  const preauth = h.service.bootstrap("admin", h.response);
  const login = await h.service.issue("admin", 1, "hash-a", h.response);
  const session = await h.service.authenticate(h.header(), "admin");
  assert.equal(h.service.verifyCsrf({ headers: { "x-csrf-token": login.csrf_token } }, "admin", session), true);
  assert.equal(h.service.verifyCsrf({ headers: { "x-csrf-token": preauth } }, "admin", session), false);
});

test("HTTP requires exact allowed origin and CSRF for every unsafe method", () => {
  const h = harness();
  const token = h.service.bootstrap("admin", h.response);
  const middleware = createCsrfMiddleware({ service: h.service, origins: allowedOrigins("https://app.example.test") });
  for (const origin of [undefined, "null", "https://app.example.test.evil", "https://app.example.test"]) {
    let status, next = false;
    middleware({ method: "POST", sessionKind: "admin", headers: { origin, cookie: h.header(), "x-csrf-token": token } },
      { status(code) { status = code; return this; }, json() {} }, () => { next = true; });
    assert.equal(next, origin === "https://app.example.test");
    if (!next) assert.equal(status, 403);
  }
  assert.throws(() => allowedOrigins("https://app.example.test/path"));
  assert.throws(() => allowedOrigins("*"));
});

test("expiry, credential and access snapshot changes invalidate sessions", async () => {
  for (const change of [
    (h) => h.advance(60000), (h) => { h.identities.admin.password_hash = "changed"; },
    (h) => { h.identities.admin.role_name = "VENTAS"; }, (h) => { h.identities.admin.is_active = 0; },
    (h) => { h.identities.admin = null; },
  ]) {
    const h = harness(); await h.service.issue("admin", 1, "hash-a", h.response);
    change(h); assert.equal(await h.service.authenticate(h.header(), "admin"), null);
  }
  const h = harness(); await h.service.issue("portal", 3, "hash-p", h.response);
  h.identities.portal.client_deleted = 1;
  assert.equal(await h.service.authenticate(h.header(), "portal"), null);
});

test("logout committed during identity lookup cannot authenticate the earlier session snapshot", async () => {
  const h = harness();
  const login = await h.service.issue("admin", 1, "hash-a", h.response);
  const cookie = h.header();
  const find = h.store.find.bind(h.store), identity = h.store.identity.bind(h.store);
  h.store.find = async (...args) => { const row = await find(...args); return row ? { ...row } : null; };
  let lookupStarted, resumeLookup;
  const started = new Promise((resolve) => { lookupStarted = resolve; });
  const resumed = new Promise((resolve) => { resumeLookup = resolve; });
  h.store.identity = async (...args) => { lookupStarted(); await resumed; return identity(...args); };
  const authentication = h.service.authenticate(cookie, "admin");
  await started;
  await h.service.logout({ headers: { cookie }, session: { id: login.session_id, kind: "admin" } }, h.response, "admin");
  resumeLookup();
  assert.equal(await authentication, null);
});

for (const step of ["identity lookup", "final durable read"]) {
  test(`session expiry during ${step} is checked after awaited work`, async () => {
    const h = harness();
    await h.service.issue("admin", 1, "hash-a", h.response);
    if (step === "identity lookup") {
      const identity = h.store.identity.bind(h.store);
      h.store.identity = async (...args) => { h.advance(60000); return identity(...args); };
    } else {
      const find = h.store.find.bind(h.store);
      let reads = 0;
      h.store.find = async (...args) => { if (++reads === 2) h.advance(60000); return find(...args); };
    }
    assert.equal(await h.service.authenticate(h.header(), "admin"), null);
  });
}

test("duplicate cookies, bad kinds and bearer-only requests never authenticate", async () => {
  assert.equal(parseCookies("bc_admin_session=a; bc_admin_session=b").bc_admin_session, "");
  assert.throws(() => sessionKind({ headers: { "x-session-kind": "__proto__" } }));
  assert.throws(() => sessionKind({ headers: { "x-session-kind": "admin" }, query: { kind: "portal" } }));
  const req = { headers: { authorization: "Bearer old-jwt" } };
  const middleware = createAuthMiddleware({ sessionService: harness().service });
  await middleware(req, {}, (error) => assert.equal(error, undefined));
  assert.equal(req.user, null);
});

test("session creation locks and verifies live credentials before insertion", async () => {
  const operations = [];
  const connection = { beginTransaction: async () => operations.push("begin"), commit: async () => operations.push("commit"),
    rollback: async () => operations.push("rollback"), release: () => operations.push("release"),
    query: async (sql) => { operations.push(sql); return [[{ id: 1, password_hash: "changed", is_active: 1 }]]; } };
  const store = createMysqlSessionStore({ getConnection: async () => connection });
  await assert.rejects(store.create({ kind: "admin", subjectId: 1 }, "old"), /Credentials changed/);
  assert.match(operations[1], /FOR UPDATE$/);
  assert.deepEqual(operations.slice(-2), ["rollback", "release"]);
  assert.ok(!operations.some((sql) => sql.includes("INSERT")));
});

test("idle session observer responds to local revocation, durable polling and DB failure", async () => {
  let listener, invalid = new Set(), fail = false;
  const observer = createSessionObserver({ store: { subscribe(fn) { listener = fn; return () => {}; },
    async invalidIds(ids) { assert.deepEqual(ids, ["one", "two"]); if (fail) throw new Error("offline"); return invalid; } } });
  const revoked = [];
  const session = (id, kind) => ({ id, kind, user: kind === "admin" ? { userId: 1, roleId: 2 } : { contactId: 3, clientId: 4 } });
  const cleanA = observer.watch(session("one", "admin"), () => revoked.push("one"));
  const cleanB = observer.watch(session("two", "portal"), () => revoked.push("two"));
  listener({ kind: "portal", subjectId: 3 });
  assert.deepEqual(revoked, ["two"]);
  invalid = new Set(["one"]); await observer.poll();
  assert.deepEqual(revoked, ["two", "one"]);
  fail = true; await observer.poll();
  assert.deepEqual(revoked.slice(-2), ["one", "two"]);
  cleanA(); cleanB();
});

test("stalled durable socket checks disconnect idle sessions after the poll deadline", async () => {
  let revoked = false;
  const observer = createSessionObserver({ store: { subscribe: () => () => {}, invalidIds: () => new Promise(() => {}) } }, 2000, 10);
  const unwatch = observer.watch({ id: "one", kind: "admin", user: { userId: 1 } }, () => { revoked = true; });
  await observer.poll();
  assert.equal(revoked, true);
  unwatch();
});
