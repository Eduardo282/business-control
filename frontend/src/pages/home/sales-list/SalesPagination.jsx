import { SALES_PAGE_SIZE_OPTIONS } from "./salesListConstants";

const NAV_BUTTON = "rounded-xl border border-white/25 dark:border-white/15 bg-white/60 dark:bg-white/5 py-1 text-sm font-semibold text-zinc-700 dark:text-zinc-300 transition-all hover:bg-white/95 dark:hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40 shadow-glass-sm";

export function SalesPagination({ pagination }) {
  const {
    pageIndex,
    pageSize,
    pageCount,
    canPreviousPage,
    canNextPage,
    setPageIndex,
    changePageSize,
  } = pagination;

  return (
    <div className="flex items-center justify-between gap-3 border-t border-white/15 dark:border-white/10 bg-white/30 dark:bg-dark-900/30 backdrop-blur-md px-5 py-3.5">
      <label className="flex items-center gap-2 text-sm text-zinc-500 dark:text-zinc-400">
        Mostrar
        <select
          value={pageSize}
          onChange={(event) => changePageSize(event.target.value)}
          className="rounded-xl border border-white/25 dark:border-white/15 bg-white/70 dark:bg-dark-900/70 backdrop-blur-md px-2.5 py-1 text-sm text-zinc-700 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-blue-500/20 shadow-glass-sm"
        >
          {SALES_PAGE_SIZE_OPTIONS.map((size) => (
            <option key={size} value={size} className="dark:bg-dark-900 dark:text-zinc-100">
              {size}
            </option>
          ))}
        </select>
        por página
      </label>

      <div className="flex items-center gap-1.5">
        <button type="button" onClick={() => setPageIndex(0)} disabled={!canPreviousPage} className={`${NAV_BUTTON} px-2.5`}>
          ««
        </button>
        <button
          type="button"
          onClick={() => setPageIndex((current) => Math.max(0, current - 1))}
          disabled={!canPreviousPage}
          className={`${NAV_BUTTON} px-3`}
        >
          Anterior
        </button>
        <span className="px-2 text-xs font-semibold text-zinc-500 dark:text-zinc-400">
          Pág. {pageIndex + 1} de {pageCount}
        </span>
        <button
          type="button"
          onClick={() => setPageIndex((current) => Math.min(pageCount - 1, current + 1))}
          disabled={!canNextPage}
          className={`${NAV_BUTTON} px-3`}
        >
          Siguiente
        </button>
        <button type="button" onClick={() => setPageIndex(pageCount - 1)} disabled={!canNextPage} className={`${NAV_BUTTON} px-2.5`}>
          »»
        </button>
      </div>
    </div>
  );
}
