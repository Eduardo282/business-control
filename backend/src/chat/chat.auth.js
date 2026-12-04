import { sessions, SESSION_COOKIES } from "../security/sessions.js";
import { sessionObserver } from "../security/sessionObserver.js";
import { allowedOrigins } from "../security/sessionHttp.js";
import { env } from "../config/env.js";
import { isChatAgent, isPortalContact } from "./chat.access.js";

function socketAuthError(code, kind, sessionId) {
  const error = new Error("Authentication required");
  error.data = { code };
  if (Object.hasOwn(SESSION_COOKIES, kind)) error.data.kind = kind;
  if (sessionId) error.data.sessionId = sessionId;
  return error;
}

export function createChatAuthMiddleware({ sessionService = sessions, observer = sessionObserver,
  origins = allowedOrigins(env.CORS_ORIGIN) } = {}) {
return async function authMiddleware(socket, next) {
  const kind = socket.handshake.auth?.kind;
  if (!Object.hasOwn(SESSION_COOKIES, kind) || !origins.has(socket.handshake.headers?.origin) || socket.handshake.auth?.token) {
    return next(socketAuthError("UNAUTHENTICATED", kind));
  }
  try {
    const cookie = socket.handshake.headers?.cookie || "";
    const session = await sessionService.authenticate(cookie, kind);
    if (!session || (!isChatAgent(session.user) && !isPortalContact(session.user))) throw new Error("Invalid identity");
    const revoke = () => {
      socket.emit("session:revoked", { kind, sessionId: session.id });
      socket.disconnect(true);
    };
    socket.user = session.user;
    socket.use(async (_packet, done) => {
      try {
        const current = await sessionService.authenticate(cookie, kind);
        if (!current || current.id !== session.id) throw new Error("Session revoked");
        done();
      } catch {
        done(socketAuthError("SESSION_REVOKED", kind, session.id));
        revoke();
      }
    });
    const expiryTimer = setTimeout(revoke, Math.max(0, Math.min(session.expiresAt - Date.now(), 2147483647)));
    expiryTimer.unref?.();
    const unwatch = observer.watch(session, revoke);
    socket.once("disconnect", () => { clearTimeout(expiryTimer); unwatch(); });
    next();
  } catch {
    next(socketAuthError("UNAUTHENTICATED", kind));
  }
};
}

export const authMiddleware = createChatAuthMiddleware();
