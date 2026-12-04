import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "../../config/env.js";
import {
  findContactById,
  findContactsByEmail,
  replacePortalPassword,
} from "../../repositories/contact.repository.js";
import { sendEmail } from "../../utils/email.js";
import { signPurposeToken, verifyPurposeToken } from "../../utils/jwt.js";
import { logger } from "../../utils/logger.js";
import { comparePassword, hashPassword } from "../../utils/password.js";
import { buildPortalUrl } from "../../utils/portalUrl.js";
import { requirePortalPasswordOwner } from "./authorization.js";
import { credentialDigest } from "../../services/email/outboxCrypto.js";

export const PORTAL_RESET_PURPOSE = "portal_password_reset";
const INVALID_RESET = "El enlace ha expirado o es invalido. Solicita uno nuevo.";

function validateNewPassword(newPassword) {
  if (!newPassword || newPassword.length < 6) {
    throw new Error("La nueva contraseña debe tener al menos 6 caracteres.");
  }
}

function hasPortalAccess(contact) {
  return Boolean(contact?.is_active && contact.has_portal_access);
}

// Bind reset links to the current credentials without exposing the password hash.
function credentialVersion(contact) {
  return createHmac("sha256", env.JWT_SECRET)
    .update(JSON.stringify(["portal-reset", String(contact.id), contact.portal_password_hash]))
    .digest("hex");
}

export async function changePortalPasswordAction({ contactId, currentPassword, newPassword }, user) {
  requirePortalPasswordOwner(user, contactId);
  validateNewPassword(newPassword);
  const contact = await findContactById(contactId);
  if (!hasPortalAccess(contact)) {
    throw new Error("Contacto no encontrado o sin acceso al portal.");
  }
  if (!contact.portal_password_hash || !await comparePassword(currentPassword, contact.portal_password_hash)) {
    throw new Error("La contraseña actual es incorrecta.");
  }
  const hash = await hashPassword(newPassword);
  if (!await replacePortalPassword(contact.id, contact.portal_password_hash, hash)) {
    throw new Error("Las credenciales cambiaron. Vuelve a iniciar sesion.");
  }
  return true;
}

export async function requestPortalPasswordResetAction({ email }) {
  try {
  const contacts = await findContactsByEmail(email);
  const contact = contacts.find(hasPortalAccess);
  if (!contact) return true;

  const resetToken = signPurposeToken({
    contactId: contact.id,
    credentialVersion: credentialVersion(contact),
  }, PORTAL_RESET_PURPOSE, "15m");
  const resetUrl = buildPortalUrl("/portal/reset-password");
  resetUrl.searchParams.set("token", resetToken);

  const subject = "Restablecer contraseña — Business Control";
  const text = `Hola ${contact.full_name},\n\nRecibimos una solicitud para restablecer tu contraseña del portal de Business Control.\n\nHaz clic en el siguiente enlace para crear una nueva contraseña:\n${resetUrl}\n\nEste enlace expira en 15 minutos.\n\nSi no solicitaste esto, ignora este correo.\n\nSaludos,\nEl equipo de Business Control`;

  const html = `
    <div style="font-family: Arial, sans-serif; color: #333; max-width: 600px; margin: 0 auto;">
       <h2 style="color: #4f46e5;">Restablecer contraseña</h2>
       <p>Hola <strong>${contact.full_name}</strong>,</p>
       <p>Recibimos una solicitud para restablecer tu contraseña del portal de <strong>Business Control</strong>.</p>
       <p style="margin: 24px 0;">
         <a href="${resetUrl}" style="display: inline-block; padding: 14px 28px; background-color: #235b42; color: #fff; text-decoration: none; border-radius: 8px; font-weight: bold; font-size: 16px;">Restablecer contraseña</a>
       </p>
       <p style="font-size: 12px; color: #888;">O copia este enlace en tu navegador:<br/><a href="${resetUrl}" style="color: #4f46e5; word-break: break-all;">${resetUrl}</a></p>
       <p style="font-size: 12px; color: #888;">Este enlace expira en 15 minutos.</p>
       <hr style="border: 0; border-top: 1px solid #eee; margin: 20px 0;" />
       <p style="font-size: 12px; color: #888;">Si no solicitaste esto, ignora este correo. Tu contraseña no cambiará.</p>
    </div>
  `;

  await sendEmail(contact.email, subject, text, html, [], {
    kind: "portal-reset", entityId: contact.id,
    identity: { credentialVersion: credentialVersion(contact), window: Math.floor(Date.now() / 60000) },
    guard: { contactId: contact.id, credentialDigest: credentialDigest(contact.portal_password_hash),
      expiresAt: Date.now() + 14 * 60 * 1000 },
  });
  } catch {
    // Account existence, configuration and queue failures share the same public response.
    logger.error("Portal password reset request could not be queued");
  }
  return true;
}

export async function resetPortalPasswordAction({ token, newPassword }) {
  validateNewPassword(newPassword);
  let payload;
  try {
    payload = verifyPurposeToken(token, PORTAL_RESET_PURPOSE);
    if (!payload.contactId || typeof payload.credentialVersion !== "string") throw new Error();
  } catch {
    throw new Error(INVALID_RESET);
  }
  const contact = await findContactById(payload.contactId);
  if (!hasPortalAccess(contact)) throw new Error(INVALID_RESET);
  const provided = Buffer.from(payload.credentialVersion);
  const expected = Buffer.from(credentialVersion(contact));
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    throw new Error(INVALID_RESET);
  }
  const hash = await hashPassword(newPassword);
  if (!await replacePortalPassword(contact.id, contact.portal_password_hash, hash)) {
    throw new Error(INVALID_RESET);
  }
  return true;
}
