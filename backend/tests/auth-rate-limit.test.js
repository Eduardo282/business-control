import test from "node:test";
import assert from "node:assert/strict";
import { createAuthAttemptLimiter } from "../src/security/authAttemptLimiter.js";
import { normalizeClientAddress, parseTrustedProxyCidrs } from "../src/security/clientAddress.js";
import { createApp } from "../src/server/createApp.js";

const limited = (error) => error.extensions?.code === "RATE_LIMITED";
const attempt = (limiter, fieldName = "login", args = {}, clientIp = "192.0.2.1") => limiter.consume({ fieldName, args, clientIp });

test("source and target budgets normalize email without modifying credentials", () => {
  const limiter = createAuthAttemptLimiter();
  const input = { email: " USER@EXAMPLE.TEST ", password: "Unchanged" };
  for (let i = 0; i < 12; i += 1) attempt(limiter, "login", { input });
  assert.throws(() => attempt(limiter, "loginContact", { email: "user@example.test" }), limited);
  assert.doesNotThrow(() => attempt(limiter, "login", { email: "another@example.test" }));
  assert.doesNotThrow(() => attempt(limiter, "login", { input }, "192.0.2.2"));
  assert.deepEqual(input, { email: " USER@EXAMPLE.TEST ", password: "Unchanged" });
});

test("master-password endpoints share one allowance and report remaining wait", () => {
  let time = 0;
  const limiter = createAuthAttemptLimiter({ now: () => time, windowMs: 10000 });
  for (let i = 0; i < 10; i += 1) attempt(limiter, i % 2 ? "createMasterGrant" : "verifyMasterPassword");
  time = 2100;
  assert.throws(() => attempt(limiter, "createMasterGrant"), (error) => limited(error) && error.extensions.details.retryAfterSeconds === 8);
  time = 10000;
  assert.doesNotThrow(() => attempt(limiter, "verifyMasterPassword"));
});

test("source limits prevent bypass by rotating email addresses or auth operations", () => {
  const limiter = createAuthAttemptLimiter({ sourceLimit: 3 });
  attempt(limiter, "login", { email: "a@example.test" });
  attempt(limiter, "loginContact", { email: "b@example.test" });
  attempt(limiter, "createMasterGrant");
  assert.throws(() => attempt(limiter, "resetPortalPassword", { token: "different" }), limited);
  assert.doesNotThrow(() => attempt(limiter, "unrelatedOperation"));
});

test("capacity rejects new keys without forgetting live restrictions and recovers on expiry", () => {
  let time = 0;
  const limiter = createAuthAttemptLimiter({ now: () => time, maxKeys: 3, windowMs: 1000 });
  for (let i = 0; i < 3; i += 1) attempt(limiter, "requestPortalPasswordReset", { email: "a@example.test" });
  for (let i = 0; i < 20; i += 1) {
    assert.throws(() => attempt(limiter, "requestPortalPasswordReset", { email: `churn${i}@example.test` }), limited);
  }
  assert.throws(() => attempt(limiter, "requestPortalPasswordReset", { email: "a@example.test" }), limited);
  time = 1000;
  assert.doesNotThrow(() => attempt(limiter, "requestPortalPasswordReset", { email: "new@example.test" }));
});

test("missing/invalid IPs share an enforced budget, not an exemption", () => {
  const limiter = createAuthAttemptLimiter({ sourceLimit: 1 });
  limiter.consume({ fieldName: "login" });
  assert.throws(() => attempt(limiter, "login", {}, "forged-address"), limited);
  assert.throws(() => createAuthAttemptLimiter({ maxKeys: 0 }));
  assert.throws(() => createAuthAttemptLimiter({ windowMs: Infinity }));
});

test("IPv4 mapped addresses and equivalent IPv6 forms cannot create separate allowances", () => {
  assert.equal(normalizeClientAddress("::ffff:192.0.2.1"), "192.0.2.1");
  assert.equal(normalizeClientAddress("0:0:0:0:0:FFFF:c000:201"), "192.0.2.1");
  const ipv6 = normalizeClientAddress("2001:0db8:0:1:0000:0000:0:1");
  assert.equal(ipv6, "2001:db8:0:1::/64");
  assert.equal(normalizeClientAddress("2001:db8:0:1::ffff"), ipv6);
  assert.notEqual(normalizeClientAddress("2001:db8:0:2::1"), ipv6);
  const limiter = createAuthAttemptLimiter({ sourceLimit: 1 });
  attempt(limiter, "login", {}, "::ffff:192.0.2.1");
  assert.throws(() => attempt(limiter), limited);
  attempt(limiter, "login", {}, "2001:db8:0:1::1");
  assert.throws(() => attempt(limiter, "login", {}, "2001:db8:0:1::2"), limited);
});

test("concurrent consumers reserve allowance before asynchronous work starts", async () => {
  const limiter = createAuthAttemptLimiter();
  const results = await Promise.allSettled(Array.from({ length: 30 }, async () => {
    attempt(limiter, "verifyMasterPassword");
    await Promise.resolve();
  }));
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 10);
  assert.equal(results.filter((result) => result.status === "rejected").length, 20);
});

test("proxy configuration rejects blanket trust and enforces the actual peer chain", () => {
  for (const value of [true, "true", "1", "0.0.0.0/0", "::/0", "::ffff:0:0/96", "127.0.0.1/33", "::1/129"]) {
    assert.throws(() => parseTrustedProxyCidrs(value));
  }
  assert.deepEqual(parseTrustedProxyCidrs(" 127.0.0.1/32, ::1 "), ["127.0.0.1/32", "::1"]);
  const getIp = (app, peer, forwarded) => {
    const request = Object.create(app.request);
    request.app = app;
    request.socket = { remoteAddress: peer };
    request.headers = { "x-forwarded-for": forwarded };
    return request.ip;
  };
  const direct = createApp({ corsOrigin: "http://localhost", trustedProxyCidrs: "" });
  assert.equal(getIp(direct, "192.0.2.1", "198.51.100.2"), "192.0.2.1");
  const proxied = createApp({ corsOrigin: "http://localhost", trustedProxyCidrs: "127.0.0.1/32" });
  assert.equal(getIp(proxied, "127.0.0.1", "198.51.100.2"), "198.51.100.2");
  assert.equal(getIp(proxied, "192.0.2.1", "198.51.100.2"), "192.0.2.1");
  assert.equal(getIp(proxied, "127.0.0.1", "203.0.113.1, 198.51.100.2"), "198.51.100.2");
});
