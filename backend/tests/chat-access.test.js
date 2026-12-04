import test from "node:test";
import assert from "node:assert/strict";
import { isChatAgent, resolveStartContactId, requireConversationAccess } from "../src/chat/chat.access.js";
import { registerConversationHandlers } from "../src/chat/handlers/conversation.handlers.js";
import { registerMessageHandlers } from "../src/chat/handlers/message.handlers.js";
import { registerTypingHandlers } from "../src/chat/handlers/typing.handlers.js";
import { createChatAuthMiddleware } from "../src/chat/chat.auth.js";
import { registerAgentHandlers } from "../src/chat/handlers/agent.handlers.js";
import { createSessionService } from "../src/security/sessions.js";
import { digest } from "../src/security/sessionStore.js";

const owner = { role: "CONTACT_PORTAL", contactId: 7 };
const conversation = { id: 3, contact_id: 7, status: "ACTIVE" };

test("chat accepts the owning contact and all existing staff roles only", async () => {
  for (const user of [owner, ...["ADMIN", "VENTAS", "SOPORTE"].map((role) => ({ userId: 1, role }))]) {
    assert.equal(await requireConversationAccess(user, "3", async () => conversation), conversation);
  }
  for (const user of [{ ...owner, contactId: 8 }, { role: "OTHER", userId: 1 }, {}, { ...owner, purpose: "reset" }]) {
    await assert.rejects(requireConversationAccess(user, 3, async () => conversation));
  }
  await assert.rejects(requireConversationAccess(owner, -1, async () => { throw new Error("Invalid IDs must not be queried"); }));
  await assert.rejects(requireConversationAccess(owner, 3, async () => null));
  assert.equal(resolveStartContactId(owner), 7);
  assert.equal(resolveStartContactId(owner, "7"), 7);
  assert.throws(() => resolveStartContactId(owner, 8));
  assert.equal(resolveStartContactId({ userId: 1, role: "SOPORTE" }, 8), 8);
});

function harness(user = owner, row = conversation) {
  const handlers = new Map();
  const calls = [];
  const service = Object.fromEntries(["getMessages", "addMessage", "closeConversation", "rateConversation", "getOpenConversationByContact", "createConversation", "getWaitingConversations"].map((name) => [name, async (...args) => {
    calls.push([name, ...args]);
    return name === "closeConversation" ? { ...row, status: "CLOSED" } : [];
  }]));
  const socket = {
    on: (name, handler) => handlers.set(name, handler),
    emit: (name, payload) => calls.push(["emit", name, payload]),
    to: (room) => ({ emit: (...args) => calls.push(["broadcast", room, ...args]) }),
  };
  const context = {
    user, isAgent: isChatAgent(user), conversationPresence: new Map(),
    joinConvRoom: (id) => calls.push(["join", id]),
    authorizeConversation: (id) => requireConversationAccess(user, id, async () => row),
  };
  const io = { to: socket.to };
  registerConversationHandlers(io, socket, context, service);
  registerMessageHandlers(io, socket, context, service);
  registerTypingHandlers(io, socket, context);
  registerAgentHandlers(io, socket, context, service);
  return { handlers, calls };
}

test("malformed null chat payloads are handled without rejected event promises", async () => {
  for (const user of [owner, { userId: 1, role: "ADMIN" }]) {
    const { handlers, calls } = harness(user);
    for (const [event, handler] of handlers) {
      if (event !== "queue:list") await assert.doesNotReject(() => Promise.resolve(handler(null)));
    }
    assert.equal(calls.some(([type]) => type !== "emit"), false);
  }
});

test("an unsuccessful agent assignment cannot join or broadcast a conversation", async () => {
  let handler;
  const calls = [];
  const socket = { on: (event, callback) => { if (event === "conversation:take") handler = callback; },
    emit: (...args) => calls.push(["emit", ...args]) };
  registerAgentHandlers({}, socket, {
    user: { userId: 1, role: "ADMIN" }, isAgent: true,
    joinConvRoom: () => assert.fail("Failed assignment must not join"),
  }, { assignAgent: async (id, userId) => {
    assert.equal(id, 3); assert.equal(userId, 1); return null;
  } });
  await handler({ conversationId: "3" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0][1], "error");
});

for (const event of ["conversation:join", "conversation:close", "conversation:rate", "message:send", "messages:history", "messages:seen", "typing:start", "typing:stop"]) {
  test(`${event} cannot read, write, join or broadcast another contact's conversation`, async () => {
    const { handlers, calls } = harness({ ...owner, contactId: 8 });
    await handlers.get(event)({ conversationId: 3, body: "Hello", rating: 5 });
    assert.equal(calls.some(([type]) => type !== "emit"), false);
    assert.equal(calls.some(([type, name]) => type === "emit" && name !== "error"), false);
  });
}

test("a contact cannot start a conversation for another contact", async () => {
  const { handlers, calls } = harness();
  await handlers.get("conversation:start")({ contactId: 9 });
  assert.deepEqual(calls.map(([type]) => type), ["emit"]);
});

test("authorized history and messages retain their contracts", async () => {
  const { handlers, calls } = harness();
  await handlers.get("conversation:join")({ conversationId: 3 });
  await handlers.get("message:send")({ conversationId: 3, body: " Hello " });
  await handlers.get("messages:seen")({ conversationId: 3 });
  assert.ok(calls.some(([type]) => type === "join"));
  assert.ok(calls.some(([type, id, sender, senderId, body]) => type === "addMessage" && id === 3 && sender === "CLIENT" && senderId === 7 && body === "Hello"));
  assert.ok(calls.some(([type, room, event]) => type === "broadcast" && room === "conv:3" && event === "messages:seen"));
});

test("closed conversations reject messages and only the owner can rate without closing again", async () => {
  const { handlers, calls } = harness(owner, { ...conversation, status: "CLOSED" });
  await handlers.get("message:send")({ conversationId: 3, body: "Hello" });
  await handlers.get("conversation:rate")({ conversationId: 3, rating: 5 });
  await handlers.get("conversation:rate")({ conversationId: 3, rating: 0 });
  assert.equal(calls.filter(([type]) => type === "rateConversation").length, 1);
  assert.equal(calls.some(([type]) => ["closeConversation", "addMessage"].includes(type)), false);
  const staff = harness({ role: "ADMIN", userId: 1 }, { ...conversation, status: "CLOSED" });
  await staff.handlers.get("conversation:rate")({ conversationId: 3, rating: 5 });
  assert.equal(staff.calls.length, 0);
});

test("socket authentication rejects invalid/revoked sessions and rechecks portal access per event", async () => {
  let active = true;
  let packetHandler;
  let cleanup;
  let disconnected = false;
  const socket = { handshake: { auth: { kind: "portal" }, headers: { cookie: "bc_portal_session=test", origin: "https://app.example.test" } },
    emit() {},
    use: (handler) => { packetHandler = handler; },
    once: (_event, handler) => { cleanup = handler; },
    disconnect: () => { disconnected = true; cleanup?.(); },
  };
  const middleware = createChatAuthMiddleware({
    sessionService: { authenticate: async () => active ? { id: "session", kind: "portal", user: owner, expiresAt: Date.now() + 60000 } : null },
    observer: { watch: () => () => {} },
    origins: new Set(["https://app.example.test"]),
  });
  let error;
  await middleware(socket, (value) => { error = value; });
  assert.equal(error, undefined);
  active = false;
  await packetHandler([], (value) => { error = value; });
  assert.ok(error);
  assert.deepEqual(error.data, { code: "SESSION_REVOKED", kind: "portal", sessionId: "session" });
  assert.equal(disconnected, true);
  await middleware(socket, (value) => { error = value; });
  assert.ok(error);
  assert.deepEqual(error.data, { code: "UNAUTHENTICATED", kind: "portal" });
});

test("socket origin/kind checks reject foreign origins and old token handshakes before authentication", async () => {
  let calls = 0;
  const middleware = createChatAuthMiddleware({ origins: new Set(["https://app.example.test"]),
    sessionService: { authenticate: async () => { calls++; return null; } }, observer: { watch() {} } });
  for (const [origin, auth] of [[undefined, { kind: "portal" }], ["https://evil.example.test", { kind: "portal" }],
    ["https://app.example.test", { kind: "portal", token: "old-jwt" }], ["https://app.example.test", { kind: "unknown" }]]) {
    let error;
    await middleware({ handshake: { auth, headers: { origin } } }, (value) => { error = value; });
    assert.ok(error);
    assert.equal(error.data.code, "UNAUTHENTICATED");
  }
  assert.equal(calls, 0);
});

for (const state of ["expired", "revoked"]) {
  test(`${state} cookie session fails socket handshake with structured UNAUTHENTICATED error`, async () => {
    const token = "t".repeat(43);
    let identityLookups = 0, watches = 0;
    const now = Date.now();
    const service = createSessionService({ secure: false, secret: "isolated-test-csrf-secret", store: {
      find: async (hash, kind) => {
        assert.equal(hash, digest(token));
        assert.equal(kind, "portal");
        return { id: "inactive-session", subject_id: 7, expires_at_ms: state === "expired" ? now - 1 : now + 60000,
          revoked_at: state === "revoked" ? new Date(now) : null };
      },
      identity: async () => { identityLookups++; return null; },
    } });
    const middleware = createChatAuthMiddleware({ sessionService: service, origins: new Set(["https://app.example.test"]),
      observer: { watch: () => { watches++; return () => {}; } } });
    const socket = { handshake: { auth: { kind: "portal" }, headers: {
      origin: "https://app.example.test", cookie: `bc_portal_session=${token}`,
    } } };
    let error;
    await middleware(socket, (value) => { error = value; });
    assert.equal(error.message, "Authentication required");
    assert.deepEqual(error.data, { code: "UNAUTHENTICATED", kind: "portal" });
    assert.equal(socket.user, undefined);
    assert.equal(identityLookups, 0);
    assert.equal(watches, 0);
    assert.ok(!JSON.stringify(error.data).includes(token));
  });
}

test("idle socket revocation signals the correct kind before disconnect and removes its observer", async () => {
  let revoke, cleanup, unwatched = false;
  const events = [];
  const middleware = createChatAuthMiddleware({ origins: new Set(["https://app.example.test"]),
    sessionService: { authenticate: async () => ({ id: "portal-session", kind: "portal", user: owner, expiresAt: Date.now() + 60000 }) },
    observer: { watch(_session, callback) { revoke = callback; return () => { unwatched = true; }; } } });
  const socket = { handshake: { auth: { kind: "portal" }, headers: { origin: "https://app.example.test", cookie: "opaque" } },
    use() {}, once(_event, fn) { cleanup = fn; }, emit(event, value) { events.push([event, value]); },
    disconnect() { events.push(["disconnect"]); cleanup(); } };
  await middleware(socket, (error) => assert.equal(error, undefined));
  revoke();
  assert.deepEqual(events, [["session:revoked", { kind: "portal", sessionId: "portal-session" }], ["disconnect"]]);
  assert.equal(unwatched, true);
});
