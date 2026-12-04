import { sessions, sessionKind } from "../security/sessions.js";

export function createAuthMiddleware({
  sessionService = sessions,
} = {}) {
  return async function authMiddleware(req, res, next) {
    req.user = null;
    req.session = null;
    try { req.sessionKind = sessionKind(req); }
    catch { return res.status(400).json({ error: "Invalid session kind" }); }
    try {
      req.session = await sessionService.authenticate(req.headers.cookie || "", req.sessionKind);
      req.user = req.session?.user || null;
      return next();
    } catch (error) { return next(error); }
  }
}

export const authMiddleware = createAuthMiddleware();
