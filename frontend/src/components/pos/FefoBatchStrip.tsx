import type { FefoItemPreviewDto } from '@shared/api-contracts';
import { computeDaysUntilExpiry, formatDateId, formatNumberId, getFreshnessMeta } from '@/lib/formatters';

interface FefoBatchStripProps {
  itemPreview?: FefoItemPreviewDto;
  baseUnit: string;
}

export function FefoBatchStrip({ itemPreview, baseUnit }: FefoBatchStripProps) {
  if (!itemPreview?.allocations.length) {
    return <p className="text-sm text-ink-soft">Belum ada alokasi lot untuk obat ini.</p>;
  }

  return (
    <ol className="divide-y divide-line border-y border-line" aria-label="Urutan alokasi lot">
      {itemPreview.allocations.map((allocation) => {
        const daysLeft = computeDaysUntilExpiry(allocation.expiryDate);
        const freshness = daysLeft === null ? null : getFreshnessMeta(daysLeft);

        return (
          <li key={allocation.batchId} className="flex items-start justify-between gap-3 py-2">
            <div className="min-w-0 [overflow-wrap:anywhere]">
              <p className="flex items-baseline gap-2 text-sm font-semibold text-ink">
                {freshness && <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-sm ${freshness.fillClass}`} />}
                Lot {allocation.batchNumber}
              </p>
              <p className="text-xs text-ink-soft">ED {formatDateId(allocation.expiryDate)}</p>
            </div>
            <p className="max-w-[48%] text-right text-sm font-semibold tabular-nums text-ink [overflow-wrap:anywhere]">
              {formatNumberId(allocation.allocatedBaseQty)} {baseUnit}
            </p>
          </li>
        );
      })}
    </ol>
  );
}
