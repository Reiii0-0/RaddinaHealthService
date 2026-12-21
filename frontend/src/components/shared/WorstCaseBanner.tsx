import { FlaskConical, RotateCcw } from 'lucide-react';
import { useWorstCaseMode } from '@/lib/worst-case-fixtures';

export interface WorstCaseBannerProps {
  compact?: boolean;
  className?: string;
}

export function WorstCaseBanner({ compact = false, className = '' }: WorstCaseBannerProps) {
  const [worstMode, setWorstMode] = useWorstCaseMode();

  if (!import.meta.env.DEV) return null;

  if (compact) {
    return (
      <div
        className={`inline-flex items-center rounded-control border border-line bg-sunken p-0.5 text-xs ${className}`}
        role="group"
        aria-label="Pengalih mode data uji"
      >
        <button
          type="button"
          aria-pressed={!worstMode}
          onClick={() => setWorstMode(false)}
          className={`pos-instant rounded-control px-2.5 py-1 font-medium ${
            !worstMode
              ? 'border border-line bg-surface text-ink'
              : 'text-ink-soft hover:text-ink'
          }`}
        >
          Data normal
        </button>
        <button
          type="button"
          aria-pressed={worstMode}
          onClick={() => setWorstMode(true)}
          className={`pos-instant inline-flex items-center gap-1.5 rounded-control px-2.5 py-1 font-medium ${
            worstMode
              ? 'border border-warn-line bg-cream text-warn-ink'
              : 'text-ink-soft hover:text-ink'
          }`}
        >
          <FlaskConical className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
          <span>Uji ekstrem (?data=worst)</span>
        </button>
      </div>
    );
  }

  if (!worstMode) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex flex-col items-start justify-between gap-3 rounded-panel border border-warn-line bg-cream px-4 py-2.5 text-xs text-warn-ink sm:flex-row sm:items-center ${className}`}
    >
      <div className="flex min-w-0 w-full flex-1 items-start gap-2.5">
        <FlaskConical className="h-4 w-4 shrink-0 text-warn-ink" strokeWidth={1.75} />
        <p className="min-w-0 leading-relaxed">
          <span className="font-semibold">Pratinjau data ekstrem, hanya baca:</span>{' '}
          Menyuntikkan nama obat 135 karakter, komposisi zat aktif panjang, harga{' '}
          <span className="tabular-nums font-semibold">Rp 89.450.000</span>, kuantitas{' '}
          <span className="tabular-nums font-semibold">245.000 Tablet</span>, stok{' '}
          <span className="tabular-nums font-semibold">0</span>, dan SIPA kedaluwarsa.
        </p>
      </div>
      <button
        type="button"
        onClick={() => setWorstMode(false)}
        className="pos-instant inline-flex min-h-11 shrink-0 self-start items-center gap-1.5 rounded-control border border-warn-line bg-surface px-3 py-1.5 text-xs font-semibold text-warn-ink hover:bg-hover"
      >
        <RotateCcw className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
        <span>Kembali ke data normal</span>
      </button>
    </div>
  );
}

export default WorstCaseBanner;
