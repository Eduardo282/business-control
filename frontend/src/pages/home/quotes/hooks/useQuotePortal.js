import { useState } from "react";
import { toggleQuotePortalApi, sendQuoteEmailApi } from "../../../../actionsAPI/quotes.api";
import { notificationService } from "../../../../services/notificationService";
import { getQuoteStatusAfterSend } from "../../../../utils/quoteStatus.js";
import { emailNotice } from "../../../../actionsAPI/email.api";

export function useQuotePortal(
  quote,
  setQuote,
  _buildPdfFromSnapshot,
  buildContactEmailMessage,
  setQuickNotice
) {
  const [showPortalModal, setShowPortalModal] = useState(false);
  const [portalError, setPortalError] = useState("");
  const [toggleLoading, setToggleLoading] = useState(false);

  const executeTogglePortal = async (status, contactId) => {
    setToggleLoading(true);
    try {
      if (!await toggleQuotePortalApi(quote.id, status, contactId)) throw new Error("No se confirmó el cambio de acceso.");
      setQuote((prev) => ({
        ...prev,
        is_sent_to_client_portal: status,
        status: status ? getQuoteStatusAfterSend(prev.status) : prev.status,
      }));
      return true;
    } catch (e) {
      notificationService.error("Error", "Error actualizando portal: " + e.message);
      return false;
    } finally {
      setToggleLoading(false);
    }
  };

  const handleTogglePortalTrigger = async () => {
    if (quote.is_sent_to_client_portal) {
      await executeTogglePortal(false, null);
      return;
    }
    setShowPortalModal(true);
  };

  const confirmSendToPortal = async (contactId, contact) => {
    if (!await executeTogglePortal(true, contactId)) return;

    if (contact?.email) {
      try {
        const totalWithTax = Number(quote?.total) || 0;
        const result = await sendQuoteEmailApi({
          quote_id: quote.id,
          contact_email: contact.email,
          message: buildContactEmailMessage(contact.full_name, totalWithTax),
        });
        const notice = emailNotice(result);
        if ((!result?.delivery_status && !result?.success) || notice.type === "error") {
          throw new Error(result?.message || "No se pudo confirmar el envío.");
        }
        notificationService.toast({
          title: `Portal habilitado. ${result.message || notice.title}`,
          icon: notice.type,
        });
      } catch (e) {
        setQuickNotice({
          type: "error",
          message: e.message || "Portal habilitado, pero no se pudo enviar el PDF al contacto.",
        });
      }
    }
    setShowPortalModal(false);
  };

  return {
    showPortalModal,
    setShowPortalModal,
    portalError,
    setPortalError,
    toggleLoading,
    executeTogglePortal,
    handleTogglePortalTrigger,
    confirmSendToPortal,
  };
}
