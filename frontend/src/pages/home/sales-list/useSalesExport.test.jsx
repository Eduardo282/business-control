import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  collectSalesExport: vi.fn(),
  exportPdfTable: vi.fn(),
  exportRowsToExcel: vi.fn(),
  info: vi.fn(),
  error: vi.fn(),
  isCurrentSession: vi.fn(() => true),
}));

vi.mock("../../../actionsAPI/salesPage.api", () => ({ collectSalesExport: mocks.collectSalesExport }));
vi.mock("../../../utils/pdfTableExport", () => ({ exportPdfTable: mocks.exportPdfTable }));
vi.mock("../../../utils/excelExport", () => ({ exportRowsToExcel: mocks.exportRowsToExcel }));
vi.mock("../../../services/session", () => ({ isCurrentSession: mocks.isCurrentSession }));
vi.mock("../../../services/notificationService", () => ({
  notificationService: { info: mocks.info, error: mocks.error },
}));

import { useSalesExport } from "./useSalesExport";

const session = { sessionId: "s1" };
const exportInput = { q: "acme", filters: { client: "", status: "", folio: "" } };
const beforeSave = vi.fn();

function setup() {
  return renderHook(() => useSalesExport({ exportInput, session }));
}

describe("useSalesExport", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isCurrentSession.mockReturnValue(true);
    mocks.collectSalesExport.mockResolvedValue({
      rows: [{ id: 1, client_name: "Acme", total: 10, created_at: "2026-03-01T12:00:00.000Z" }],
      beforeSave,
    });
  });

  it("exports the filtered rows to PDF with the save guard", async () => {
    const { result } = setup();

    await act(() => result.current.handleExportPDF());

    expect(mocks.collectSalesExport).toHaveBeenCalledWith(exportInput, { signal: expect.any(AbortSignal) });
    expect(mocks.exportPdfTable).toHaveBeenCalledWith(
      expect.objectContaining({ beforeSave, title: "Ventas", recordCount: 1 }),
    );
    expect(mocks.exportRowsToExcel).not.toHaveBeenCalled();
    expect(result.current.exporting).toBe(false);
  });

  it("exports the filtered rows to Excel", async () => {
    const { result } = setup();

    await act(() => result.current.handleExportExcel());

    expect(mocks.exportRowsToExcel).toHaveBeenCalledWith(
      expect.objectContaining({ beforeSave, sheetName: "Ventas" }),
    );
    expect(mocks.exportPdfTable).not.toHaveBeenCalled();
  });

  it("informs the user instead of writing an empty file", async () => {
    mocks.collectSalesExport.mockResolvedValue({ rows: [], beforeSave });
    const { result } = setup();

    await act(() => result.current.handleExportPDF());

    expect(mocks.info).toHaveBeenCalledWith("Sin datos", "No hay ventas para exportar.");
    expect(mocks.exportPdfTable).not.toHaveBeenCalled();
    expect(result.current.exporting).toBe(false);
  });

  it("reports failures with a format-specific fallback message", async () => {
    mocks.collectSalesExport.mockRejectedValue({});
    const { result } = setup();

    await act(() => result.current.handleExportPDF());
    expect(mocks.error).toHaveBeenLastCalledWith("Error", "No se pudo generar el PDF.");

    await act(() => result.current.handleExportExcel());
    expect(mocks.error).toHaveBeenLastCalledWith("Error", "No se pudo generar el Excel.");
  });

  it("stays silent when the session changed during the export", async () => {
    mocks.isCurrentSession.mockReturnValue(false);
    mocks.collectSalesExport.mockRejectedValue(new Error("boom"));
    const { result } = setup();

    await act(() => result.current.handleExportExcel());

    expect(mocks.error).not.toHaveBeenCalled();
  });

  it("ignores a second export while one is running", async () => {
    let release;
    mocks.collectSalesExport.mockReturnValue(new Promise((resolve) => { release = resolve; }));
    const { result } = setup();

    act(() => { result.current.handleExportPDF(); });
    await waitFor(() => expect(result.current.exporting).toBe(true));
    await act(() => result.current.handleExportExcel());
    expect(mocks.collectSalesExport).toHaveBeenCalledTimes(1);

    await act(async () => { release({ rows: [], beforeSave }); });
    await waitFor(() => expect(result.current.exporting).toBe(false));
  });

  it("aborts the pending export when the hook unmounts", async () => {
    let signal;
    mocks.collectSalesExport.mockImplementation((_input, options) => {
      signal = options.signal;
      return new Promise(() => {});
    });
    const { result, unmount } = setup();

    act(() => { result.current.handleExportPDF(); });
    await waitFor(() => expect(signal).toBeDefined());
    unmount();

    expect(signal.aborted).toBe(true);
  });
});
