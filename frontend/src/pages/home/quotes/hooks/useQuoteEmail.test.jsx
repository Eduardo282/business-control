import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sendQuoteEmailApi } from "../../../../actionsAPI/quotes.api";
import { notificationService } from "../../../../services/notificationService";
import { useQuoteEmail } from "./useQuoteEmail";

vi.mock("../../../../actionsAPI/quotes.api", () => ({ sendQuoteEmailApi: vi.fn() }));
vi.mock("../../../../services/notificationService", () => ({ notificationService: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
vi.mock("./useQuotePdf", () => ({ getQuoteFolio: (quote) => quote.folio }));

const quote = { id: 1, folio: "ABC123", total: 116, contact: { full_name: "Test Contact", email: "contact@example.test" } };
const codes = ["PDF_BUSY", "PDF_TIMEOUT", "PDF_UNAVAILABLE", "PDF_RENDER_FAILED", "EMAIL_BUSY", "EMAIL_NOT_CONFIGURED", "EMAIL_REJECTED", "EMAIL_UNCONFIRMED"];
beforeEach(() => { vi.clearAllMocks(); });
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

describe("PDF and SMTP failures before quote email confirmation", () => {
  it("a durable queued result stays visible as a warning without marking the quote sent", async () => {
    const receipt = { success: false, delivery_status: "queued", job_id: "job", email_sent_at: null, message: "Pending SMTP" };
    sendQuoteEmailApi.mockResolvedValueOnce(receipt);
    const onQuoteSent = vi.fn();
    const { result } = renderHook(() => useQuoteEmail(quote, undefined, onQuoteSent));
    act(() => result.current.setShowEmailModal(true));
    await act(async () => result.current.handleSendEmail({ emailTo: quote.contact.email, emailMessage: "text" }));
    expect(result.current.emailSuccess).toBe(receipt.message);
    expect(result.current.emailNoticeType).toBe("warning");
    expect(result.current.emailError).toBe("");
    expect(result.current.showEmailModal).toBe(true);
    expect(onQuoteSent).not.toHaveBeenCalled();
  });

  it("a quick queued email announces pending rather than success or failure", async () => {
    sendQuoteEmailApi.mockResolvedValueOnce({ success: false, delivery_status: "queued", email_sent_at: null, message: "Pending SMTP" });
    const onQuoteSent = vi.fn();
    const { result } = renderHook(() => useQuoteEmail(quote, undefined, onQuoteSent));
    await act(async () => result.current.handleSendToQuoteContact());
    expect(notificationService.warning).toHaveBeenCalledOnce();
    expect(notificationService.success).not.toHaveBeenCalled();
    expect(notificationService.error).not.toHaveBeenCalled();
    expect(onQuoteSent).not.toHaveBeenCalled();
  });

  it("pending manual intent survives closing and reopening with changed form fields", async () => {
    sendQuoteEmailApi.mockResolvedValue({ success: false, delivery_status: "queued", job_id: "job", email_sent_at: null });
    const { result } = renderHook(() => useQuoteEmail(quote));
    await act(async () => result.current.handleSendEmail({ emailTo: "custom@example.test", emailMessage: "custom message" }));
    act(() => result.current.setShowEmailModal(false));
    act(() => result.current.setShowEmailModal(true));
    await act(async () => result.current.handleSendEmail({ emailTo: quote.contact.email, emailMessage: "default message" }));
    expect(sendQuoteEmailApi.mock.calls[1][0]).toEqual(sendQuoteEmailApi.mock.calls[0][0]);
    expect(result.current.pendingEmailDraft.message).toBe("custom message");
  });

  it("lost HTTP response retains the original manual payload for recovery", async () => {
    sendQuoteEmailApi.mockRejectedValueOnce(Object.assign(new Error("network lost"), { code: "EMAIL_UNCONFIRMED" }))
      .mockResolvedValueOnce({ success: false, delivery_status: "queued", job_id: "job", email_sent_at: null });
    const { result } = renderHook(() => useQuoteEmail(quote));
    await act(async () => result.current.handleSendEmail({ emailTo: "custom@example.test", emailMessage: "custom message" }));
    await act(async () => result.current.handleSendEmail({ emailTo: quote.contact.email, emailMessage: "different message" }));
    expect(sendQuoteEmailApi.mock.calls[1][0]).toEqual(sendQuoteEmailApi.mock.calls[0][0]);
  });

  it("status lookup errors never release an unresolved manual intent", async () => {
    sendQuoteEmailApi.mockResolvedValueOnce({ success: false, delivery_status: "queued", job_id: "job", email_sent_at: null })
      .mockRejectedValueOnce(Object.assign(new Error("status lookup failed"), { code: "GRAPHQL_ERROR" }))
      .mockResolvedValueOnce({ success: false, delivery_status: "queued", job_id: "job", email_sent_at: null });
    const { result } = renderHook(() => useQuoteEmail(quote));
    const original = { emailTo: "custom@example.test", emailMessage: "custom message" };
    await act(async () => result.current.handleSendEmail(original));
    await act(async () => result.current.handleSendEmail(original));
    expect(result.current.pendingEmailDraft.message).toBe(original.emailMessage);
    await act(async () => result.current.handleSendEmail({ emailTo: quote.contact.email, emailMessage: "default message" }));
    expect(sendQuoteEmailApi.mock.calls[2][0]).toEqual(sendQuoteEmailApi.mock.calls[0][0]);
  });

  it.each(codes)("manual email shows %s without a sent callback or success state", async (code) => {
    const failure = Object.assign(new Error(`PDF error: ${code}`), { code });
    sendQuoteEmailApi.mockRejectedValueOnce(failure);
    const onQuoteSent = vi.fn();
    const { result } = renderHook(() => useQuoteEmail(quote, undefined, onQuoteSent));
    act(() => result.current.setShowEmailModal(true));
    await act(async () => result.current.handleSendEmail({ emailTo: quote.contact.email, emailMessage: "text" }));
    expect(result.current.emailError).toBe(failure.message);
    expect(result.current.emailSuccess).toBe("");
    expect(result.current.showEmailModal).toBe(true);
    expect(result.current.sendingEmail).toBe(false);
    expect(onQuoteSent).not.toHaveBeenCalled();
  });

  it.each(codes)("quick contact email shows %s without announcing success", async (code) => {
    const failure = Object.assign(new Error(`PDF error: ${code}`), { code });
    sendQuoteEmailApi.mockRejectedValueOnce(failure);
    const onQuoteSent = vi.fn();
    const { result } = renderHook(() => useQuoteEmail(quote, undefined, onQuoteSent));
    await act(async () => result.current.handleSendToQuoteContact());
    expect(notificationService.error).toHaveBeenCalledWith("Error al enviar", failure.message);
    expect(notificationService.success).not.toHaveBeenCalled();
    expect(onQuoteSent).not.toHaveBeenCalled();
    expect(result.current.sendingToContact).toBe(false);
  });

  it("successful contact email keeps its existing payload and notification", async () => {
    const sent = { success: true, email_sent_at: "2026-09-24T00:00:00.000Z" };
    sendQuoteEmailApi.mockResolvedValueOnce(sent);
    const onQuoteSent = vi.fn();
    const { result } = renderHook(() => useQuoteEmail(quote, undefined, onQuoteSent));
    await act(async () => result.current.handleSendToQuoteContact());
    expect(sendQuoteEmailApi).toHaveBeenCalledWith(expect.objectContaining({ quote_id: 1, contact_email: quote.contact.email }));
    expect(onQuoteSent).toHaveBeenCalledWith(sent);
    expect(notificationService.success).toHaveBeenCalledOnce();
    expect(notificationService.error).not.toHaveBeenCalled();
  });

  it("manual email stays pending until the receipt and displays the server message", async () => {
    vi.useFakeTimers();
    let release;
    sendQuoteEmailApi.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
    const onQuoteSent = vi.fn();
    const { result } = renderHook(() => useQuoteEmail(quote, undefined, onQuoteSent));
    let pending;
    act(() => {
      result.current.setShowEmailModal(true);
      pending = result.current.handleSendEmail({ emailTo: quote.contact.email, emailMessage: "text" });
    });
    expect(result.current.sendingEmail).toBe(true);
    expect(result.current.emailSuccess).toBe("");
    expect(onQuoteSent).not.toHaveBeenCalled();
    const receipt = { success: true, message: "SMTP accepted", email_sent_at: "2026-09-24T00:00:00.000Z" };
    await act(async () => { release(receipt); await pending; });
    expect(result.current.emailSuccess).toBe(receipt.message);
    expect(onQuoteSent).toHaveBeenCalledWith(receipt);
  });

  it("manual accepted-but-unrecorded email keeps the warning visible without changing quote state", async () => {
    vi.useFakeTimers();
    const receipt = { success: true, email_sent_at: null, message: "Accepted; record failed. Do not resend." };
    sendQuoteEmailApi.mockResolvedValueOnce(receipt);
    const onQuoteSent = vi.fn();
    const { result } = renderHook(() => useQuoteEmail(quote, undefined, onQuoteSent));
    act(() => result.current.setShowEmailModal(true));
    await act(async () => result.current.handleSendEmail({ emailTo: quote.contact.email, emailMessage: "text" }));
    act(() => vi.advanceTimersByTime(3000));
    expect(result.current.emailSuccess).toBe(receipt.message);
    expect(result.current.showEmailModal).toBe(true);
    expect(onQuoteSent).not.toHaveBeenCalled();
  });

  it("quick accepted-but-unrecorded email shows a warning without inventing a timestamp", async () => {
    const receipt = { success: true, email_sent_at: null, message: "Accepted; record failed. Do not resend." };
    sendQuoteEmailApi.mockResolvedValueOnce(receipt);
    const onQuoteSent = vi.fn();
    const { result } = renderHook(() => useQuoteEmail(quote, undefined, onQuoteSent));
    await act(async () => result.current.handleSendToQuoteContact());
    expect(notificationService.warning).toHaveBeenCalledWith("Correo aceptado; registro pendiente", receipt.message);
    expect(notificationService.success).not.toHaveBeenCalled();
    expect(notificationService.error).not.toHaveBeenCalled();
    expect(onQuoteSent).not.toHaveBeenCalled();
  });

  it.each(["manual", "quick"])("%s email never treats an unsuccessful response as sent", async (mode) => {
    sendQuoteEmailApi.mockResolvedValueOnce({ success: false, message: "Not sent" });
    const onQuoteSent = vi.fn();
    const { result } = renderHook(() => useQuoteEmail(quote, undefined, onQuoteSent));
    await act(async () => mode === "manual"
      ? result.current.handleSendEmail({ emailTo: quote.contact.email, emailMessage: "text" })
      : result.current.handleSendToQuoteContact());
    expect(onQuoteSent).not.toHaveBeenCalled();
    expect(result.current.emailSuccess).toBe("");
    expect(notificationService.success).not.toHaveBeenCalled();
  });
});
