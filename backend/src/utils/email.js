import nodemailer from "nodemailer";
import addressparser from "nodemailer/lib/addressparser/index.js";
import { domainToASCII } from "node:url";
import { logger } from "./logger.js";
import { env } from "../config/env.js";
import { EmailDeliveryError } from "../errors/emailErrors.js";
export { enqueueEmail as sendEmail } from "../services/email/outbox.js";

/** @type {import('nodemailer').Transporter | null} */
let _transporter = null;
let pendingConfirmed = 0;
const MAX_PENDING_CONFIRMED = 8;

function normalizeAddress(value) {
  const address = String(typeof value === "string" ? value : value?.address || "").trim();
  const at = address.lastIndexOf("@");
  if (at < 1) return "";
  const domain = domainToASCII(address.slice(at + 1));
  return domain ? `${address.slice(0, at).toLowerCase()}@${domain.toLowerCase()}` : "";
}

function assertEmailAccepted(info, recipient) {
  const accepted = new Set((Array.isArray(info?.accepted) ? info.accepted : []).map(normalizeAddress).filter(Boolean));
  if (info?.rejected?.length) {
    throw new EmailDeliveryError(accepted.size ? "EMAIL_UNCONFIRMED" : "EMAIL_REJECTED");
  }
  // Use Nodemailer's parser so display names, groups and IDN domains still work.
  const expected = addressparser(recipient, { flatten: true }).map(normalizeAddress);
  if (info?.pending?.length || !expected.length || expected.some((address) => !address || !accepted.has(address))) {
    throw new EmailDeliveryError("EMAIL_UNCONFIRMED");
  }
}

/**
 * Lazy-initialized singleton SMTP transporter.
 * Reuses a single TCP connection pool per process.
 */
function getTransporter() {
  if (!_transporter) {
    _transporter = nodemailer.createTransport({
      host: env.SMTP_HOST || "smtp.gmail.com",
      port: env.SMTP_PORT || 465,
      secure: env.SMTP_PORT === 465,
      pool: true,
      maxConnections: 2,
      maxMessages: 100,
      // A disconnect may happen after acceptance; retrying can duplicate mail.
      maxRequeues: 0,
      dnsTimeout: 10000,
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
      auth: {
        user: env.SMTP_USER,
        pass: env.SMTP_PASS,
      },
    });
  }
  return _transporter;
}

// Only the outbox worker calls this transport boundary. All application callers enqueue.
export const deliverEmail = async (to, subject, text, html, attachments = [], { messageId } = {}) => {
  if (!env.SMTP_USER || !env.SMTP_PASS) {
    throw new EmailDeliveryError("EMAIL_NOT_CONFIGURED");
  }

  if (pendingConfirmed >= MAX_PENDING_CONFIRMED) {
    throw new EmailDeliveryError("EMAIL_BUSY");
  }
  pendingConfirmed += 1;
  try {
    const info = await getTransporter().sendMail({
      from: `"Business Control" <${env.SMTP_USER}>`,
      to,
      subject,
      text,
      html,
      attachments,
      ...(messageId ? { messageId } : {}),
      disableFileAccess: true,
      disableUrlAccess: true,
    });
    assertEmailAccepted(info, to);
    logger.info(`Mensaje aceptado por SMTP: ${info.messageId}`);
    return info;
  } catch (cause) {
    if (cause instanceof EmailDeliveryError) throw cause;
    // Nodemailer throws EENVELOPE here only when every RCPT was rejected.
    // Partial acceptance and failures during/after DATA are always ambiguous.
    if (cause.code === "EENVELOPE" && cause.command === "RCPT TO" && cause.rejected?.length && !cause.accepted?.length) {
      const responses = cause.rejectedErrors?.length ? cause.rejectedErrors : [cause];
      const temporary = responses.every((error) => error.responseCode >= 400 && error.responseCode < 500);
      throw new EmailDeliveryError(temporary ? "EMAIL_RETRYABLE" : "EMAIL_REJECTED", cause);
    }
    if (["ECONNECTION", "EDNS"].includes(cause.code) && cause.command === "CONN") {
      throw new EmailDeliveryError("EMAIL_RETRYABLE", cause);
    }
    throw new EmailDeliveryError("EMAIL_UNCONFIRMED", cause);
  } finally {
    pendingConfirmed -= 1;
  }
};

export function closeEmailTransport() {
  _transporter?.close();
  _transporter = null;
}
