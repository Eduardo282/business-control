import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { gql } from "../../utils/graphqlClient";
import { clearSession, hydrateSession } from "../../services/session";
import { bindSessionQueryClient, sessionQueryKey } from "../../services/sessionQueryCache";
import { notificationService } from "../../services/notificationService";
import SaleDetail from "./SaleDetail";

vi.mock("../../utils/graphqlClient", () => ({ gql: vi.fn() }));
vi.mock("../../utils/socketManager.js", () => ({ disconnectSocket: vi.fn() }));
vi.mock("../../services/notificationService", () => ({ notificationService: {
  warning: vi.fn(), success: vi.fn(), error: vi.fn(), toast: vi.fn(),
} }));
vi.mock("./sales/saleExport", () => ({ getSaleFolio: (sale) => sale.folio, exportSalePdf: vi.fn(), exportSaleWord: vi.fn() }));

const acceptedAt = "2026-09-30T01:02:03Z";
const sale = { id: "email-sale", folio: "VTA-1", status: "ACEPTADA", total: 12,
  created_at: "2026-09-30T00:00:00Z", contact: { id: "1", full_name: "Contact", email: "contact@example.test" },
  email_sent_at: null, items: [{ id: "item", quantity: 1, unit_price: 12, product: { id: "product", name: "Visible product" } }] };
const key = (session = "sale-session") => sessionQueryKey("admin", session, "sales", "detail", sale.id);
const login = (sessionId) => hydrateSession("admin", { sessionId, user: { id: "admin" }, csrfToken: "csrf", expiresAt: "2030-01-01" });
let client, unbind;
beforeEach(() => {
  vi.clearAllMocks(); clearSession("admin"); clearSession("portal"); login("sale-session");
  window.history.replaceState({}, "", "/ventas/email-sale");
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  unbind = bindSessionQueryClient(client);
  gql.mockResolvedValue({ sale });
});
afterEach(() => { unbind(); client.clear(); });
const mount = () => render(<QueryClientProvider client={client}><MemoryRouter initialEntries={["/ventas/email-sale"]}>
  <Routes><Route path="/ventas/:id" element={<SaleDetail />} /></Routes>
</MemoryRouter></QueryClientProvider>);

it("real email invalidation preserves the accepted receipt, preview and resend after a delayed background failure", async () => {
  let reads = 0, rejectBackground;
  gql.mockImplementation((query) => {
    if (query.includes("mutation SendSaleEmail")) return Promise.resolve({ sendSaleEmail: {
      success: true, delivery_status: "accepted", email_sent_at: acceptedAt,
    } });
    if (++reads === 1) return Promise.resolve({ sale });
    if (reads === 2) return new Promise((_resolve, reject) => { rejectBackground = reject; });
    return Promise.reject(new Error("explicit refresh lost"));
  });
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "Enviar al contacto" }));
  await waitFor(() => expect(client.getQueryData(key()).email_sent_at).toBe(acceptedAt));
  expect(screen.getByText("Visible product")).toBeInTheDocument();
  await act(async () => rejectBackground(new Error("background refresh lost")));
  await waitFor(() => expect(screen.getByRole("button", { name: "Reenviar al contacto" })).toBeEnabled());
  expect(screen.getByText("Visible product")).toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent("background refresh lost");
  expect(client.getQueryData(key())).toMatchObject({ status: "ACEPTADA", email_sent_at: acceptedAt });
  expect(client.getQueryState(key()).status).toBe("error");
  expect(reads).toBe(2);
  expect(notificationService.warning).toHaveBeenCalledWith("Correo aceptado", expect.any(String));
  expect(notificationService.error).not.toHaveBeenCalled();
});

it.each([
  { code: "UNAUTHENTICATED" }, { code: "FORBIDDEN" }, { code: "SESSION_CHANGED" },
  { code: "NOT_FOUND" }, { code: "CSRF_FAILURE" }, { code: "COOKIE_COORDINATION_UNAVAILABLE" },
  { code: "NETWORK_ERROR", status: 401 }, { code: "NETWORK_ERROR", status: 403 },
  { code: "NETWORK_ERROR", status: 404 }, { code: "BAD_USER_INPUT" },
  { code: "GRAPHQL_ERROR" }, { code: "NETWORK_ERROR", errors: [{ extensions: { code: "FORBIDDEN" } }] },
])("does not show cached private detail/actions after a blocking refresh failure %j", async (metadata) => {
  gql.mockResolvedValue({ sale: { ...sale, email_sent_at: acceptedAt } });
  mount();
  expect(await screen.findByRole("button", { name: "Reenviar al contacto" })).toBeEnabled();
  const error = Object.assign(new Error("blocking detail failure"), metadata);
  gql.mockRejectedValueOnce(error);
  await act(async () => client.refetchQueries({ queryKey: key(), exact: true }));
  expect(await screen.findByText("blocking detail failure")).toBeInTheDocument();
  expect(screen.queryByText("Visible product")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Reenviar al contacto" })).not.toBeInTheDocument();
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
});

it.each([
  { code: "NETWORK_ERROR" }, { code: "NETWORK_ERROR", status: 503 },
  { code: "DB_POOL_BUSY" }, { code: "DB_ACQUIRE_TIMEOUT" },
])("a transient background refresh failure preserves valid cached detail %j", async (metadata) => {
  gql.mockResolvedValue({ sale: { ...sale, email_sent_at: acceptedAt } });
  mount(); await screen.findByText("Visible product");
  gql.mockRejectedValueOnce(Object.assign(new Error("temporary refresh failure"), metadata));
  await act(async () => client.refetchQueries({ queryKey: key(), exact: true }));
  expect(await screen.findByRole("status")).toHaveTextContent("temporary refresh failure");
  expect(screen.getByText("Visible product")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Reenviar al contacto" })).toBeEnabled();
});

it.each([
  { code: "FORBIDDEN" }, { code: "NOT_FOUND" }, { code: "NETWORK_ERROR", status: 403 },
])("terminal rejection stays quarantined through a network failure until an authorized read %j", async (metadata) => {
  gql.mockResolvedValue({ sale: { ...sale, email_sent_at: acceptedAt } });
  mount();
  expect(await screen.findByRole("button", { name: "Reenviar al contacto" })).toBeEnabled();
  gql.mockRejectedValueOnce(Object.assign(new Error("access rejected"), metadata));
  await act(async () => client.refetchQueries({ queryKey: key(), exact: true }));
  await screen.findByText("access rejected");
  expect(client.getQueryData(key())).toBeNull();
  gql.mockRejectedValueOnce(Object.assign(new Error("later network failure"), { code: "NETWORK_ERROR" }));
  await act(async () => client.refetchQueries({ queryKey: key(), exact: true }));
  await screen.findByText("later network failure");
  expect(client.getQueryData(key())).toBeNull();
  expect(screen.queryByText("Visible product")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Reenviar al contacto" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /PDF|Word/ })).not.toBeInTheDocument();
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
  gql.mockResolvedValueOnce({ sale: { ...sale, email_sent_at: acceptedAt } });
  await act(async () => client.refetchQueries({ queryKey: key(), exact: true }));
  expect(await screen.findByRole("button", { name: "Reenviar al contacto" })).toBeEnabled();
  expect(screen.getByText("Visible product")).toBeInTheDocument();
  expect(client.getQueryState(key()).status).toBe("success");
});

it("an initial network failure still blocks the detail instead of displaying a stale-data warning", async () => {
  gql.mockRejectedValueOnce(Object.assign(new Error("initial load failed"), { code: "NETWORK_ERROR" }));
  mount();
  expect(await screen.findByText("initial load failed")).toBeInTheDocument();
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
  expect(screen.queryByText("Visible product")).not.toBeInTheDocument();
});

it("a successful null refresh clears a deleted detail", async () => {
  mount(); await screen.findByText("Visible product");
  gql.mockResolvedValueOnce({ sale: null });
  await act(async () => client.refetchQueries({ queryKey: key(), exact: true }));
  expect(await screen.findByText("Venta no encontrada")).toBeInTheDocument();
  expect(screen.queryByText("Visible product")).not.toBeInTheDocument();
  expect(client.getQueryData(key())).toBeNull();
});

it("session replacement removes the old receipt/cache and rejects its late refresh", async () => {
  gql.mockResolvedValueOnce({ sale: { ...sale, email_sent_at: acceptedAt } });
  mount(); await screen.findByRole("button", { name: "Reenviar al contacto" });
  let finishOld, oldSignal;
  gql.mockImplementationOnce((_query, _variables, _transport, { signal }) => {
    oldSignal = signal;
    return new Promise((resolve) => { finishOld = resolve; });
  });
  let refresh;
  act(() => { refresh = client.refetchQueries({ queryKey: key(), exact: true }); });
  await waitFor(() => expect(finishOld).toBeTypeOf("function"));
  gql.mockResolvedValue({ sale: { ...sale, items: [], email_sent_at: null } });
  act(() => login("replacement"));
  expect(client.getQueryData(key())).toBeUndefined();
  expect(oldSignal.aborted).toBe(true);
  expect(await screen.findByRole("button", { name: "Enviar al contacto" })).toBeEnabled();
  await act(async () => { finishOld({ sale: { ...sale, email_sent_at: acceptedAt } }); await refresh; });
  expect(screen.queryByRole("button", { name: "Reenviar al contacto" })).not.toBeInTheDocument();
  expect(client.getQueryData(key())).toBeUndefined();
  expect(client.getQueryData(key("replacement")).email_sent_at).toBeNull();
});
