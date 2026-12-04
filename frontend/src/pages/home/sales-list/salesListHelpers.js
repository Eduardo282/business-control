import {
  formatSaleDate,
  formatSaleMoney,
  getSaleProductsSummary,
  saleFolio,
  saleStatus,
} from "@shared/salesSummary.js";
import { normalizeSearchText } from "../../../utils/formatters";
import { SALES_FILTER_BUTTONS } from "./salesListConstants";

export function countActiveFilters(filters) {
  return Object.values(filters).filter((value) => String(value).trim() !== "").length;
}

export function findFilterConfig(fieldName) {
  return SALES_FILTER_BUTTONS.find((button) => button.fieldName === fieldName) || null;
}

export function searchFilterOptions(options, search) {
  const needle = normalizeSearchText(search);
  if (!needle) return options;
  return options.filter((value) => normalizeSearchText(value).includes(needle));
}

export function buildSaleExportRows(sales) {
  return sales.map((sale) => ({
    sale: `Venta #${sale.id}`,
    folio: saleFolio(sale) || "Sin folio",
    quoteFolio: sale.quote_folio || "—",
    client: sale.client_name || "Sin cliente",
    contact: sale.contact_name || "Sin contacto",
    products: getSaleProductsSummary(sale),
    total: Number(sale.total) || 0,
    date: formatSaleDate(sale.created_at),
    status: saleStatus(sale),
  }));
}

export function salesExportDate(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

export function buildSalesPdfTable(exportRows, now = new Date()) {
  return {
    title: "Ventas",
    filename: `Ventas_${salesExportDate(now)}.pdf`,
    head: [["VENTA", "FOLIO", "CLIENTE", "CONTACTO", "PRODUCTOS", "TOTAL", "FECHA", "ESTADO"]],
    body: exportRows.map((row) => [
      row.sale,
      row.folio,
      row.client,
      row.contact,
      row.products,
      formatSaleMoney(row.total),
      row.date,
      row.status,
    ]),
    recordCount: exportRows.length,
    columnStyles: {
      2: { cellWidth: 38 },
      3: { cellWidth: 34 },
      4: { cellWidth: 46 },
      5: { halign: "right", cellWidth: 25 },
      7: { cellWidth: 23 },
    },
  };
}

export function buildSalesExcelSheet(exportRows, now = new Date()) {
  return {
    rows: exportRows.map((row) => ({
      Venta: row.sale,
      Folio: row.folio,
      "Folio de cotización": row.quoteFolio,
      Cliente: row.client,
      Contacto: row.contact,
      Productos: row.products,
      Total: row.total,
      Fecha: row.date,
      Estado: row.status,
    })),
    sheetName: "Ventas",
    fileName: `Ventas_${salesExportDate(now)}.xlsx`,
  };
}
