import { useEffect, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { X, Lock, Tag } from "@icons";
import { updateContactApi } from "../../../actionsAPI/contacts.api";
import { notificationService } from "../../../services/notificationService";
import { emailNotice, getEmailDeliveryApi, getPortalAccessEmailDeliveryApi } from "../../../actionsAPI/email.api";

// Memory only: retain credentials across modal retries, never browser storage.
const pendingAccess = new Map();

export const ManagePortalModal = ({ contact, onClose }) => {
  const [access, setAccess] = useState(contact.has_portal_access);
  const [saving, setSaving] = useState(false);
  const [delivery, setDelivery] = useState(null);
  const changed = useRef(false);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    let canceled = false;
    setAccess(Boolean(contact.has_portal_access));
    if (pendingAccess.get(contact.id)?.has_portal_access === Boolean(contact.has_portal_access)) {
      pendingAccess.delete(contact.id);
    }
    if (contact.has_portal_access) {
      getPortalAccessEmailDeliveryApi(contact.id).then((result) => {
        if (!canceled) setDelivery(result);
      }).catch(() => {});
    }
    return () => { canceled = true; };
  }, [contact.id, contact.has_portal_access]);

  const generatePassword = () => {
    return Array.from(crypto.getRandomValues(new Uint8Array(16)), (value) => value.toString(16).padStart(2, "0")).join("");
  };

  const handleSaveAccess = async () => {
    if (saving) return;
    setSaving(true);

    try {
      let intent = pendingAccess.get(contact.id);
      if (intent?.has_portal_access === Boolean(access)) {
        pendingAccess.delete(contact.id);
        intent = null;
      }
      if (!intent) {
        intent = { has_portal_access: !access, portal_password: !access ? generatePassword() : undefined,
          request_id: crypto.randomUUID() };
        pendingAccess.set(contact.id, intent);
      }
      const result = await updateContactApi(contact.id, intent);
      if (!result || typeof result.has_portal_access !== "boolean") throw new Error("No se confirmó el estado del acceso.");
      pendingAccess.delete(contact.id);
      if (!mounted.current) return;
      changed.current = true;
      setAccess(result.has_portal_access);
      setDelivery(result.email_delivery);
      // Commit the parent's modal removal before SweetAlert opens; do not await its refresh.
      flushSync(() => { onClose(true); });
      if (result.email_delivery) {
        const notice = emailNotice(result.email_delivery);
        notificationService[notice.type](notice.title, result.email_delivery.message);
      } else if (result.has_portal_access) {
        notificationService.warning("Acceso habilitado", "No se confirmó el estado del correo.");
      } else {
        notificationService.success(
          "Acceso revocado",
          "El acceso al portal fue revocado correctamente."
        );
      }
      return;
    } catch (e) {
      if (!mounted.current) return;
      notificationService.error(
        "Error",
        e.message || "No se pudo actualizar el acceso del portal."
      );
    } finally { if (mounted.current) setSaving(false); }
  };

  const refreshDelivery = async () => {
    setSaving(true);
    try { setDelivery(await getEmailDeliveryApi(delivery.job_id)); }
    catch { notificationService.error("Error", "No se pudo consultar el correo."); }
    finally { setSaving(false); }
  };

  return createPortal(
    <div
      style={{ zIndex: 9999 }}
      className="fixed inset-0 bg-black/50 dark:bg-black/75 flex items-center justify-center p-4 backdrop-blur-sm animate-fade-in">
      <div className="bg-[#1a2b4c] dark:bg-blue-950 rounded-2xl shadow-2xl dark:shadow-black/60 w-full max-w-lg overflow-hidden flex flex-col border border-white/15 dark:border-white/10">
        {/* Header del modal */}
        <div className="px-6 py-4 border-b border-white/10 dark:border-white/10 flex items-center justify-between bg-[#1a2b4c] dark:bg-blue-950 rounded-t-2xl">
          <div>
            <h2 className="text-lg font-semibold text-white dark:text-white flex items-center gap-2">
              Portal del Contacto
            </h2>
            <div className="text-sm text-zinc-300 dark:text-zinc-300 mt-1">
              {" "}
              <span className="text-white dark:text-white font-medium">
                {contact.full_name}
              </span>
            </div>
          </div>
          <button
            onClick={() => onClose(changed.current)}
            disabled={saving}
            aria-label="Cerrar"
            className="size-8 flex items-center justify-center rounded-lg text-zinc-400 dark:text-zinc-400 hover:text-white dark:hover:text-white hover:bg-white/10 dark:hover:bg-white/10 transition-colors focus:outline-none focus:ring-2 focus:ring-white/40 dark:focus:ring-white/40">
            <X size={18} />
          </button>
        </div>

        {/* Body del modal */}
        <div className="p-6 space-y-6 bg-zinc-50/50 dark:bg-dark-900/60 rounded-b-2xl">
          <div className="p-5 rounded-2xl bg-white dark:bg-dark-800 border border-zinc-200 dark:border-dark-700 shadow-sm dark:shadow-black/20 relative overflow-hidden">
            {/* Decoration */}
            <div className="absolute top-0 right-0 size-32 bg-[#2277B4]/10 dark:bg-blue-400/10 blur-2xl -translate-y-1/2 translate-x-1/2 rounded-full"></div>

            <h3 className="font-semibold text-[#1a2b4c] dark:text-zinc-100 mb-6 flex items-center gap-2 relative z-10">
              <span className="text-lg text-[#2277B4] dark:text-blue-300">
                <Lock size={20} />
              </span>{" "}
              Credenciales de Acceso
            </h3>

            <div className="space-y-6 relative z-10">
              <p className="text-sm text-zinc-600 dark:text-zinc-300">
                Al habilitar el acceso, se generará una{" "}
                <strong>nueva contraseña automática</strong> y se pondrá en cola un
                correo electrónico al contacto.
              </p>

              <button
                onClick={handleSaveAccess}
                disabled={saving}
                className={`w-full justify-center text-white dark:text-white shadow-lg dark:shadow-black/30 py-3 rounded-xl font-bold mt-4 border-0 disabled:bg-zinc-400 disabled:text-zinc-100 dark:disabled:bg-dark-700 dark:disabled:text-zinc-500 disabled:hover:bg-zinc-400 dark:disabled:hover:bg-dark-700 ${saving ? "opacity-70 cursor-not-allowed" : ""} ${access ? "bg-red-600 hover:bg-red-700 shadow-red-200 dark:bg-red-700 dark:hover:bg-red-600 dark:shadow-black/30" : "bg-[#2277B4] hover:bg-[#125280] shadow-[#2277B450] dark:bg-blue-700 dark:hover:bg-blue-600 dark:shadow-black/30"}`}>
                {saving ?
                  "Procesando…"
                : access ?
                  "Revocar acceso al portal"
                : "Habilitar acceso al portal"}
              </button>
              {delivery && <div role="status" className="text-sm text-zinc-700 dark:text-zinc-200">
                <p>{emailNotice(delivery).title}. {delivery.message}</p>
                {delivery.job_id && <button type="button" disabled={saving} onClick={refreshDelivery}
                  className="mt-2 underline">Consultar estado del correo</button>}
              </div>}
            </div>
          </div>

          <div className="p-5 rounded-2xl bg-white dark:bg-dark-800 border border-zinc-200 dark:border-dark-700 shadow-sm dark:shadow-black/20 relative overflow-hidden">
            <h3 className="font-semibold text-[#1a2b4c] dark:text-zinc-100 mb-2 flex items-center gap-2 text-sm">
              <span className="text-lg text-[#2277B4] dark:text-blue-300">
                <Tag size={20} />
              </span>{" "}
              Enviar Oferta Rápida a: {contact.full_name}
            </h3>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mb-4">
              Notificar al contacto sobre una promoción especial.
            </p>

            <div className="flex gap-2">
              <input
                type="text"
                placeholder="Ej. Descuento del 10% en renovación"
                className="flex-1 px-3 py-2 rounded-lg text-sm border border-zinc-300 dark:border-dark-700 bg-zinc-50 dark:bg-dark-900 focus:outline-none focus:ring-2 focus:ring-[#2277B4]/30 dark:focus:ring-blue-400/30 focus:border-[#2277B4] dark:focus:border-blue-400 transition-all placeholder:text-zinc-400 dark:placeholder:text-zinc-500 text-zinc-800 dark:text-zinc-100"
              />
              <button className="px-4 py-2 rounded-lg bg-white dark:bg-dark-700 border border-zinc-300 dark:border-dark-700 hover:bg-zinc-50 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 text-xs font-bold transition-colors shadow-sm dark:shadow-black/20 focus:outline-none focus:ring-2 focus:ring-[#2277B4]/30 dark:focus:ring-blue-400/30">
                Enviar
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
};
