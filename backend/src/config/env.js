import { readDbOptions, dbOptionErrors } from './dbOptions.js';

export const env = {
  ...readDbOptions(),
  NODE_ENV: process.env.NODE_ENV || "development",
  PORT: Number(process.env.PORT || 4000),
  JWT_SECRET: process.env.JWT_SECRET || "change-me",
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || "7d",
  SESSION_CSRF_SECRET: process.env.SESSION_CSRF_SECRET || process.env.JWT_SECRET || "change-me",
  SESSION_COOKIE_SECURE: process.env.SESSION_COOKIE_SECURE === "true",
  SESSION_TTL_MS: Number(process.env.SESSION_TTL_MS || 604800000),
  MYSQL_HOST: process.env.MYSQL_HOST || "localhost",
  MYSQL_PORT: Number(process.env.MYSQL_PORT || 3306),
  MYSQL_USER: process.env.MYSQL_USER || "root",
  MYSQL_PASSWORD: process.env.MYSQL_PASSWORD || "",
  MYSQL_DATABASE: process.env.MYSQL_DATABASE || "business_control",
  CORS_ORIGIN: process.env.CORS_ORIGIN || "http://localhost:5173",
  PORTAL_URL: process.env.PORTAL_URL || "",
  ZERO_BOUNCE_API_KEY: process.env.ZERO_BOUNCE_API_KEY || process.env.ZEROBOUNCE_API_KEY || "",
  LOG_LEVEL: process.env.LOG_LEVEL || "info",
  SMTP_HOST: process.env.SMTP_HOST || "smtp.gmail.com",
  SMTP_PORT: Number(process.env.SMTP_PORT || 465),
  SMTP_USER: process.env.SMTP_USER || "",
  SMTP_PASS: process.env.SMTP_PASS || "",
  EMAIL_OUTBOX_KEY: process.env.EMAIL_OUTBOX_KEY || "",
  EMAIL_WORKER_ENABLED: process.env.EMAIL_WORKER_ENABLED === "true",
  MASTER_PASSWORD: process.env.MASTER_PASSWORD || "",
};

export function validateEnv() {
  const errors = dbOptionErrors(env);
  const isProduction = env.NODE_ENV === "production";

  if (!Number.isFinite(env.PORT)) {
    errors.push("PORT must be a number");
  }
  if (!Number.isSafeInteger(env.SESSION_TTL_MS) || env.SESSION_TTL_MS < 60000 || env.SESSION_TTL_MS > 604800000) {
    errors.push("SESSION_TTL_MS must be between 60000 and 604800000");
  }

  if (!env.MYSQL_HOST) {
    errors.push("MYSQL_HOST is required");
  }

  if (!env.MYSQL_USER) {
    errors.push("MYSQL_USER is required");
  }

  if (!env.MYSQL_DATABASE) {
    errors.push("MYSQL_DATABASE is required");
  }

  if (isProduction) {
    if (!env.SESSION_CSRF_SECRET || env.SESSION_CSRF_SECRET === "change-me" || env.SESSION_CSRF_SECRET.length < 32) {
      errors.push("SESSION_CSRF_SECRET (or JWT_SECRET fallback) must contain at least 32 characters in production");
    }
    if (!/^[0-9a-f]{64}$/i.test(env.EMAIL_OUTBOX_KEY)) {
      errors.push("EMAIL_OUTBOX_KEY must contain 64 hexadecimal characters in production");
    }
    if (!env.JWT_SECRET || env.JWT_SECRET === "change-me") {
      errors.push("JWT_SECRET must be set to a secure key in production");
    }
    if (!env.MASTER_PASSWORD) {
      errors.push("MASTER_PASSWORD must be defined in production");
    }
    if (!env.ZERO_BOUNCE_API_KEY) {
      errors.push("ZERO_BOUNCE_API_KEY (or ZEROBOUNCE_API_KEY) must be defined in production");
    }
    if (!env.SMTP_USER || !env.SMTP_PASS) {
      errors.push("SMTP credentials (SMTP_USER/SMTP_PASS) are required in production");
    }
  }

  if (errors.length) {
    const message = `Invalid environment configuration:\n- ${errors.join("\n- ")}`;
    throw new Error(message);
  }
}
