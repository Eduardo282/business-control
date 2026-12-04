import { escapeHtml, buildSaleEmailHtml } from "../domain/sale.domain.js";

export function buildSaleEmailUseCase({ saleRepository, userRepository, pool, sendEmail }) {
  async function sendSaleEmailAction({ sale_id, contact_email, message, request_id }) {
    if (!contact_email) throw new Error("El correo de contacto es requerido.");

    const sale = await saleRepository.findSaleById(sale_id);
    if (!sale) throw new Error("Venta no encontrada.");

    const [items] = await pool.query(
      `SELECT si.product_id, si.quantity, p.name AS product_name
       FROM sale_items si
       LEFT JOIN products p ON p.id = si.product_id
       WHERE si.sale_id = ?
       ORDER BY si.id ASC`,
      [sale_id],
    );
    const seller = sale.user_id ? await userRepository.findUserWithRole(sale.user_id) : null;

    const folio = sale.folio || `#${sale.id}`;
    const subject = `Venta ${folio} - Business Control`;
    const textMessage = message || `Se generó la venta ${folio}.`;

    const contactName = escapeHtml(sale.contact_name || "Estimado cliente");
    const sellerName = escapeHtml(seller?.full_name || "Equipo de Ventas");
    const sellerEmail = escapeHtml(seller?.email || "ventas@businesscontrol.com");

    const totalNum = Number(sale.total || 0);
    const totalFormatted = `$${totalNum.toLocaleString("es-MX", { minimumFractionDigits: 2 })}`;
    const itemCount = items.length;

    const saleDate = sale.created_at
      ? new Date(sale.created_at).toLocaleDateString("es-MX", {
          day: "2-digit",
          month: "long",
          year: "numeric",
        })
      : "—";

    const topItems = items.slice(0, 3);
    const valuePointsHtml = topItems.length > 0
      ? topItems
          .map(
            (item) =>
              `<tr>
                <td style="padding: 6px 0; vertical-align: top; width: 20px; color: #34d399; font-size: 16px; font-weight: bold;">✓</td>
                <td style="padding: 6px 0; color: #334155; font-size: 14px;">${escapeHtml(item.product_name || `Producto #${item.product_id}`)} <span style="color: #94a3b8;">×${item.quantity || 1}</span></td>
              </tr>`,
          )
          .join("")
      : "";

    const html = buildSaleEmailHtml({
      contactName,
      sellerName,
      sellerEmail,
      textMessage,
      folio,
      totalFormatted,
      itemCount,
      saleDate,
      valuePointsHtml,
    });

    return sendEmail(contact_email, subject, textMessage, html, [], {
      kind: "sale",
      entityId: sale_id,
      requestId: request_id,
      guard: { documentKind: "sale", entityId: sale_id },
    });
  }

  return {
    sendSaleEmailAction,
  };
}
