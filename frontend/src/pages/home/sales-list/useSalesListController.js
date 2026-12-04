import { useCallback, useMemo, useState } from "react";
import { deleteSaleApi } from "../../../actionsAPI/sales.api";
import { useSalesPage } from "../../../hooks/useSalesPage";
import { notificationService } from "../../../services/notificationService";
import { isCurrentSession } from "../../../services/session";
import { DEFAULT_SALES_PAGE_SIZE } from "./salesListConstants";
import { searchFilterOptions } from "./salesListHelpers";
import { useSalesExport } from "./useSalesExport";
import { useSalesFilters } from "./useSalesFilters";

/**
 * Coordinates loading (useSalesPage), filters, pagination, exports and
 * deletion. Presentation components only consume the returned view model.
 */
export function useSalesListController() {
  const [q, setQ] = useState("");
  const [pageIndex, setPageIndex] = useState(0);
  const [pageSize, setPageSize] = useState(DEFAULT_SALES_PAGE_SIZE);

  const filterState = useSalesFilters({ setPageIndex });
  const { filters, showFilters, activeFilterPickerConfig, filterPickerSearch } = filterState;

  const sales = useSalesPage({
    q,
    filters,
    pageIndex,
    pageSize,
    setPageIndex,
    facetsRequested: showFilters,
  });
  const { exportInput, session, facets: filterOptions } = sales;

  const exportState = useSalesExport({ exportInput, session });

  const filterPickerOptions = useMemo(() => {
    if (!activeFilterPickerConfig) return [];
    return searchFilterOptions(filterOptions[activeFilterPickerConfig.optionsKey] || [], filterPickerSearch);
  }, [activeFilterPickerConfig, filterOptions, filterPickerSearch]);

  const changePageSize = useCallback((size) => {
    setPageIndex(0);
    setPageSize(Number(size));
  }, []);

  const handleDelete = useCallback(async (sale) => {
    const confirmed = await notificationService.confirm({
      title: "¿Eliminar venta?",
      text: `Se eliminará la venta ${sale.folio || `#${sale.id}`} de este listado.`,
      confirmButtonText: "Sí, eliminar",
    });
    if (!confirmed) return;
    if (!isCurrentSession(session)) return;

    try {
      await deleteSaleApi(sale.id);
      if (!isCurrentSession(session)) return;
      notificationService.toast({ title: "Venta eliminada correctamente.", icon: "success" });
    } catch (err) {
      if (!isCurrentSession(session)) return;
      notificationService.error("Error", err.message || "No se pudo eliminar la venta.");
    }
  }, [session]);

  return {
    q,
    setQ,
    sales: sales.rows,
    totalCount: sales.totalCount,
    loading: sales.loading,
    error: sales.error?.message || "",
    facetsLoading: sales.facetsLoading,
    filters: filterState,
    filterPickerOptions,
    exportState,
    pagination: {
      pageIndex,
      pageSize,
      pageCount: sales.pageCount,
      canPreviousPage: pageIndex > 0,
      canNextPage: pageIndex < sales.pageCount - 1,
      setPageIndex,
      changePageSize,
    },
    handleDelete,
  };
}
