import { timingSafeEqual } from "node:crypto";
import { env } from "../../config/env.js";
import { forbidden } from "../../errors/appErrors.js";
import { signPurposeToken, verifyPurposeToken } from "../../utils/jwt.js";

export const MASTER_GRANT_PURPOSE = "backoffice_user_management";

export function verifyMasterPasswordAction({ password }) {
  if (!env.MASTER_PASSWORD) {
    throw new Error("Error de configuracion: MASTER_PASSWORD no esta definida en el servidor.");
  }
  const provided = Buffer.from(String(password || ""));
  const expected = Buffer.from(env.MASTER_PASSWORD);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

export function createMasterGrantAction(input) {
  if (!verifyMasterPasswordAction(input)) return null;
  const token = signPurposeToken({}, MASTER_GRANT_PURPOSE, "15m");
  return {
    token,
    expiresAt: verifyPurposeToken(token, MASTER_GRANT_PURPOSE).exp * 1000,
  };
}

export function requireUserManagementAccess({ user, masterGrant } = {}) {
  if (user?.role === "ADMIN" && user.userId && !Object.hasOwn(user, "purpose")) return;
  try {
    verifyPurposeToken(masterGrant, MASTER_GRANT_PURPOSE);
  } catch {
    throw forbidden("Vuelve a verificar la contrasena maestra para administrar usuarios y roles.");
  }
}

export function requirePortalPasswordOwner(user, contactId) {
  if (
    !user || Object.hasOwn(user, "purpose") || user.role !== "CONTACT_PORTAL" ||
    !user.contactId || String(user.contactId) !== String(contactId)
  ) {
    throw forbidden("Solo puedes cambiar la contrasena de tu propia cuenta del portal.");
  }
}
