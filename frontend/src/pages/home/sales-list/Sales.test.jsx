import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  useSalesPage: vi.fn(),
  deleteSaleApi: vi.fn(),
  confirm: vi.fn(),
  toast: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  collectSalesExport: vi.fn(),
}));

vi.mock("../../../hooks/useSalesPage", () => ({ useSalesPage: mocks.useSalesPage }));
vi.mock("../../../actionsAPI/sales.api", () => ({ deleteSaleApi: mocks.deleteSaleApi }));
vi.mock("../../../actionsAPI/salesPage.api", () => ({ collectSalesExport: mocks.collectSalesExport }));
vi.mock("../../../services/session", () => ({ isCurrentSession: () => true }));
vi.mock("../../../services/notificationService", () => ({
  notificationService: {
    confirm: mocks.confirm,
    toast: mocks.toast,
    error: mocks.error,
    info: mocks.info,
  },
}));

import Sales from "../Sales";

const sale = (id, extra = {}) => ({
  id,
  folio: `VTA-${id}`,
  client_name: `Cliente ${id}`,
  contact_name: `Contacto ${id}`,
  total: 100 * id,
  created_at: "2026-03-01T12:00:00.000Z",
  items: [],
  ...extra,
});

function mockPage(overrides = {}) {
  mocks.useSalesPage.mockImplementation((args) => ({
    rows: [sale(1), sale(2)],
    totalCount: 12,
    pageCount: 3,
    loading: false,
    error: null,
    facets: { clients: ["Acme", "Zeta"], statuses: ["ACEPTADA"], folios: ["VTA-1"] },
    facetsLoading: false,
    exportInput: { q: args.q },
    session: { sessionId: "s1" },
    ...overrides,
  }));
}

function renderSales() {
  return render(
    <MemoryRouter>
      <Sales />
    </MemoryRouter>,
  );
}

describe("Sales page", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPage();
    mocks.confirm.mockResolvedValue(true);
    mocks.deleteSaleApi.mockResolvedValue(true);
  });

  it("renders the loaded rows, total count and links", () => {
    renderSales();

    expect(screen.getByRole("heading", { level: 1, name: "Ventas" })).toBeInTheDocument();
    expect(screen.getByText("12 venta(s)")).toBeInTheDocument();
    expect(screen.getByText("Venta #1")).toBeInTheDocument();
    expect(screen.getByText("Cliente 2")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: /Ver/ })[0]).toHaveAttribute("href", "/ventas/1");
  });

  it("shows loading and empty states without the pagination bar", () => {
    mockPage({ loading: true, rows: [] });
    const { unmount } = renderSales();
    expect(screen.getByText("Cargando ventas...")).toBeInTheDocument();
    expect(screen.queryByText(/Pág\./)).not.toBeInTheDocument();
    unmount();

    mockPage({ rows: [], totalCount: 0 });
    renderSales();
    expect(screen.getByText("No se encontraron ventas.")).toBeInTheDocument();
    expect(screen.queryByText(/Pág\./)).not.toBeInTheDocument();
  });

  it("surfaces query errors", () => {
    mockPage({ error: new Error("Fallo de red") });
    renderSales();
    expect(screen.getByText("Fallo de red")).toBeInTheDocument();
  });

  it("passes the search text and pagination state to the data hook", () => {
    renderSales();

    fireEvent.change(screen.getByPlaceholderText(/Buscar venta/), { target: { value: "acme" } });
    expect(mocks.useSalesPage).toHaveBeenLastCalledWith(
      expect.objectContaining({ q: "acme", pageIndex: 0, pageSize: 5, facetsRequested: false }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Siguiente" }));
    expect(mocks.useSalesPage).toHaveBeenLastCalledWith(expect.objectContaining({ pageIndex: 1 }));
    expect(screen.getByText("Pág. 2 de 3")).toBeInTheDocument();

    fireEvent.change(screen.getByRole("combobox"), { target: { value: "25" } });
    expect(mocks.useSalesPage).toHaveBeenLastCalledWith(expect.objectContaining({ pageIndex: 0, pageSize: 25 }));
  });

  it("requests facets only after opening the filter panel and applies a filter", async () => {
    renderSales();

    fireEvent.click(screen.getByRole("button", { name: /Filtros/ }));
    expect(mocks.useSalesPage).toHaveBeenLastCalledWith(expect.objectContaining({ facetsRequested: true }));

    fireEvent.click(screen.getByRole("button", { name: "Cliente" }));
    fireEvent.click(await screen.findByText("Acme"));

    await waitFor(() =>
      expect(mocks.useSalesPage).toHaveBeenLastCalledWith(
        expect.objectContaining({ filters: { client: "Acme", status: "", folio: "" }, pageIndex: 0 }),
      ),
    );
    expect(screen.getByTitle("Quitar filtro Cliente")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Limpiar$/ }));
    expect(mocks.useSalesPage).toHaveBeenLastCalledWith(
      expect.objectContaining({ filters: { client: "", status: "", folio: "" } }),
    );
  });

  it("deletes a sale only after confirmation", async () => {
    renderSales();

    mocks.confirm.mockResolvedValueOnce(false);
    fireEvent.click(screen.getAllByRole("button", { name: /Eliminar/ })[0]);
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledTimes(1));
    expect(mocks.deleteSaleApi).not.toHaveBeenCalled();

    fireEvent.click(screen.getAllByRole("button", { name: /Eliminar/ })[0]);
    await waitFor(() => expect(mocks.deleteSaleApi).toHaveBeenCalledWith(1));
    expect(mocks.toast).toHaveBeenCalledWith({ title: "Venta eliminada correctamente.", icon: "success" });
  });

  it("reports deletion failures", async () => {
    mocks.deleteSaleApi.mockRejectedValue(new Error("Sin permisos"));
    renderSales();

    fireEvent.click(screen.getAllByRole("button", { name: /Eliminar/ })[1]);

    await waitFor(() => expect(mocks.error).toHaveBeenCalledWith("Error", "Sin permisos"));
  });

  it("disables exports while loading", () => {
    mockPage({ loading: true, rows: [] });
    renderSales();

    expect(screen.getByTitle("Exportar a PDF")).toBeDisabled();
    expect(screen.getByTitle("Exportar a Excel")).toBeDisabled();
  });
});
