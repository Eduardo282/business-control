import { randomBytes, randomUUID, createHmac, timingSafeEqual } from "node:crypto";
import { env } from "../config/env.js";
import { createMysqlSessionStore, credentialBinding, publicSessionUser, digest } from "./sessionStore.js";

const COOKIE_BASE = { admin: "bc_admin_session", portal: "bc_portal_session" };
const PREAUTH_BASE = { admin: "bc_admin_csrf", portal: "bc_portal_csrf" };
const cookieNames = (base, secure) => Object.fromEntries(Object.entries(base).map(([kind, name]) => [kind, `${secure ? "__Host-" : ""}${name}`]));
export const SESSION_COOKIES = Object.freeze(cookieNames(COOKIE_BASE, env.NODE_ENV === "production" || env.SESSION_COOKIE_SECURE === true));
const randomToken = () => randomBytes(32).toString("base64url");
export function equalToken(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length > 512 || b.length > 512) return false;
  const left = Buffer.from(a), right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
export function parseCookies(header = "") {
  const cookies = Object.create(null);
  for (const pair of header.split(";")) {
    const index = pair.indexOf("=");
    if (index < 1) continue;
    const key = pair.slice(0, index).trim();
    if (Object.hasOwn(cookies, key)) { cookies[key] = ""; continue; }
    try { cookies[key] = decodeURIComponent(pair.slice(index + 1).trim()); } catch { cookies[key] = ""; }
  }
  return cookies;
}
export function sessionKind(request) {
  const kind = request.headers?.["x-session-kind"] || request.query?.kind || "admin";
  if (!Object.hasOwn(SESSION_COOKIES, kind)) throw new Error("Invalid session kind");
  if (request.query?.kind && request.headers?.["x-session-kind"] && request.query.kind !== request.headers["x-session-kind"]) {
    throw new Error("Conflicting session kind");
  }
  return kind;
}
export function createSessionService({ store = createMysqlSessionStore(), secret = env.SESSION_CSRF_SECRET || env.JWT_SECRET,
  secure = env.NODE_ENV === "production" || env.SESSION_COOKIE_SECURE === true,
  ttlMs = env.SESSION_TTL_MS || 7 * 24 * 60 * 60 * 1000, now = Date.now } = {}) {
  const options = { httpOnly: true, secure, sameSite: "strict", path: "/" };
  const sessionCookies = cookieNames(COOKIE_BASE, secure);
  const preauthCookies = cookieNames(PREAUTH_BASE, secure);
  const signature = (payload) => createHmac("sha256", secret).update(payload).digest("base64url");
  return {
    store,
    async issue(kind, subjectId, expectedCredential, res, req) {
      if (!res?.cookie || (req && sessionKind(req) !== kind)) throw new Error("Session response or kind unavailable");
      const token = randomToken();
      const session = { id: randomUUID(), kind, subjectId, tokenHash: digest(token), csrfToken: randomToken(), expiresAt: now() + ttlMs };
      const row = await store.create(session, expectedCredential);
      const old = await this.authenticate(req?.headers?.cookie || "", kind);
      if (old) await store.revoke(old.id);
      res.cookie(sessionCookies[kind], token, { ...options, maxAge: ttlMs });
      res.clearCookie(preauthCookies[kind], options);
      return { token: "", csrf_token: session.csrfToken, session_id: session.id, expires_at: new Date(session.expiresAt).toISOString(),
        [kind === "admin" ? "user" : "contact"]: publicSessionUser(kind, row) };
    },
    async authenticate(cookieHeader, kind) {
      const token = parseCookies(cookieHeader)[sessionCookies[kind]];
      if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
      const tokenHash = digest(token);
      const row = await store.find(tokenHash, kind);
      let expiresAt = row?.expires_at_ms === undefined ? new Date(row?.expires_at).getTime() : Number(row.expires_at_ms);
      if (!row || row.revoked_at || !Number.isFinite(expiresAt) || expiresAt <= now()) return null;
      const identity = await store.identity(kind, row.subject_id);
      if (!identity) return null;
      const binding = credentialBinding(kind, identity);
      if (!equalToken(row.credential_binding, binding)) return null;
      // Observe revocation committed during the awaited identity lookup.
      const current = await store.find(tokenHash, kind);
      expiresAt = current?.expires_at_ms === undefined ? new Date(current?.expires_at).getTime() : Number(current.expires_at_ms);
      if (!current || current.id !== row.id || current.revoked_at || String(current.subject_id) !== String(row.subject_id) ||
          !equalToken(current.credential_binding, binding) || !Number.isFinite(expiresAt) || expiresAt <= now()) return null;
      return { id: current.id, kind, expiresAt, csrfToken: current.csrf_token, publicUser: publicSessionUser(kind, identity),
        user: { ...(kind === "admin" ? { userId: identity.id, role: identity.role_name, roleId: identity.role_id }
          : { contactId: identity.id, clientId: identity.client_id, role: "CONTACT_PORTAL" }),
        sessionId: row.id, sessionKind: kind, expiresAt, exp: Math.floor(expiresAt / 1000) } };
    },
    bootstrap(kind, res, req) {
      const existing = parseCookies(req?.headers?.cookie)[preauthCookies[kind]];
      if (existing && this.verifyCsrf({ headers: { cookie: req.headers.cookie, "x-csrf-token": existing } }, kind, null)) return existing;
      const payload = `${kind}.${now() + 15 * 60 * 1000}.${randomToken()}`;
      const token = `${payload}.${signature(payload)}`;
      res.cookie(preauthCookies[kind], token, { ...options, maxAge: 15 * 60 * 1000 });
      return token;
    },
    verifyCsrf(req, kind, session) {
      const token = req.headers?.["x-csrf-token"];
      if (session) return equalToken(token, session.csrfToken);
      const cookie = parseCookies(req.headers?.cookie)[preauthCookies[kind]];
      if (!equalToken(token, cookie)) return false;
      const parts = token.split(".");
      if (parts.length !== 4 || parts[0] !== kind || !/^[A-Za-z0-9_-]{43}$/.test(parts[2])) return false;
      const expiry = Number(parts[1]);
      return Number.isSafeInteger(expiry) && expiry > now() && expiry <= now() + 15 * 60 * 1000 &&
        equalToken(parts[3], signature(parts.slice(0, 3).join(".")));
    },
    async logout(req, res, kind) {
      const session = req.session?.kind === kind ? req.session : await this.authenticate(req.headers?.cookie || "", kind);
      if (session) await store.revoke(session.id);
      res.clearCookie(sessionCookies[kind], options);
      res.clearCookie(preauthCookies[kind], options);
    },
  };
}
export const sessions = createSessionService();
