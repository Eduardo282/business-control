import { useCallback, useEffect, useRef, useState } from "react";
import { collectSalesExport } from "../../../actionsAPI/salesPage.api";
import { notificationService } from "../../../services/notificationService";
import { isCurrentSession } from "../../../services/session";
import { exportRowsToExcel } from "../../../utils/excelExport";
import { exportPdfTable } from "../../../utils/pdfTableExport";
import {
  buildSaleExportRows,
  buildSalesExcelSheet,
  buildSalesPdfTable,
} from "./salesListHelpers";

const EXPORT_FORMATS = {
  pdf: {
    fallbackError: "No se pudo generar el PDF.",
    write: (exportRows, beforeSave) => exportPdfTable({ beforeSave, ...buildSalesPdfTable(exportRows) }),
  },
  excel: {
    fallbackError: "No se pudo generar el Excel.",
    write: (exportRows, beforeSave) => exportRowsToExcel({ beforeSave, ...buildSalesExcelSheet(exportRows) }),
  },
};

/**
 * Sales export workflow. Fetches the filtered export rows, and aborts or
 * ignores results that belong to a previous session.
 */
export function useSalesExport({ exportInput, session }) {
  const [exporting, setExporting] = useState(false);
  const exportController = useRef(null);

  useEffect(() => {
    setExporting(false);
    return () => exportController.current?.abort();
  }, [session.sessionId]);

  const runExport = useCallback(async (format) => {
    if (exporting) return;
    const { fallbackError, write } = EXPORT_FORMATS[format];
    setExporting(true);
    const controller = new AbortController();
    exportController.current = controller;
    try {
      const { rows, beforeSave } = await collectSalesExport(exportInput, { signal: controller.signal });
      const exportRows = buildSaleExportRows(rows);
      if (!exportRows.length) {
        notificationService.info("Sin datos", "No hay ventas para exportar.");
        return;
      }
      await write(exportRows, beforeSave);
    } catch (e) {
      if (!isCurrentSession(session) || controller.signal.aborted) return;
      notificationService.error("Error", e.message || fallbackError);
    } finally {
      if (isCurrentSession(session)) setExporting(false);
    }
  }, [exportInput, exporting, session]);

  return {
    exporting,
    handleExportPDF: useCallback(() => runExport("pdf"), [runExport]),
    handleExportExcel: useCallback(() => runExport("excel"), [runExport]),
  };
}
