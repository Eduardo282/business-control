import ClientFilterPicker from "../clients/ClientFilterPicker";
import { SalesFilterBar } from "./SalesFilterBar";
import { SalesPagination } from "./SalesPagination";
import { SalesTable } from "./SalesTable";
import { SalesToolbar } from "./SalesToolbar";

export default function SalesView({ controller }) {
  const {
    q,
    setQ,
    sales,
    totalCount,
    loading,
    error,
    facetsLoading,
    filters,
    filterPickerOptions,
    exportState,
    pagination,
    handleDelete,
  } = controller;

  return (
    <div className="space-y-6 pb-20">
      <SalesToolbar
        q={q}
        onSearchChange={setQ}
        exportState={exportState}
        loading={loading}
        filters={filters}
      />

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-red-600 dark:border-red-900 dark:bg-red-950/20 dark:text-red-400">
          {error}
        </div>
      )}

      <div className="glass-panel glass-mirror overflow-hidden rounded-2xl border border-white/25 dark:border-white/15 bg-white/35 dark:bg-dark-900/60 backdrop-blur-xl shadow-glass-sm dark:shadow-glass-mirror">
        <div className="flex min-h-[44px] flex-wrap items-center justify-between gap-2 border-b border-white/15 dark:border-white/10 bg-white/30 dark:bg-dark-900/30 backdrop-blur-md px-5 py-3.5 text-xs text-zinc-600 dark:text-zinc-400">
          <span className="font-semibold">{totalCount} venta(s)</span>
          {filters.showFilters && <SalesFilterBar filters={filters} />}
        </div>

        <SalesTable sales={sales} loading={loading} totalCount={totalCount} onDelete={handleDelete} />

        {!loading && totalCount > 0 && <SalesPagination pagination={pagination} />}
      </div>

      <ClientFilterPicker
        loading={facetsLoading}
        isOpen={Boolean(filters.activeFilterPickerField) && filters.showFilters}
        onClose={filters.closeFilterPicker}
        fieldName={filters.activeFilterPickerField}
        fieldConfig={filters.activeFilterPickerConfig}
        filters={filters.filters}
        options={filterPickerOptions}
        filterPickerSearch={filters.filterPickerSearch}
        setFilterPickerSearch={filters.setFilterPickerSearch}
        filterPickerPage={filters.filterPickerPage}
        setFilterPickerPage={filters.setFilterPickerPage}
        onApplyFilter={filters.applyFilterValue}
      />
    </div>
  );
}
