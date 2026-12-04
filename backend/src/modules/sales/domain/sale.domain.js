export function resolveUserId(user) {
  return user?.id || user?.userId || null;
}

export function buildSaleFolio(saleId) {
  return `VTA-${String(saleId).padStart(6, "0")}`;
}

export function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function buildSaleNotificationHtml({ contactName, folio, total }) {
  return `
    <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; color: #333;">
      <h2 style="color: #059669;">¡Venta Generada Exitosamente!</h2>
      <p>Hola <strong>${escapeHtml(contactName)}</strong>,</p>
      <p>Le notificamos que se ha generado la venta <strong>#${escapeHtml(folio)}</strong> por un total de <strong>$${total}</strong>.</p>
      <p>Esta venta ya se encuentra disponible para su consulta en su portal de cliente.</p>
      <hr style="border: none; border-top: 1px solid #eaeaea; margin: 20px 0;" />
      <p style="font-size: 12px; color: #666;">Gracias por su preferencia.</p>
    </div>
  `;
}

export function buildSaleEmailHtml({
  contactName,
  sellerName,
  sellerEmail,
  textMessage,
  folio,
  totalFormatted,
  itemCount,
  saleDate,
  valuePointsHtml,
}) {
  const htmlMessage = escapeHtml(textMessage).replace(/\n/g, "<br>");
  
  return `
    <div style="font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden; background-color: #ffffff;">
      <!-- HEADER -->
      <div style="background-color: #0f172a; padding: 28px 24px; text-align: center; border-bottom: 4px solid #34d399;">
        <h1 style="color: #ffffff; margin: 0; font-size: 24px; font-weight: 800; letter-spacing: 0.5px;">Business Control</h1>
        <p style="color: #94a3b8; margin: 6px 0 0; font-size: 12px; font-weight: 600; text-transform: uppercase; letter-spacing: 1.5px;">Confirmación de Venta</p>
      </div>

      <!-- BODY -->
      <div style="padding: 32px 28px;">
        <!-- Greeting -->
        <p style="color: #0f172a; font-size: 16px; margin: 0 0 20px 0; font-weight: 600;">
          Estimado/a ${contactName},
        </p>

        <!-- Executive Summary Box -->
        <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 20px; margin-bottom: 24px;">
          <div style="display: flex; justify-content: space-between; margin-bottom: 16px;">
            <div>
              <p style="margin: 0; font-size: 12px; color: #94a3b8; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px;">Venta</p>
              <p style="margin: 4px 0 0; font-size: 16px; color: #0f172a; font-weight: 700; font-family: 'Courier New', monospace;">${escapeHtml(folio)}</p>
            </div>
          </div>

          <!-- Total Highlight -->
          <div style="background-color: #0f172a; border-radius: 8px; padding: 16px 20px; text-align: center; margin-bottom: 16px;">
            <p style="margin: 0; font-size: 11px; color: #94a3b8; text-transform: uppercase; letter-spacing: 1px; font-weight: 600;">Total de la venta</p>
            <p style="margin: 6px 0 0; font-size: 28px; color: #34d399; font-weight: 800; font-family: 'Courier New', monospace;">${totalFormatted}</p>
            <p style="margin: 4px 0 0; font-size: 12px; color: #64748b;">${itemCount} concepto${itemCount !== 1 ? "s" : ""} · IVA incluido</p>
          </div>

          <!-- Sale Date -->
          <div style="text-align: center; padding: 8px 0;">
            <p style="margin: 0; font-size: 13px; color: #475569;">
              <strong style="color: #0f172a;">Fecha:</strong> ${saleDate}
            </p>
          </div>
        </div>

        ${
          valuePointsHtml
            ? `<!-- Value Points -->
        <div style="margin-bottom: 24px;">
          <p style="margin: 0 0 10px 0; font-size: 13px; font-weight: 700; color: #0f172a; text-transform: uppercase; letter-spacing: 0.5px;">Incluye:</p>
          <table style="width: 100%; border-collapse: collapse;">
            ${valuePointsHtml}
          </table>
          ${itemCount > 3 ? `<p style="margin: 8px 0 0; font-size: 12px; color: #94a3b8; font-style: italic;">y ${itemCount - 3} concepto${itemCount - 3 !== 1 ? "s" : ""} más.</p>` : ""}
        </div>`
            : ""
        }

        <!-- Custom Message -->
        <div style="background-color: #f8fafc; border-left: 4px solid #3b82f6; padding: 16px 20px; margin: 0 0 24px 0; border-radius: 0 8px 8px 0;">
          <p style="margin: 0; color: #334155; font-size: 14px; line-height: 1.7;">
            ${htmlMessage}
          </p>
        </div>

        <!-- Seller Signature -->
        <div style="border-top: 1px solid #e2e8f0; padding-top: 16px; margin-top: 8px;">
          <p style="margin: 0; font-size: 14px; font-weight: 700; color: #0f172a;">${sellerName}</p>
          <p style="margin: 2px 0 0; font-size: 13px; color: #64748b;">${sellerEmail}</p>
          <p style="margin: 2px 0 0; font-size: 12px; color: #94a3b8;">Business Control</p>
        </div>
      </div>

      <!-- EMAIL FOOTER -->
      <div style="background-color: #f8fafc; padding: 20px 28px; border-top: 1px solid #e2e8f0; text-align: center;">
        <p style="color: #1e293b; font-weight: 700; margin: 0 0 4px 0; font-size: 13px;">Business Control S.A. de C.V.</p>
        <p style="color: #64748b; margin: 0 0 12px 0; font-size: 12px;">Av. Vallarta #1234, Col. Americana, Guadalajara, Jalisco, CP 44100</p>
        <p style="color: #94a3b8; margin: 0; font-size: 11px; line-height: 1.5; padding-top: 12px; border-top: 1px dashed #cbd5e1;">
          Este documento confidencial es de uso exclusivo para las personas a las que va dirigido.<br>
          Si usted recibió este correo por error, por favor elimínelo y comuníquelo al remitente.
        </p>
      </div>
    </div>
  `;
}
