import express from "express";
import cors from "cors";
import helmet from "helmet";
import { createAuthMiddleware } from "../middlewares/auth.middleware.js";
import { sessions } from "../security/sessions.js";
import { allowedOrigins, createCsrfMiddleware, installSessionRoutes } from "../security/sessionHttp.js";
import clientsRoutes from "../routes/clients.routes.js";
import contactsRoutes from "../routes/contacts.routes.js";
import { parseTrustedProxyCidrs } from "../security/clientAddress.js";

export function createApp({ corsOrigin, trustedProxyCidrs = process.env.TRUSTED_PROXY_CIDRS || "", sessionService = sessions }) {
  const app = express();
  const origins = allowedOrigins(corsOrigin);
  const proxies = parseTrustedProxyCidrs(trustedProxyCidrs);
  app.set("trust proxy", proxies.length ? proxies : false);

  // Strict-Transport-Security (HSTS) para forzar HTTPS puro en navegadores
  app.use(
    helmet.hsts({
      maxAge: 31536000, // 1 año
      includeSubDomains: true,
      preload: true,
    })
  );

  // Control estricto de Caché para mitigar "Directivas de Control de Caché" de ZAP
  app.use((req, res, next) => {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");
    next();
  });

  // Interceptar y blindar cualquier Cookie generada mitigando "Cookie sin Flag" de ZAP
  app.use((req, res, next) => {
    const originalCookie = res.cookie;
    res.cookie = function (name, value, options) {
      const secureOptions = {
        ...options,
        httpOnly: true,
        secure: process.env.NODE_ENV === "production" || process.env.SESSION_COOKIE_SECURE === "true",
        sameSite: "strict",
      };
      return originalCookie.call(res, name, value, secureOptions);
    };
    next();
  });

  // Helmet security headers (Anti-Clickjacking y CSP)
  app.use(
    helmet({
      crossOriginEmbedderPolicy: false,
      contentSecurityPolicy: process.env.NODE_ENV === "production" ? undefined : false,
      frameguard: { action: "deny" },
      hidePoweredBy: true,
      noSniff: true,
    })
  );

  app.use(cors({ origin: (origin, done) => done(null, !origin || origins.has(origin)), credentials: true }));
  app.use(express.json({ limit: "50mb" }));
  app.use(createAuthMiddleware({ sessionService }));
  app.use(createCsrfMiddleware({ service: sessionService, origins }));
  installSessionRoutes(app, sessionService);
  app.use("/api/clients", clientsRoutes);
  app.use("/api/contacts", contactsRoutes);
  app.get("/health", (_req, res) => res.json({ ok: true }));

  return app;
}
