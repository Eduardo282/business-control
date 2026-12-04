import { useState } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { updateContactApi } from "../../../actionsAPI/contacts.api";
import { getEmailDeliveryApi, getPortalAccessEmailDeliveryApi } from "../../../actionsAPI/email.api";
import { notificationService } from "../../../services/notificationService";
import { ManagePortalModal } from "./ManagePortalModal";

vi.mock("../../../actionsAPI/contacts.api", () => ({ updateContactApi: vi.fn() }));
vi.mock("../../../actionsAPI/email.api", async (original) => ({ ...await original(), getEmailDeliveryApi: vi.fn(), getPortalAccessEmailDeliveryApi: vi.fn() }));
vi.mock("../../../services/notificationService", () => ({ notificationService: { error: vi.fn(), warning: vi.fn(), success: vi.fn() } }));
const contact = { id: "portal-mail-test", full_name: "Contact", has_portal_access: false };
const pending = { success: false, job_id: "portal-job", delivery_status: "queued", email_sent_at: null, message: "Pending welcome" };
beforeEach(() => { vi.resetAllMocks(); getPortalAccessEmailDeliveryApi.mockResolvedValue(null); });

function PortalHost({ contact: currentContact = contact, onClose }) {
  const [open, setOpen] = useState(true);
  return open && <ManagePortalModal contact={currentContact} onClose={(refresh) => {
    setOpen(false);
    return onClose(refresh);
  }} />;
}

it.each([
  [pending, "warning", "Correo pendiente"],
  [{ ...pending, delivery_status: "accepted" }, "warning", "Correo aceptado; registro pendiente"],
  [{ ...pending, success: true, delivery_status: "accepted", email_sent_at: "2026-09-30T00:00:00Z" }, "success", "Correo aceptado"],
  [{ ...pending, delivery_status: "uncertain" }, "warning", "Envío no confirmado"],
  [{ ...pending, delivery_status: "failed" }, "error", "Correo no enviado"],
  [undefined, "warning", "Acceso habilitado"],
])("unmounts before the %s notice without waiting for parent refresh", async (emailDelivery, type, title) => {
  updateContactApi.mockResolvedValue({ ...contact, has_portal_access: true, email_delivery: emailDelivery });
  let finishRefresh;
  const refresh = new Promise((resolve) => { finishRefresh = resolve; });
  const onClose = vi.fn(() => refresh);
  const modalAtNotification = [];
  notificationService[type].mockImplementation(() => {
    modalAtNotification.push(screen.queryByText("Portal del Contacto"));
  });
  render(<PortalHost onClose={onClose} />);
  fireEvent.click(screen.getByRole("button", { name: "Habilitar acceso al portal" }));
  await waitFor(() => expect(notificationService[type]).toHaveBeenCalledWith(title,
    emailDelivery?.message || "No se confirmó el estado del correo."));
  expect(modalAtNotification).toEqual([null]);
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(onClose).toHaveBeenCalledWith(true);
  expect(onClose.mock.invocationCallOrder[0]).toBeLessThan(notificationService[type].mock.invocationCallOrder[0]);
  expect(screen.queryByText("Portal del Contacto")).not.toBeInTheDocument();
  expect(Object.values(notificationService).reduce((total, notifier) => total + notifier.mock.calls.length, 0)).toBe(1);
  await act(async () => { finishRefresh(); await refresh; });
});

it("network retry retains the same password and request intent", async () => {
  updateContactApi.mockRejectedValueOnce(new Error("network lost")).mockResolvedValueOnce({ ...contact, has_portal_access: true, email_delivery: pending });
  const onClose = vi.fn();
  render(<PortalHost contact={{ ...contact, id: "portal-retry-test" }} onClose={onClose} />);
  fireEvent.click(screen.getByRole("button", { name: "Habilitar acceso al portal" }));
  await waitFor(() => expect(notificationService.error).toHaveBeenCalled());
  expect(onClose).not.toHaveBeenCalled();
  expect(notificationService.warning).not.toHaveBeenCalled();
  expect(notificationService.success).not.toHaveBeenCalled();
  expect(screen.getByText("Portal del Contacto")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Habilitar acceso al portal" }));
  await waitFor(() => expect(notificationService.warning).toHaveBeenCalledWith("Correo pendiente", pending.message));
  expect(updateContactApi.mock.calls[0][1]).toEqual(updateContactApi.mock.calls[1][1]);
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(onClose).toHaveBeenCalledWith(true);
});

it("revocation unmounts before its success notification", async () => {
  updateContactApi.mockResolvedValue({ ...contact, has_portal_access: false });
  const onClose = vi.fn();
  const modalAtNotification = [];
  notificationService.success.mockImplementation(() => {
    modalAtNotification.push(screen.queryByText("Portal del Contacto"));
  });
  render(<PortalHost contact={{ ...contact, has_portal_access: true }} onClose={onClose} />);
  fireEvent.click(screen.getByRole("button", { name: "Revocar acceso al portal" }));
  await waitFor(() => expect(notificationService.success).toHaveBeenCalledWith("Acceso revocado",
    "El acceso al portal fue revocado correctamente."));
  expect(modalAtNotification).toEqual([null]);
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(onClose).toHaveBeenCalledWith(true);
});

it("an unconfirmed response leaves the modal open and preserves the retry identity", async () => {
  updateContactApi.mockResolvedValueOnce({}).mockResolvedValueOnce({ ...contact, has_portal_access: true, email_delivery: pending });
  const onClose = vi.fn();
  render(<PortalHost contact={{ ...contact, id: "portal-unconfirmed-test" }} onClose={onClose} />);
  fireEvent.click(screen.getByRole("button", { name: "Habilitar acceso al portal" }));
  await waitFor(() => expect(notificationService.error).toHaveBeenCalledWith("Error", "No se confirmó el estado del acceso."));
  expect(onClose).not.toHaveBeenCalled();
  expect(notificationService.success).not.toHaveBeenCalled();
  expect(notificationService.warning).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Habilitar acceso al portal" }));
  await waitFor(() => expect(onClose).toHaveBeenCalledWith(true));
  expect(updateContactApi.mock.calls[1][1]).toEqual(updateContactApi.mock.calls[0][1]);
});

it.each(["confirmed", "rejected"])("ignores a late %s response after unmount", async (outcome) => {
  let resolveRequest;
  let rejectRequest;
  updateContactApi.mockReturnValue(new Promise((resolve, reject) => {
    resolveRequest = resolve;
    rejectRequest = reject;
  }));
  const onClose = vi.fn();
  const view = render(<PortalHost contact={{ ...contact, id: `portal-unmounted-${outcome}` }} onClose={onClose} />);
  fireEvent.click(screen.getByRole("button", { name: "Habilitar acceso al portal" }));
  view.unmount();
  await act(async () => {
    if (outcome === "confirmed") resolveRequest({ ...contact, has_portal_access: true, email_delivery: pending });
    else rejectRequest(new Error("late network failure"));
  });
  expect(onClose).not.toHaveBeenCalled();
  for (const notifier of Object.values(notificationService)) expect(notifier).not.toHaveBeenCalled();
});

it("reopening a contact loads durable mail status and refreshes it without new credentials", async () => {
  getPortalAccessEmailDeliveryApi.mockResolvedValue(pending);
  getEmailDeliveryApi.mockResolvedValue({ ...pending, success: true, delivery_status: "accepted", message: "Accepted welcome", email_sent_at: "2026-09-30T00:00:00Z" });
  render(<ManagePortalModal contact={{ ...contact, has_portal_access: true }} onClose={vi.fn()} />);
  await screen.findByText(/Pending welcome/);
  fireEvent.click(screen.getByRole("button", { name: /Consultar/ }));
  await screen.findByText(/Accepted welcome/);
  expect(updateContactApi).not.toHaveBeenCalled();
});

it("refreshed access reconciles a lost enable response before allowing revocation", async () => {
  const refreshedContact = { ...contact, id: "portal-opposite-test" };
  updateContactApi.mockRejectedValueOnce(new Error("response lost"))
    .mockResolvedValueOnce({ ...refreshedContact, has_portal_access: false });
  const first = render(<ManagePortalModal contact={refreshedContact} onClose={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Habilitar acceso al portal" }));
  await waitFor(() => expect(notificationService.error).toHaveBeenCalled());
  first.unmount();
  render(<ManagePortalModal contact={{ ...refreshedContact, has_portal_access: true }} onClose={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Revocar acceso al portal" }));
  await waitFor(() => expect(notificationService.success).toHaveBeenCalledWith("Acceso revocado", expect.any(String)));
  expect(updateContactApi.mock.calls[1][1].has_portal_access).toBe(false);
  expect(updateContactApi.mock.calls[1][1].portal_password).toBeUndefined();
  expect(updateContactApi.mock.calls[1][1].request_id).not.toBe(updateContactApi.mock.calls[0][1].request_id);
});
