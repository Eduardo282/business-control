import { sessions, sessionKind } from "./sessions.js";

export function allowedOrigins(value) {
  const origins = (Array.isArray(value) ? value : String(value || "").split(",")).map((x) => x.trim()).filter(Boolean);
  for (const origin of origins) {
    const url = new URL(origin);
    if (url.origin !== origin || !["http:", "https:"].includes(url.protocol)) throw new Error("CORS origins must be exact HTTP(S) origins");
  }
  return new Set(origins);
}
export function createCsrfMiddleware({ service = sessions, origins } = {}) {
  return (req, res, next) => {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
    if (!origins.has(req.headers.origin) || !service.verifyCsrf(req, req.sessionKind, req.session)) {
      return res.status(403).json({ error: "CSRF validation failed", code: "CSRF_INVALID" });
    }
    next();
  };
}
export function installSessionRoutes(app, service = sessions) {
  const bootstrap = (req, res) => {
    const session = req.session;
    const csrfToken = session?.csrfToken || service.bootstrap(sessionKind(req), res, req);
    res.json({ user: session?.publicUser || null, csrfToken, sessionId: session?.id || null,
      expiresAt: session ? new Date(session.expiresAt).toISOString() : null });
  };
  app.get("/auth/session", bootstrap);
  app.get("/auth/csrf", bootstrap);
  const logout = async (req, res, next) => {
    try { await service.logout(req, res, sessionKind(req)); res.json({ ok: true }); }
    catch (error) { next(error); }
  };
  app.post("/auth/logout", logout);
  app.delete("/auth/logout", logout);
}
