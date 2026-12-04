import { renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { useQuoteDetail } from "./useQuoteDetail";

const state = vi.hoisted(() => ({ setQuote: vi.fn(), onSent: undefined, refresh: vi.fn() }));
vi.mock("../../../actionsAPI/quotes.api.js", () => ({ registerQuoteApi: vi.fn() }));
vi.mock("../../../context/NotificationContext.jsx", () => ({ useNotifications: () => ({ refreshNotifications: state.refresh }) }));
vi.mock("./hooks/useQuoteStatus.js", () => ({ useQuoteStatus: () => ({ quote: { id: 1 }, setQuote: state.setQuote }) }));
vi.mock("./hooks/useQuotePdf.js", () => ({ useQuotePdf: () => ({}), getQuoteFolio: vi.fn(), getQuoteFileToken: vi.fn() }));
vi.mock("./hooks/useQuoteEmail.js", () => ({ useQuoteEmail: (_quote, _pdf, callback) => { state.onSent = callback; return {}; } }));

beforeEach(() => vi.clearAllMocks());

it("does not fabricate a timestamp or commercial status without a persisted send", () => {
  renderHook(() => useQuoteDetail(1));
  for (const receipt of [undefined, { success: false }, { success: true, email_sent_at: null }]) state.onSent(receipt);
  expect(state.setQuote).not.toHaveBeenCalled();
});

it("uses the confirmed timestamp and preserves accepted/rejected business states", () => {
  renderHook(() => useQuoteDetail(1));
  state.onSent({ success: true, email_sent_at: "2026-09-24T00:00:00.000Z" });
  const update = state.setQuote.mock.calls[0][0];
  for (const status of ["ACEPTADA", "RECHAZADA", "PENDIENTE"]) {
    const current = { id: 1, status, notes: "unchanged" };
    expect(update(current)).toEqual({ ...current, status: status === "PENDIENTE" ? "ENVIADA" : status,
      email_sent_at: "2026-09-24T00:00:00.000Z" });
  }
  expect(update(null)).toBe(null);
  expect(state.refresh).toHaveBeenCalledOnce();
});
