import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { clearSession, hydrateSession } from "../../services/session";
import { getSaleApi, sendSaleEmailApi } from "../../actionsAPI/sales.api";
import { notificationService } from "../../services/notificationService";
import SaleDetail from "./SaleDetail";

import { waitForEmailDelivery } from "../../actionsAPI/email.api";

vi.mock("../../actionsAPI/sales.api", () => ({ getSaleApi: vi.fn(), sendSaleEmailApi: vi.fn(), toggleSalePortalApi: vi.fn() }));
vi.mock("../../actionsAPI/email.api", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, waitForEmailDelivery: vi.fn(actual.waitForEmailDelivery) };
});
vi.mock("../../actionsAPI/portal.api", () => ({ getPortalSaleApi: vi.fn() }));
vi.mock("../../utils/socketManager.js", () => ({ disconnectSocket: vi.fn() }));
vi.mock("../../services/notificationService", () => ({ notificationService: { warning: vi.fn(), success: vi.fn(), error: vi.fn(), toast: vi.fn() } }));
vi.mock("./sales/SalePreview", () => ({ default: ({ sale }) => <div data-testid="sale-state">{JSON.stringify({ status: sale.status, email_sent_at: sale.email_sent_at })}</div> }));
vi.mock("./sales/saleExport", () => ({ getSaleFolio: (sale) => sale.folio, exportSalePdf: vi.fn(), exportSaleWord: vi.fn() }));
const sale = { id: "email-sale", folio: "VTA-1", status: "ACEPTADA", total: 12,
  created_at: "2026-09-30T00:00:00Z", contact: { id: "1", email: "contact@example.test" }, email_sent_at: null };
let queryClient;
beforeEach(() => {
  vi.clearAllMocks(); getSaleApi.mockResolvedValue(sale);
  clearSession("admin"); hydrateSession("admin", { sessionId: "sale-session", user: { id: "admin" }, csrfToken: "csrf", expiresAt: "2030-01-01" });
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(() => queryClient.clear());
const mount = () => render(<QueryClientProvider client={queryClient}><MemoryRouter initialEntries={["/ventas/email-sale"]}><Routes><Route path="/ventas/:id" element={<SaleDetail />} /></Routes></MemoryRouter></QueryClientProvider>);

it("queued email preserves sale status and timestamp and displays a pending notice", async () => {
  sendSaleEmailApi.mockResolvedValue({ success: false, delivery_status: "queued", job_id: "job", email_sent_at: null, message: "Pending" });
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "Enviar al contacto" }));
  await waitFor(() => expect(notificationService.warning).toHaveBeenCalledWith("Correo pendiente", "Pending"));
  expect(screen.getByTestId("sale-state").textContent).toContain('"status":"ACEPTADA"');
  expect(screen.getByTestId("sale-state").textContent).toContain('"email_sent_at":null');
  expect(notificationService.success).not.toHaveBeenCalled();
});

it("accepted email refreshes the persisted server state instead of inventing a timestamp", async () => {
  const acceptedAt = "2026-09-30T01:02:03Z";
  sendSaleEmailApi.mockResolvedValue({ success: true, delivery_status: "accepted", email_sent_at: acceptedAt, message: "Accepted" });
  getSaleApi.mockResolvedValueOnce(sale).mockResolvedValueOnce({ ...sale, email_sent_at: acceptedAt });
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "Enviar al contacto" }));
  await waitFor(() => expect(notificationService.success).toHaveBeenCalled());
  expect(screen.getByTestId("sale-state").textContent).toContain(acceptedAt);
  expect(screen.getByTestId("sale-state").textContent).toContain('"status":"ACEPTADA"');
});

it("refresh failure preserves confirmed acceptance and makes the next action an explicit resend", async () => {
  const acceptedAt = "2026-09-30T01:02:03Z";
  sendSaleEmailApi.mockResolvedValue({ success: true, delivery_status: "accepted", email_sent_at: acceptedAt });
  getSaleApi.mockResolvedValueOnce(sale).mockRejectedValueOnce(new Error("refresh lost"));
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "Enviar al contacto" }));
  await waitFor(() => expect(notificationService.warning).toHaveBeenCalledWith("Correo aceptado", expect.any(String)));
  expect(screen.getByTestId("sale-state").textContent).toContain(acceptedAt);
  expect(screen.getByTestId("sale-state").textContent).toContain('"status":"ACEPTADA"');
  expect(screen.getByRole("button", { name: "Reenviar al contacto" })).toBeInTheDocument();
  expect(notificationService.error).not.toHaveBeenCalled();
});

it("queued email transitions to resend in real-time when outbox job settles", async () => {
  const acceptedAt = "2026-09-30T01:02:03Z";
  sendSaleEmailApi.mockResolvedValue({ success: false, delivery_status: "queued", job_id: "job-1", email_sent_at: null, message: "Pending" });
  waitForEmailDelivery.mockResolvedValueOnce({ success: true, delivery_status: "accepted", email_sent_at: acceptedAt, message: "Delivered" });
  getSaleApi.mockResolvedValueOnce(sale).mockResolvedValueOnce({ ...sale, email_sent_at: acceptedAt });
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "Enviar al contacto" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Reenviar al contacto" })).toBeInTheDocument());
  expect(screen.getByTestId("sale-state").textContent).toContain(acceptedAt);
  expect(notificationService.success).toHaveBeenCalledWith("Venta enviada", "Delivered");
});
