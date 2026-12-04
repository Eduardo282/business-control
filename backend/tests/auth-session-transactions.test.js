import { beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";

let calls, fail, failRollback;
const connection = {
  beginTransaction: async () => calls.push("begin"), commit: async () => { calls.push("commit"); if (fail) throw new Error("commit failed"); },
  rollback: async () => { calls.push("rollback"); if (failRollback) throw new Error("rollback failed"); },
  release: () => calls.push("release"), destroy: () => calls.push("destroy"),
  query: async (sql, params) => { calls.push({ sql, params }); return [{ affectedRows: 1 }]; },
};
mock.module("../src/config/db.js", { namedExports: { pool: { getConnection: async () => connection } } });
const { subscribeSessionRevocations, runSessionChange, publishSessionRevocation, credentialBinding } = await import("../src/security/sessionStore.js");
const { createSessionService } = await import("../src/security/sessions.js");
const { updateUserCredentials } = await import("../src/repositories/user.repository.js");
const { replacePortalPassword, softDeleteContact, updateContactDynamic } = await import("../src/repositories/contact.repository.js");
const { deleteRole } = await import("../src/repositories/role.repository.js");
const { deleteClient, updateClientDynamic } = await import("../src/repositories/client.repository.js");
beforeEach(() => { calls = []; fail = false; failRollback = false; });

for (const [name, change, scope] of [
  ["admin credentials", () => updateUserCredentials({ user_id: 1, password_hash: "new" }), { kind: "admin", subjectId: 1 }],
  ["portal password", () => replacePortalPassword(2, "old", "new"), { kind: "portal", subjectId: 2 }],
  ["contact disable", () => softDeleteContact(2), { kind: "portal", subjectId: 2 }],
  ["role deletion", () => deleteRole(3), { kind: "admin", roleId: 3 }],
  ["client deletion", () => deleteClient(4), { kind: "portal", clientId: 4 }],
  ["dynamic contact deletion", () => updateContactDynamic(2, { is_deleted: 1 }, ["is_deleted"]), { kind: "portal", subjectId: 2 }],
  ["dynamic contact restoration", () => updateContactDynamic(2, { is_deleted: 0 }, ["is_deleted"]), { kind: "portal", subjectId: 2 }],
  ["dynamic contact access", () => updateContactDynamic(2, { has_portal_access: 0 }, ["has_portal_access"]), { kind: "portal", subjectId: 2 }],
  ["dynamic contact activity", () => updateContactDynamic(2, { is_active: 0 }, ["is_active"]), { kind: "portal", subjectId: 2 }],
  ["dynamic client deletion", () => updateClientDynamic(4, { is_deleted: 1 }, ["is_deleted"]), { kind: "portal", clientId: 4 }],
  ["dynamic client restoration", () => updateClientDynamic(4, { is_deleted: 0 }, ["is_deleted"]), { kind: "portal", clientId: 4 }],
]) {
  test(`${name} revokes durably before commit and broadcasts only after commit`, async () => {
    const unsubscribe = subscribeSessionRevocations((value) => { assert.deepEqual(value, scope); calls.push("notify"); });
    try { await change(); } finally { unsubscribe(); }
    const revoke = calls.findIndex((call) => call.sql?.includes("UPDATE auth_sessions"));
    assert.ok(revoke > 0 && revoke < calls.indexOf("commit"));
    assert.ok(calls.indexOf("notify") > calls.indexOf("commit"));
    assert.equal(calls.at(-1), "release");
  });
}

test("transaction rollback never emits revocation", async () => {
  fail = true;
  let notified = false;
  const unsubscribe = subscribeSessionRevocations(() => { notified = true; });
  try { await assert.rejects(replacePortalPassword(2, "old", "new"), /commit failed/); }
  finally { unsubscribe(); }
  assert.equal(notified, false);
  assert.deepEqual(calls.slice(-2), ["rollback", "release"]);
});

test("unconfirmed rollback discards the connection and preserves the original failure", async () => {
  failRollback = true;
  await assert.rejects(runSessionChange({ kind: "admin", subjectId: 1 }, async () => { throw new Error("original failure"); }), /original failure/);
  assert.equal(calls.includes("release"), false);
  assert.equal(calls.at(-1), "destroy");
});

test("failed credential CAS does not revoke sessions", async () => {
  let revoked = false;
  const runner = { query: async (sql) => {
    if (sql.includes("auth_sessions")) revoked = true;
    return [{ affectedRows: 0 }];
  } };
  assert.equal(await replacePortalPassword(2, "old", "new", runner), false);
  assert.equal(revoked, false);
});

test("caller-owned transactions defer local notifications to their owner", async () => {
  let notified = false;
  const unsubscribe = subscribeSessionRevocations(() => { notified = true; });
  const scope = { kind: "portal", subjectId: 2 };
  try {
    await runSessionChange(scope, async () => true, connection);
    assert.equal(notified, false);
    assert.equal(calls.includes("commit"), false);
    publishSessionRevocation(scope);
    assert.equal(notified, true);
  } finally { unsubscribe(); }
});

for (const [name, update, scope] of [
  ["contact", () => updateContactDynamic(2, { is_deleted: 1 }, ["is_deleted"], connection), { kind: "portal", subjectId: 2 }],
  ["client", () => updateClientDynamic(4, { is_deleted: 1 }, ["is_deleted"], connection), { kind: "portal", clientId: 4 }],
]) {
  test(`caller-owned dynamic ${name} transaction revokes before owner commit and does not publish early`, async () => {
    const notifications = [];
    const unsubscribe = subscribeSessionRevocations((value) => notifications.push(value));
    try {
      await connection.beginTransaction();
      await update();
      assert.deepEqual(notifications, []);
      assert.ok(calls.some((call) => call.sql?.includes("UPDATE auth_sessions")));
      assert.equal(calls.includes("commit"), false);
      await connection.commit();
      publishSessionRevocation(scope);
      assert.deepEqual(notifications, [scope]);
    } finally { unsubscribe(); }
  });
}

for (const target of ["contact", "client"]) {
  test(`dynamic ${target} delete then restore never resurrects its old cookie session`, async () => {
    const identity = { id: 2, client_id: 4, email: "contact@example.test", portal_password_hash: "hash",
      is_active: 1, has_portal_access: 1, is_deleted: 0, client_deleted: 0 };
    let record, token;
    const service = createSessionService({ secure: false, secret: "isolated-test-csrf-secret", store: {
      create: async (session) => {
        record = { id: session.id, tokenHash: session.tokenHash, subject_id: 2, csrf_token: session.csrfToken,
          credential_binding: credentialBinding("portal", identity), expires_at_ms: session.expiresAt, revoked_at: null };
        return identity;
      },
      find: async (hash) => record?.tokenHash === hash ? { ...record } : null,
      identity: async () => identity.is_deleted || identity.client_deleted ? null : { ...identity },
    } });
    await service.issue("portal", 2, "hash", { cookie: (_name, value) => { token = value; }, clearCookie() {} });
    const cookie = `bc_portal_session=${token}`;
    assert.ok(await service.authenticate(cookie, "portal"));
    const originalQuery = connection.query;
    const notifications = [];
    const unsubscribe = subscribeSessionRevocations((scope) => notifications.push(scope));
    connection.query = async (sql, params) => {
      calls.push({ sql, params });
      if (sql.includes("UPDATE auth_sessions")) record.revoked_at = new Date();
      else identity[target === "contact" ? "is_deleted" : "client_deleted"] = Number(params.is_deleted);
      return [{ affectedRows: 1 }];
    };
    try {
      const update = target === "contact" ? updateContactDynamic : updateClientDynamic;
      for (const is_deleted of [1, 0]) {
        await update(target === "contact" ? 2 : 4, { is_deleted }, ["is_deleted"]);
        assert.equal(await service.authenticate(cookie, "portal"), null);
      }
      assert.equal(record.credential_binding, credentialBinding("portal", identity));
      assert.ok(record.revoked_at);
      assert.equal(notifications.length, 2);
    } finally { connection.query = originalQuery; unsubscribe(); }
  });
}
