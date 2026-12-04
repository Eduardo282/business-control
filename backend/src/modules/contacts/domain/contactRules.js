import { determineStatus, isService, normalizeProductType } from "../../../utils/serviceStatus.js";

const SERVICE_ALLOWED_STATUS = new Set(["ACTIVE", "EXPIRED", "CANCELLED"]);
const PORTAL_ACCESS_LINK_TTL_MS = 24 * 60 * 60 * 1000;

export function unwrapId(idOrObj) {
  return typeof idOrObj === "object" && idOrObj !== null ? idOrObj.id : idOrObj;
}

export function unwrapClientId(clientIdOrObj) {
  return typeof clientIdOrObj === "object" && clientIdOrObj !== null
    ? (clientIdOrObj.client_id ?? clientIdOrObj.id)
    : clientIdOrObj;
}

export function normalizeStoredStatus(status) {
  const normalized = String(status || "").trim().toUpperCase();
  return SERVICE_ALLOWED_STATUS.has(normalized) ? normalized : "ACTIVE";
}

export function unwrapContactUpdate(id, input) {
  const targetId = typeof id === "object" && id?.id !== undefined ? id.id : id;
  const targetInput = typeof id === "object" && id?.input !== undefined ? id.input : (input || id || {});
  return { targetId, targetInput };
}

export function buildContactUpdateData({ full_name, email, phone, position_title, has_portal_access }) {
  const data = {};
  if (full_name !== undefined) data.full_name = full_name;
  if (email !== undefined) data.email = email;
  if (phone !== undefined) data.phone = phone;
  if (position_title !== undefined) data.position_title = position_title;
  if (has_portal_access !== undefined) data.has_portal_access = has_portal_access ? 1 : 0;
  return data;
}

export function shouldRevokePortalSessions(data) {
  return ["portal_password_hash", "email", "has_portal_access"].some((key) => Object.hasOwn(data, key));
}

export function portalAccessLinkExpiry(now = Date.now()) {
  return now + PORTAL_ACCESS_LINK_TTL_MS;
}

export function buildPortalAccessEmail({ contact, portalPassword, portalUrl }) {
  const subject = "¡Bienvenido a Business Control! - Tu Acceso al Portal";
  const text = `Hola ${contact.full_name},\n\nTe damos la bienvenida al portal de clientes de Business Control.\n\nTus credenciales de acceso:\n- Correo: ${contact.email}\n- Contraseña provisional: ${portalPassword}\n\nIngresa al portal aquí: ${portalUrl}\n\nPuedes cambiar tu contraseña al ingresar.\n\nSaludos,\nEl equipo de Business Control`;

  const html = `
      <div style="font-family: Arial, sans-serif; color: #333; max-width: 600px; margin: 0 auto;">
         <h2 style="color: #4f46e5;">¡Bienvenido, ${contact.full_name}!</h2>
         <p>Acabas de unirte al portal de clientes de <strong>Business Control</strong>, en donde disfrutarás de tus cotizaciones y podrás tener mejor comunicación con nosotros.</p>
         <div style="background-color: #f3f4f6; padding: 20px; border-radius: 8px; margin: 20px 0;">
           <p style="margin: 0; font-weight: bold;">Tus credenciales de acceso:</p>
           <table style="margin: 10px 0; border-collapse: collapse;">
             <tr>
               <td style="padding: 4px 12px 4px 0; font-weight: bold; color: #555;">Correo:</td>
               <td style="padding: 4px 0; font-family: monospace; color: #4f46e5;">${contact.email}</td>
             </tr>
             <tr>
               <td style="padding: 4px 12px 4px 0; font-weight: bold; color: #555;">Contraseña:</td>
               <td style="padding: 4px 0; font-size: 20px; font-family: monospace; color: #4f46e5;">${portalPassword}</td>
             </tr>
           </table>
         </div>
         <p>Ingresa al portal haciendo clic en el siguiente enlace:</p>
         <p style="margin: 16px 0;"><a href="${portalUrl}" style="display: inline-block; padding: 12px 24px; background-color: #4f46e5; color: #fff; text-decoration: none; border-radius: 8px; font-weight: bold;">Ir al Portal</a></p>
         <p style="font-size: 12px; color: #888;">O copia este enlace en tu navegador: <a href="${portalUrl}" style="color: #4f46e5;">${portalUrl}</a></p>
         <p>Puedes cambiar tu contraseña en tu portal al ingresar.</p>
         <hr style="border: 0; border-top: 1px solid #eee; margin: 20px 0;" />
         <p style="font-size: 12px; color: #888;">Si no solicitaste este acceso, por favor ignora este correo.</p>
      </div>
    `;

  return { subject, text, html };
}

export function isServiceAssignment(row) {
  return isService(row);
}

function toIsoOrNull(value) {
  return value && !isNaN(new Date(value)) ? new Date(value).toISOString() : null;
}

export function toServiceAssignmentView(row) {
  return {
    id: row.id,
    contact_id: row.contact_id,
    license_key: row.license_key,
    start_date: toIsoOrNull(row.start_date),
    expiration_date: toIsoOrNull(row.expiration_date),
    status: determineStatus(row.status, row.expiration_date),
    product: {
      id: row.product_id,
      folio: row.product_folio,
      name: row.product_name,
      category: row.product_category,
      description: row.product_description,
      current_price: row.current_price,
      is_active: Boolean(row.is_active),
      product_type: normalizeProductType(row),
    },
  };
}
