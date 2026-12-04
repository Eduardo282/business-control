import { useState } from "react";
import { sendQuoteEmailApi } from "../../../../actionsAPI/quotes.api";
import { notificationService } from "../../../../services/notificationService";
import { getQuoteFolio } from "./useQuotePdf";
import { emailNotice, isEmailDeliveryPending, waitForEmailDelivery } from "../../../../actionsAPI/email.api";

export function useQuoteEmail(quote, _buildPdfFromSnapshot, onQuoteSent) {
  const [showEmailModal, setShowEmailModal] = useState(false);
  const [sendingEmail, setSendingEmail] = useState(false);
  const [emailError, setEmailError] = useState("");
  const [emailSuccess, setEmailSuccess] = useState("");
  const [emailNoticeType, setEmailNoticeType] = useState("success");
  const [pendingEmailDraft, setPendingEmailDraft] = useState(null);

  const [sendingToContact, setSendingToContact] = useState(false);
  const [quickNotice, setQuickNotice] = useState(null);

  const buildContactEmailMessage = (contactName, totalWithTax) => {
    const quoteFolioLabel = getQuoteFolio(quote);
    return `Estimado ${contactName || "cliente"},\n\nAdjunto encontrará la cotización ${
      quoteFolioLabel
    } por un total de $${Number(totalWithTax || 0).toLocaleString("es-MX", {
      minimumFractionDigits: 2,
    })}.\n\nQuedo a su disposición para agendar y revisar si es necesario
cualquier ajuste que considere necesario..\n\nSaludos,\n${
      quote?.user?.full_name || "Equipo de Ventas"
    }`;
  };

  const applyManualReceipt = (result) => {
    const notice = emailNotice(result);
    if (notice.type === "error" || (notice.type === "success" && result.email_sent_at)) setPendingEmailDraft(null);
    if (notice.type === "error") throw new Error(result?.message || notice.title);
    setEmailNoticeType(notice.type);
    setEmailSuccess(result.message || notice.title);
    if (notice.type === "success" && result.email_sent_at) {
      onQuoteSent?.(result);
      setTimeout(() => setShowEmailModal(false), 2000);
    }
  };

  const handleSendEmail = async ({ emailTo, emailMessage }) => {
    const hasPendingDraft = pendingEmailDraft?.quote_id === quote.id;
    const draft = hasPendingDraft ? pendingEmailDraft
      : { quote_id: quote.id, contact_email: emailTo, message: emailMessage };
    if (!draft.contact_email) {
      setEmailError("Debes ingresar o seleccionar un correo");
      return;
    }

    setSendingEmail(true);
    setEmailError("");
    setEmailSuccess("");
    setPendingEmailDraft(draft);

    try {
      const result = await sendQuoteEmailApi(draft);
      if (!result?.delivery_status && !result?.success) throw new Error(result?.message || "No se pudo confirmar el envío.");
      applyManualReceipt(result);
      if (result?.job_id && isEmailDeliveryPending(result)) {
        waitForEmailDelivery(result).then((settled) => {
          if (settled && settled !== result) applyManualReceipt(settled);
        }).catch(() => {});
      }
    } catch (e) {
      const rejectedBeforeEnqueue = ["BAD_USER_INPUT", "EMAIL_PAYLOAD_INVALID", "EMAIL_RECIPIENT_INVALID",
        "EMAIL_OUTBOX_NOT_CONFIGURED", "PDF_BUSY", "PDF_TIMEOUT", "PDF_UNAVAILABLE", "PDF_RENDER_FAILED"].includes(e.code);
      if (!hasPendingDraft && rejectedBeforeEnqueue) setPendingEmailDraft(null);
      setEmailError(e.message || "Error al enviar correo");
    } finally {
      setSendingEmail(false);
    }
  };

  const handleSendToQuoteContact = async () => {
    const preferredContact =
      quote?.contact?.email ?
        quote.contact
      : (quote?.client?.contacts || []).find((c) => c.email);

    if (!preferredContact?.email) {
      notificationService.error(
        "Sin correo de contacto",
        "Esta cotización no tiene un correo de contacto para envío."
      );
      return;
    }

    setSendingToContact(true);
    try {
      const totalWithTax = Number(quote?.total) || 0;
      const receipt = await sendQuoteEmailApi({
        quote_id: quote.id,
        contact_email: preferredContact.email,
        message: buildContactEmailMessage(preferredContact.full_name, totalWithTax),
      });
      if (!receipt?.delivery_status && !receipt?.success) throw new Error(receipt?.message || "No se pudo confirmar el envío.");
      const notice = emailNotice(receipt);
      if (notice.type === "error") throw new Error(receipt?.message || notice.title);
      if (notice.type === "success" && receipt.email_sent_at) {
        onQuoteSent?.(receipt);
        notificationService.success(
          "Cotización enviada",
          receipt.message || `Cotización enviada correctamente a ${preferredContact.email}.`
        );
      } else {
        notificationService.warning(
          notice.title,
          receipt.message || "Consulta el estado antes de reenviar."
        );
        if (receipt?.job_id && isEmailDeliveryPending(receipt)) {
          waitForEmailDelivery(receipt).then((settled) => {
            if (settled?.delivery_status === "accepted" && settled.email_sent_at) {
              onQuoteSent?.(settled);
              notificationService.success(
                "Cotización enviada",
                settled.message || `Cotización enviada correctamente a ${preferredContact.email}.`
              );
            }
          }).catch(() => {});
        }
      }
    } catch (e) {
      notificationService.error(
        "Error al enviar",
        e.message || "No se pudo enviar el correo al contacto."
      );
    } finally {
      setSendingToContact(false);
    }
  };

  return {
    showEmailModal,
    setShowEmailModal,
    sendingEmail,
    emailError,
    setEmailError,
    emailSuccess,
    emailNoticeType,
    pendingEmailDraft: pendingEmailDraft?.quote_id === quote?.id ? pendingEmailDraft : null,
    setEmailSuccess,
    sendingToContact,
    quickNotice,
    setQuickNotice,
    handleSendEmail,
    handleSendToQuoteContact,
    buildContactEmailMessage,
  };
}
