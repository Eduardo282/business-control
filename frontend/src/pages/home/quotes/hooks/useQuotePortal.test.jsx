import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { sendQuoteEmailApi, toggleQuotePortalApi } from "../../../../actionsAPI/quotes.api";
import { notificationService } from "../../../../services/notificationService";
import { useQuotePortal } from "./useQuotePortal";

vi.mock("../../../../actionsAPI/quotes.api", () => ({ sendQuoteEmailApi: vi.fn(), toggleQuotePortalApi: vi.fn() }));
vi.mock("../../../../services/notificationService", () => ({ notificationService: { error: vi.fn(), toast: vi.fn() } }));
const quote = { id: 1, total: 116, status: "PENDIENTE", is_sent_to_client_portal: false };
const contact = { id: 2, full_name: "Contact", email: "contact@example.test" };
beforeEach(() => { vi.clearAllMocks(); toggleQuotePortalApi.mockResolvedValue(true); });

it("failed publication never queues an email or changes local quote state", async () => {
  toggleQuotePortalApi.mockResolvedValueOnce(false);
  const setQuote = vi.fn();
  const { result } = renderHook(() => useQuotePortal(quote, setQuote, undefined, () => "text", vi.fn()));
  await act(async () => result.current.confirmSendToPortal(2, contact));
  expect(sendQuoteEmailApi).not.toHaveBeenCalled();
  expect(setQuote).not.toHaveBeenCalled();
  expect(notificationService.error).toHaveBeenCalledOnce();
});

it("a pending email leaves publication successful but shows a delivery warning", async () => {
  const receipt = { success: false, delivery_status: "queued", email_sent_at: null, message: "Pending SMTP" };
  sendQuoteEmailApi.mockResolvedValueOnce(receipt);
  const setQuote = vi.fn();
  const notice = vi.fn();
  const { result } = renderHook(() => useQuotePortal(quote, setQuote, undefined, () => "text", notice));
  await act(async () => result.current.confirmSendToPortal(2, contact));
  expect(setQuote).toHaveBeenCalledOnce();
  expect(notice).not.toHaveBeenCalled();
  expect(notificationService.toast).toHaveBeenCalledWith({ title: `Portal habilitado. ${receipt.message}`, icon: "warning" });
});

it("SMTP failure does not undo a successful portal publication", async () => {
  const failure = new Error("SMTP failed");
  sendQuoteEmailApi.mockRejectedValueOnce(failure);
  const setQuote = vi.fn();
  const notice = vi.fn();
  const { result } = renderHook(() => useQuotePortal(quote, setQuote, undefined, () => "text", notice));
  await act(async () => result.current.confirmSendToPortal(2, contact));
  expect(setQuote).toHaveBeenCalledOnce();
  expect(setQuote.mock.calls[0][0](quote)).toEqual({ ...quote, status: "ENVIADA", is_sent_to_client_portal: true });
  expect(notice).toHaveBeenCalledWith({ type: "error", message: failure.message });
  expect(notificationService.toast).not.toHaveBeenCalled();
  expect(toggleQuotePortalApi).toHaveBeenCalledTimes(1);
});

it("an accepted email with no recorded timestamp shows a warning after publication", async () => {
  const receipt = { success: true, email_sent_at: null, message: "Accepted; record failed. Do not resend." };
  sendQuoteEmailApi.mockResolvedValueOnce(receipt);
  const { result } = renderHook(() => useQuotePortal(quote, vi.fn(), undefined, () => "text", vi.fn()));
  await act(async () => result.current.confirmSendToPortal(2, contact));
  expect(notificationService.toast).toHaveBeenCalledWith({ title: `Portal habilitado. ${receipt.message}`, icon: "warning" });
});

it("a successful recorded send preserves publication and displays the server message", async () => {
  const receipt = { success: true, email_sent_at: "2026-09-24T00:00:00.000Z", message: "SMTP accepted" };
  sendQuoteEmailApi.mockResolvedValueOnce(receipt);
  const { result } = renderHook(() => useQuotePortal(quote, vi.fn(), undefined, () => "text", vi.fn()));
  await act(async () => result.current.confirmSendToPortal(2, contact));
  expect(notificationService.toast).toHaveBeenCalledWith({ title: `Portal habilitado. ${receipt.message}`, icon: "success" });
});
