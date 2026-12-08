import React from 'react';
import { Keyboard, X } from 'lucide-react';
import { AccessibleDialog } from './AccessibleDialog';

interface KeyboardCheatsheetModalProps {
  isOpen: boolean;
  onClose: () => void;
}

interface ShortcutEntry {
  key: string;
  action: string;
  scope: string;
  description: string;
}

const SHORTCUTS: ShortcutEntry[] = [
  {
    key: 'F1',
    action: 'Cari obat cepat',
    scope: 'Kasir POS',
    description: 'Membuka dan memfokuskan kursor ke bilah pencarian obat instan tanpa jeda.',
  },
  {
    key: 'F2',
    action: 'Ganti skema harga',
    scope: 'Kasir POS',
    description: 'Beralih seketika antara harga Reguler (eceran umum) dan harga Mitra (apotek mitra).',
  },
  {
    key: 'F4',
    action: 'Putar satuan kemasan',
    scope: 'Kasir POS',
    description: 'Mengganti satuan kemasan baris terpilih secara berurutan (Box, Strip, Tablet) sesuai konversi obat.',
  },
  {
    key: 'F8',
    action: 'Lanjut bayar',
    scope: 'Kasir POS',
    description: 'Membuka dialog pembayaran cepat, mencatat uang diterima, dan menerbitkan struk transaksi.',
  },
  {
    key: '↑ / ↓',
    action: 'Navigasi baris',
    scope: 'Kasir POS',
    description: 'Memilih baris obat aktif pada keranjang belanja tanpa menggunakan tetikus.',
  },
  {
    key: 'Esc',
    action: 'Tutup dialog',
    scope: 'Global',
    description: 'Menutup dialog yang sedang aktif dan mengembalikan fokus ke tombol pemicu.',
  },
  {
    key: '?',
    action: 'Buka panduan pintasan',
    scope: 'Global',
    description: 'Menampilkan daftar panduan pintasan papan ketik operasional ini.',
  },
];

export const KeyboardCheatsheetModal: React.FC<KeyboardCheatsheetModalProps> = ({
  isOpen,
  onClose,
}) => {
  if (!isOpen) return null;

  return (
    <AccessibleDialog
      open={isOpen}
      onClose={onClose}
      labelledBy="keyboard-shortcuts-title"
      className="w-full max-w-xl rounded-panel bg-surface p-0 text-ink"
    >
      <div className="flex flex-col overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-line bg-sunken px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-control bg-nav text-nav-ink">
              <Keyboard className="h-4 w-4" />
            </div>
            <div>
              <h2 id="keyboard-shortcuts-title" className="text-base font-semibold text-ink">
                Pintasan papan ketik kasir
              </h2>
              <p className="text-xs text-ink-soft">
                Pintasan aktif saat tidak ada dialog lain terbuka.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="flex h-11 w-11 items-center justify-center rounded-control text-ink-soft hover:bg-hover hover:text-ink"
            aria-label="Tutup dialog"
            title="Tutup (Esc)"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="max-h-[70vh] divide-y divide-line overflow-y-auto px-6 py-4">
          {SHORTCUTS.map((sc) => (
            <div
              key={sc.key}
              className="flex items-start justify-between gap-4 py-3 first:pt-0 last:pb-0"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-ink">{sc.action}</span>
                  <span className="rounded border border-line bg-sunken px-1.5 py-0.5 text-[11px] font-medium text-ink-soft">
                    {sc.scope}
                  </span>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-ink-soft">{sc.description}</p>
              </div>

              <kbd className="shrink-0 rounded-control border border-line-input bg-canvas px-2.5 py-1 font-mono text-xs font-bold tabular-nums text-ink">
                {sc.key}
              </kbd>
            </div>
          ))}
        </div>

        <div className="flex items-center justify-between border-t border-line bg-sunken px-6 py-3.5 text-xs text-ink-soft">
          <span className="font-mono">
            Tekan <kbd className="rounded border border-line-input bg-surface px-1.5 py-0.5 font-bold text-ink">Esc</kbd> untuk menutup
          </span>
          <button
            type="button"
            onClick={onClose}
            className="min-h-10 rounded-control bg-action px-4 py-2 text-xs font-semibold text-nav-ink hover:bg-action-hover"
          >
            Mengerti
          </button>
        </div>
      </div>
    </AccessibleDialog>
  );
};
