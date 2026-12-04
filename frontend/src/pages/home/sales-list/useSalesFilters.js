import { useCallback, useMemo, useState } from "react";
import { EMPTY_SALES_FILTERS } from "./salesListConstants";
import { countActiveFilters, findFilterConfig } from "./salesListHelpers";

/**
 * Owns the filter state of the sales list: applied filters, facet picker
 * state and the filters visibility toggle. `setPageIndex` lets filter changes
 * reset pagination without this hook owning pagination itself. Picker options
 * depend on server facets, which are loaded from these filters, so they are
 * derived by the caller to avoid a circular dependency.
 */
export function useSalesFilters({ setPageIndex }) {
  const [showFilters, setShowFilters] = useState(false);
  const [filters, setFilters] = useState({ ...EMPTY_SALES_FILTERS });
  const [activeFilterPickerField, setActiveFilterPickerField] = useState(null);
  const [filterPickerSearch, setFilterPickerSearch] = useState("");
  const [filterPickerPage, setFilterPickerPage] = useState(0);

  const activeFilterPickerConfig = useMemo(
    () => findFilterConfig(activeFilterPickerField),
    [activeFilterPickerField],
  );

  const resetPicker = useCallback(() => {
    setActiveFilterPickerField(null);
    setFilterPickerSearch("");
    setFilterPickerPage(0);
  }, []);

  const toggleFilters = useCallback(() => {
    if (showFilters) resetPicker();
    setShowFilters(!showFilters);
  }, [resetPicker, showFilters]);


  const openFilterPicker = useCallback((fieldName) => {
    setActiveFilterPickerField(fieldName);
    setFilterPickerSearch("");
    setFilterPickerPage(0);
  }, []);

  const closeFilterPicker = useCallback(() => setActiveFilterPickerField(null), []);

  const applyFilterValue = useCallback((fieldName, value) => {
    setPageIndex(0);
    setFilters((current) => ({ ...current, [fieldName]: value }));
  }, [setPageIndex]);

  const clearFilters = useCallback(() => {
    setPageIndex(0);
    setFilters({ ...EMPTY_SALES_FILTERS });
    resetPicker();
  }, [resetPicker, setPageIndex]);

  return {
    activeFilterCount: countActiveFilters(filters),
    activeFilterPickerConfig,
    activeFilterPickerField,
    applyFilterValue,
    clearFilters,
    closeFilterPicker,
    filterPickerPage,
    filterPickerSearch,
    filters,
    openFilterPicker,
    setFilterPickerPage,
    setFilterPickerSearch,
    showFilters,
    toggleFilters,
  };
}
