import { FileSpreadsheet, FileText, Search, SlidersHorizontal, X } from "@icons";

export function SalesToolbar({ q, onSearchChange, exportState, loading, filters }) {
  const { exporting, handleExportPDF, handleExportExcel } = exportState;
  const { showFilters, activeFilterCount, toggleFilters } = filters;

  return (
    <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
          Ventas
        </h1>
        <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
          Ventas generadas desde cotizaciones aceptadas.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex gap-1 rounded-xl border border-white/25 dark:border-white/15 bg-white/70 p-1 dark:bg-dark-900/70 backdrop-blur-md shadow-glass-sm">
          <input
            value={q}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder="Buscar venta, folio, cliente o contacto..."
            className="w-52 border-none bg-transparent px-3 text-sm text-zinc-800 placeholder:text-zinc-400 focus:outline-none dark:text-zinc-200 md:w-72"
          />
          {q && (
            <button
              type="button"
              onClick={() => onSearchChange("")}
              className="p-1.5 text-zinc-400 hover:text-red-500 transition-colors focus:outline-none"
              title="Limpiar búsqueda"
            >
              <X size={14} />
            </button>
          )}
          <div className="px-3 py-1.5 text-zinc-400 dark:text-zinc-500 flex items-center justify-center">
            <Search size={16} />
          </div>
        </div>

        <button
          type="button"
          onClick={handleExportPDF}
          disabled={exporting || loading}
          className="inline-flex items-center gap-1.5 rounded-xl border border-red-200/80 bg-white/70 px-3 py-2 text-sm font-semibold text-red-700 transition-all hover:bg-white/95 dark:border-red-900/50 dark:bg-dark-900/60 dark:text-red-400 dark:hover:bg-red-900/10 backdrop-blur-md shadow-glass-sm"
          title="Exportar a PDF"
        >
          <FileText size={14} /> Exportar a PDF
        </button>

        <button
          type="button"
          onClick={handleExportExcel}
          disabled={exporting || loading}
          className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200/80 bg-white/70 px-3 py-2 text-sm font-semibold text-emerald-700 transition-all hover:bg-white/95 dark:border-emerald-900/50 dark:bg-dark-900/60 dark:text-emerald-400 dark:hover:bg-emerald-900/10 backdrop-blur-md shadow-glass-sm"
          title="Exportar a Excel"
        >
          <FileSpreadsheet size={14} /> Exportar a Excel
        </button>

        <button
          type="button"
          onClick={toggleFilters}
          className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-sm font-semibold transition-all backdrop-blur-md shadow-glass-sm ${
            showFilters || activeFilterCount > 0
              ? "border-[#2277B4] bg-[#2277B4] text-white dark:border-blue-600 dark:bg-blue-600"
              : "border-white/25 bg-white/70 text-zinc-700 hover:bg-white/95 dark:border-white/15 dark:bg-dark-900/60 dark:text-zinc-300 dark:hover:bg-dark-800"
          }`}
        >
          <SlidersHorizontal size={15} /> Filtros
          {activeFilterCount > 0 && (
            <span className="ml-1 flex size-5 items-center justify-center rounded-full bg-white text-xs font-bold text-[#2277B4] dark:text-blue-600">
              {activeFilterCount}
            </span>
          )}
        </button>
      </div>
    </div>
  );
}
