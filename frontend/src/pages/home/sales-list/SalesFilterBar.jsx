import { X } from "@icons";
import { SALES_FILTER_BUTTONS } from "./salesListConstants";

export function SalesFilterBar({ filters }) {
  const { filters: values, activeFilterCount, openFilterPicker, applyFilterValue, clearFilters } = filters;

  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {SALES_FILTER_BUTTONS.map((button) => {
        const selectedValue = values[button.fieldName];

        return (
          <div
            key={button.id}
            className={`inline-flex items-center rounded-xl border text-xs transition-colors backdrop-blur-md shadow-glass-sm ${
              selectedValue
                ? "border-[#2277B4] bg-white/90 dark:bg-dark-900 text-zinc-800 dark:text-zinc-200 dark:border-blue-500"
                : "border-white/25 bg-white/70 text-zinc-700 hover:bg-white/95 dark:border-white/15 dark:bg-dark-900/60 dark:text-zinc-200 dark:hover:bg-dark-700"
            }`}
          >
            <button
              type="button"
              onClick={() => openFilterPicker(button.fieldName)}
              className="inline-flex items-center gap-1.5 whitespace-nowrap font-semibold px-3 py-1 hover:bg-zinc-50 dark:hover:bg-white/5 rounded-l-xl transition-colors"
            >
              <span className={selectedValue ? "text-[#2277B4] dark:text-blue-400 font-bold" : ""}>
                {button.buttonLabel}
              </span>
              {selectedValue && (
                <span className="max-w-28 truncate font-medium text-zinc-700 dark:text-zinc-300">
                  {selectedValue}
                </span>
              )}
            </button>
            {selectedValue && (
              <button
                type="button"
                onClick={() => applyFilterValue(button.fieldName, "")}
                className="pr-2 pl-0.5 py-1 text-black hover:text-red-500 dark:text-zinc-100 dark:hover:text-red-400 transition-colors flex items-center justify-center focus:outline-none"
                title={`Quitar filtro ${button.buttonLabel}`}
              >
                <X size={12} className="text-black dark:text-zinc-100 hover:text-red-500" strokeWidth={2.5} />
              </button>
            )}
          </div>
        );
      })}

      {activeFilterCount > 0 && (
        <button
          type="button"
          onClick={clearFilters}
          className="inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-xs font-medium text-red-500 transition-colors hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-900/10"
        >
          <X size={13} /> Limpiar
        </button>
      )}
    </div>
  );
}
