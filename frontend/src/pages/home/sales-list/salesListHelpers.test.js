import { describe, expect, it } from "vitest";
import {
  buildSaleExportRows,
  buildSalesExcelSheet,
  buildSalesPdfTable,
  countActiveFilters,
  findFilterConfig,
  salesExportDate,
  searchFilterOptions,
} from "./salesListHelpers";

const sale = {
  id: 7,
  folio: "VTA-1",
  quote_folio: "COT-1",
  client_name: "Acme",
  contact_name: "Ana",
  total: "116.5",
  created_at: "2026-03-01T12:00:00.000Z",
  items: [{ product_name: "CONTPAQi", quantity: 2 }],
};

describe("sales list filters", () => {
  it("counts only non-blank filters", () => {
    expect(countActiveFilters({ client: "", status: "  ", folio: "" })).toBe(0);
    expect(countActiveFilters({ client: "Acme", status: "", folio: "VTA-1" })).toBe(2);
  });

  it("finds filter configuration by field name", () => {
    expect(findFilterConfig("status")).toMatchObject({ optionsKey: "statuses" });
    expect(findFilterConfig("missing")).toBeNull();
    expect(findFilterConfig(null)).toBeNull();
  });

  it("searches options ignoring case and accents", () => {
    const options = ["Compañía Ñandú", "Acme", "Zeta"];
    expect(searchFilterOptions(options, "")).toBe(options);
    expect(searchFilterOptions(options, "compania")).toEqual(["Compañía Ñandú"]);
    expect(searchFilterOptions(options, "ACM")).toEqual(["Acme"]);
  });
});

describe("sales exports", () => {
  it("normalizes missing values and numeric totals", () => {
    const [row] = buildSaleExportRows([
      { id: 1, total: "abc", created_at: "2026-03-01T12:00:00.000Z" },
    ]);
    expect(row).toMatchObject({
      sale: "Venta #1",
      quoteFolio: "—",
      client: "Sin cliente",
      contact: "Sin contacto",
      total: 0,
    });
    expect(row.folio).toBeTruthy();
  });

  it("builds a PDF table whose columns match the heading", () => {
    const rows = buildSaleExportRows([sale]);
    const table = buildSalesPdfTable(rows, new Date("2026-03-02T00:00:00.000Z"));
    expect(table.filename).toBe("Ventas_2026-03-02.pdf");
    expect(table.head[0]).toHaveLength(8);
    expect(table.body[0]).toHaveLength(8);
    expect(table.recordCount).toBe(1);
    expect(table.body[0][0]).toBe("Venta #7");
    expect(table.columnStyles[5]).toEqual({ halign: "right", cellWidth: 25 });
  });

  it("builds an Excel sheet keeping raw numeric totals", () => {
    const rows = buildSaleExportRows([sale]);
    const sheet = buildSalesExcelSheet(rows, new Date("2026-03-02T00:00:00.000Z"));
    expect(sheet.fileName).toBe("Ventas_2026-03-02.xlsx");
    expect(sheet.sheetName).toBe("Ventas");
    expect(sheet.rows[0]).toMatchObject({
      Venta: "Venta #7",
      "Folio de cotización": "COT-1",
      Cliente: "Acme",
      Total: 116.5,
    });
  });

  it("formats the export date in ISO day format", () => {
    expect(salesExportDate(new Date("2026-12-31T23:59:59.000Z"))).toBe("2026-12-31");
  });
});
