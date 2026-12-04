import { env } from "../config/env.js";

/**
 * Builds and validates a portal URL based on environment configuration.
 * Prioritizes env.PORTAL_URL, falling back to env.CORS_ORIGIN.
 *
 * @param {string} [path="/portal/login"] - Path within portal.
 * @returns {URL} Validated URL object.
 */
export function buildPortalUrl(path = "/portal/login") {
  const base = env.PORTAL_URL || env.CORS_ORIGIN || "http://localhost:5173";
  const url = new URL(path, base);
  const localHost = url.hostname.replace(/\.$/, "");
  const isLoopback =
    localHost === "localhost" ||
    localHost.endsWith(".localhost") ||
    localHost === "[::1]" ||
    localHost === "0.0.0.0" ||
    localHost.startsWith("127.");

  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    (env.NODE_ENV === "production" && (url.protocol !== "https:" || isLoopback))
  ) {
    throw new Error("La URL del portal no es valida.");
  }

  return url;
}
