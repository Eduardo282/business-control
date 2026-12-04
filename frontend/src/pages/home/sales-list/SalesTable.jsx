import { Link } from "react-router-dom";
import { ExternalLink, FolderOpen, Trash2 } from "@icons";
import {
  formatSaleDate,
  formatSaleMoney,
  getSaleProductsSummary,
  saleFolio,
  saleStatus,
} from "@shared/salesSummary.js";

const COLUMNS = ["Venta", "Cliente", "Productos", "Total", "Fecha", "Estado", "Acciones"];

function SalesTableRow({ sale, onDelete }) {
  return (
    <tr className="transition-colors hover:bg-white/50 dark:hover:bg-white/[0.04]">
      <td className="p-4">
        <div className="font-bold text-zinc-900 dark:text-zinc-100">Venta #{sale.id}</div>
        <code className="mt-1 inline-flex rounded-xl bg-blue-500/10 px-2 py-0.5 font-mono text-[11px] font-bold text-[#2277B4] dark:text-blue-300">
          {saleFolio(sale) || "Sin folio"}
        </code>
      </td>
      <td className="p-4">
        <div className="font-semibold text-zinc-800 dark:text-zinc-100">
          {sale.client_name || "Sin cliente"}
        </div>
        <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
          {sale.contact_name || "Sin contacto"}
        </div>
      </td>
      <td className="p-4 text-zinc-700 dark:text-zinc-300">{getSaleProductsSummary(sale)}</td>
      <td className="p-4 font-mono font-bold text-emerald-700 dark:text-emerald-300">
        {formatSaleMoney(sale.total)}
      </td>
      <td className="p-4 text-zinc-700 dark:text-zinc-300">{formatSaleDate(sale.created_at)}</td>
      <td className="p-4">
        <span className="rounded-lg border border-emerald-200/80 bg-emerald-500/10 px-2 py-1 text-[10px] font-bold uppercase text-emerald-700 dark:border-emerald-500/30 dark:text-emerald-300">
          {saleStatus(sale)}
        </span>
      </td>
      <td className="p-4">
        <div className="flex items-center gap-2">
          <Link
            to={`/ventas/${sale.id}`}
            className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200/80 bg-white/70 px-3 py-1.5 text-xs font-bold text-[#2277B4] transition-all hover:bg-white/95 dark:border-blue-500/20 dark:bg-dark-900/60 dark:text-blue-300 dark:hover:bg-blue-500/10 backdrop-blur-md shadow-glass-sm"
          >
            <ExternalLink size={14} /> Ver
          </Link>
          <button
            type="button"
            onClick={() => onDelete(sale)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-red-200/80 bg-white/70 px-3 py-1.5 text-xs font-bold text-red-700 transition-all hover:bg-white/95 dark:border-red-500/20 dark:bg-dark-900/60 dark:text-red-300 dark:hover:bg-red-500/10 backdrop-blur-md shadow-glass-sm"
          >
            <Trash2 size={14} /> Eliminar
          </button>
        </div>
      </td>
    </tr>
  );
}

export function SalesTable({ sales, loading, totalCount, onDelete }) {
  return (
    <div className="overflow-y-auto max-h-[420px] relative">
      <table className="w-full text-left text-sm">
        <thead className="sticky top-0 z-10 border-b border-white/15 dark:border-white/10 bg-white/40 dark:bg-dark-900/40 backdrop-blur-md text-xs uppercase text-[#2277B4] dark:text-blue-300">
          <tr>
            {COLUMNS.map((column) => (
              <th key={column} className="p-4">{column}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-white/20 dark:divide-white/5 text-sm">
          {loading ? (
            <tr>
              <td className="p-8 text-center text-zinc-500" colSpan={COLUMNS.length}>
                Cargando ventas...
              </td>
            </tr>
          ) : totalCount === 0 ? (
            <tr>
              <td className="p-12 text-center text-zinc-500" colSpan={COLUMNS.length}>
                <div className="flex flex-col items-center gap-3">
                  <FolderOpen size={40} className="text-zinc-300 dark:text-zinc-600" />
                  <p className="text-sm font-medium">No se encontraron ventas.</p>
                </div>
              </td>
            </tr>
          ) : (
            sales.map((sale) => <SalesTableRow key={sale.id} sale={sale} onDelete={onDelete} />)
          )}
        </tbody>
      </table>
    </div>
  );
}
