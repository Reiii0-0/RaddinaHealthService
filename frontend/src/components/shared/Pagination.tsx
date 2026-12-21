import type { PaginatedResponse } from '@shared/api-contracts';
import { formatNumberId } from '@/lib/formatters';

interface PaginationProps {
  meta: PaginatedResponse<unknown>['meta'];
  onPage: (page: number) => void;
  onLimit?: (limit: number) => void;
  busy?: boolean;
}

export function Pagination({ meta, onPage, onLimit, busy = false }: PaginationProps) {
  return (
    <nav aria-label="Paginasi"
      className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-surface px-4 py-3 text-sm" aria-busy={busy}>
      <span className="tabular-nums text-ink-soft">
        {formatNumberId(meta.totalItems)} hasil · Halaman {formatNumberId(meta.page)} dari {formatNumberId(Math.max(1, meta.totalPages))}
      </span>
      <div className="flex flex-wrap items-center gap-2">
        {onLimit && <label className="flex items-center gap-2 text-xs text-ink-soft">
          Per halaman
          <select aria-label="Jumlah hasil per halaman" value={meta.limit} disabled={busy}
            onChange={(event) => onLimit(Number(event.target.value))}
            className="min-h-11 rounded-control border border-line-input bg-surface px-2.5 py-2 text-sm tabular-nums text-ink">
            {[10, 25, 50].map((limit) => <option key={limit} value={limit}>{limit}</option>)}
          </select>
        </label>}

        <button type="button" disabled={busy || meta.page <= 1}
          onClick={() => onPage(meta.page - 1)}
          className="min-h-11 rounded-control border border-line-input bg-surface px-3.5 py-2 font-medium text-ink hover:bg-hover">
          Sebelumnya
        </button>
        <button type="button" disabled={busy || meta.page >= meta.totalPages}
          onClick={() => onPage(meta.page + 1)}
          className="min-h-11 rounded-control border border-line-input bg-surface px-3.5 py-2 font-medium text-ink hover:bg-hover">
          Berikutnya
        </button>
      </div>
    </nav>
  );
}
