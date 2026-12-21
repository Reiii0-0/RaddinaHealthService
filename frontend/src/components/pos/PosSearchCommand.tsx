import React, { useEffect, useRef, useState, useId } from 'react';
import { CornerDownLeft, Loader2, Package, Search, X } from 'lucide-react';
import type { MedicineSummaryDto } from '@shared/api-contracts';
import { medicinesApi } from '@/lib/api-client';
import { formatNumberId, formatRupiah } from '@/lib/formatters';
import { applyWorstCaseMedicines, useWorstCaseMode } from '@/lib/worst-case-fixtures';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { usePosCartStore } from '@/stores/pos-cart.store';
import { toast } from 'sonner';
import { posAudio } from '@/lib/audio-feedback';

export interface PosSearchCommandProps {
  inputRef?: React.RefObject<HTMLInputElement | null>;
  onSelectMedicine?: (medicine: MedicineSummaryDto) => void;
  className?: string;
}

export function PosSearchCommand({
  inputRef: externalInputRef,
  onSelectMedicine,
  className = '',
}: PosSearchCommandProps) {
  const internalInputRef = useRef<HTMLInputElement | null>(null);
  const activeInputRef = externalInputRef ?? internalInputRef;

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<MedicineSummaryDto[]>([]);
  const [selectedIndex, setSelectedIndex] = useState<number>(0);
  const [isOpen, setIsOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const listId = useId();
  const labelId = useId();
  const pickerRef = useRef<HTMLDivElement>(null);
  const [loadError, setLoadError] = useState('');
  const [retry, setRetry] = useState(0);

  const [isWorstCase] = useWorstCaseMode();
  const addItem = usePosCartStore((s) => s.addItem);
  const pricingTier = usePosCartStore((s) => s.pricingTier);

  // Mengambil daftar obat berdasarkan query
  useEffect(() => {
    let isCancelled = false;
    const trimmed = query.trim();
    setLoadError('');

    if (!trimmed) {
      setIsLoading(true);
      medicinesApi
        .list({ limit: 10 })
        .then((res) => {
          if (!isCancelled) {
            const data = applyWorstCaseMedicines(res.items);
            setResults(data);
            setSelectedIndex(0);
            setIsLoading(false);
          }
        })
        .catch((error: unknown) => {
          if (!isCancelled) {
            setResults([]);
            setLoadError(error instanceof Error ? error.message : 'Server tidak dapat dihubungi.');
            setIsLoading(false);
          }
        });
      return () => {
        isCancelled = true;
      };
    }

    setIsLoading(true);
    const debounceTimer = setTimeout(() => {
      medicinesApi
        .list({ search: trimmed, limit: 15 })
        .then((res) => {
          if (!isCancelled) {
            const data = applyWorstCaseMedicines(res.items);
            setResults(data);
            setSelectedIndex(0);
            setIsLoading(false);
          }
        })
        .catch((error: unknown) => {
          if (!isCancelled) {
            setResults([]);
            setLoadError(error instanceof Error ? error.message : 'Server tidak dapat dihubungi.');
            setIsLoading(false);
          }
        });
    }, 100);

    return () => {
      isCancelled = true;
      clearTimeout(debounceTimer);
    };
  }, [query, isWorstCase, retry]);

  // Pintasan Keyboard F1 untuk memfokuskan pencarian instan (0ms)
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return;
      if (e.key === 'F1') {
        e.preventDefault();
        activeInputRef.current?.focus();
        activeInputRef.current?.select();
        setIsOpen(true);
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [activeInputRef]);

  useEffect(() => {
    if (!isOpen) return;
    const dismissOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !pickerRef.current?.contains(event.target)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('pointerdown', dismissOutside);
    return () => document.removeEventListener('pointerdown', dismissOutside);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !results[selectedIndex]) return;
    document.getElementById(`${listId}-${selectedIndex}`)?.scrollIntoView({ block: 'nearest' });
  }, [isOpen, listId, selectedIndex, results]);

  const handleSelect = (medicine: MedicineSummaryDto) => {
    if (isWorstCase) { toast.info('Pratinjau data ekstrem tidak dapat ditambahkan ke transaksi.'); return; }
    posAudio.playItemAdd();
    if (onSelectMedicine) {
      onSelectMedicine(medicine);
    } else {
      addItem(medicine);
    }
    setQuery('');
    setIsOpen(false);
    // Tetap fokus di input untuk obat berikutnya
    activeInputRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setIsOpen(true);
      if (results.length > 0) {
        setSelectedIndex((prev) => (prev + 1) % results.length);
      }
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setIsOpen(true);
      if (results.length > 0) {
        setSelectedIndex((prev) => (prev - 1 + results.length) % results.length);
      }
      return;
    }

    if (!isOpen) return;

    if (e.key === 'Enter') {
      e.preventDefault();
      if (!isLoading && !loadError && results.length > 0 && results[selectedIndex]) {
        handleSelect(results[selectedIndex]);
      }
      return;
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      setIsOpen(false);
      activeInputRef.current?.blur();
      return;
    }
  };

  return (
    <div
      className={`relative w-full ${className}`}
      ref={pickerRef}
      onBlur={(event) => {
        const next = event.relatedTarget;
        if (next && !event.currentTarget.contains(next)) setIsOpen(false);
      }}
    >
      <label htmlFor={labelId} className="mb-2 block text-sm font-semibold text-ink">Cari obat</label>
      <div className="relative flex items-center">
        <div className="pointer-events-none absolute left-3.5 flex items-center text-ink-muted">
          <Search className="h-5 w-5" strokeWidth={1.75} />
        </div>

        <input
          ref={activeInputRef}
          role="combobox"
          id={labelId}
          aria-expanded={isOpen}
          aria-controls={isOpen && results.length > 0 ? listId : undefined}
          aria-autocomplete="list"
          aria-activedescendant={isOpen && results[selectedIndex] ? `${listId}-${selectedIndex}` : undefined}
          type="text"
          value={query}
          onChange={(e) => {
            const val = e.target.value;
            setQuery(val);
            setResults([]);
            setIsLoading(true);
            setIsOpen(true);
          }}
          onFocus={() => setIsOpen(true)}
          onKeyDown={handleKeyDown}
          placeholder="Cari obat, zat aktif, atau SKU"
          className="h-14 w-full rounded-control border border-line-input bg-surface py-2.5 pr-20 pl-11 text-base text-ink placeholder:text-ink-muted focus:border-action focus:ring-2 focus:ring-mint focus:outline-none"
        />

        <div className="absolute right-3 flex items-center gap-1.5">
          {isLoading && (
            <Loader2 className="h-4 w-4 animate-spin text-action" strokeWidth={2} />
          )}

          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                activeInputRef.current?.focus();
                setIsOpen(false);
              }}
              className="pos-instant flex h-9 w-9 items-center justify-center rounded-control text-ink-muted hover:bg-hover hover:text-ink"
              title="Bersihkan"
              aria-label="Bersihkan pencarian"
            >
              <X className="h-4 w-4" />
            </button>
          )}

        </div>
      </div>

      {/* Palet Hasil Pencarian Instan (0ms latency, tanpa animasi) */}
      {isOpen && (
        <>
          <div className="rhs-pos-search-results absolute top-full right-0 left-0 z-30 mt-1 max-h-[min(50dvh,24rem)] overflow-y-auto rounded-panel bg-surface shadow-float">
            {isLoading ? <p role="status" className="p-6 text-sm text-ink-muted">Mencari obat...</p> : loadError ? <div role="alert" className="p-5 text-sm text-danger-ink"><p>Pencarian gagal. {loadError} Coba muat hasil lagi.</p><button type="button" onClick={() => setRetry((value) => value + 1)} className="mt-2 font-semibold underline">Muat hasil lagi</button></div> : results.length === 0 ? (
              <div className="p-6 text-center">
                <p className="text-sm font-semibold text-ink">
                  Obat tidak ditemukan
                </p>
                <p className="mt-1 text-xs text-ink-muted">
                  Periksa ejaan nama obat, kandungan zat aktif, atau kode SKU.
                </p>
              </div>
            ) : (
              <ul id={listId} aria-label="Hasil pencarian obat" className="divide-y divide-line" role="listbox">
                {results.map((med, idx) => {
                  const isHighlighted = idx === selectedIndex;
                  const activeStock = med.totalActiveStockBaseUnit;
                  const isStockAvailable = activeStock > 0;
                  const baseUom = med.uomConversions?.find((u) => u.multiplierToBase === 1);
                  const displayPrice =
                    pricingTier === 'PARTNER'
                      ? baseUom?.sellingPricePartner ?? 0
                      : baseUom?.sellingPriceRegular ?? 0;

                  return (
                    <li
                      key={med.id}
                      id={`${listId}-${idx}`}
                      role="option"
                      aria-selected={isHighlighted}
                      onMouseEnter={() => setSelectedIndex(idx)}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => handleSelect(med)}
                      className={`pos-instant flex cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left transition-colors ${
                        isHighlighted
                          ? 'bg-selected'
                          : 'bg-surface hover:bg-hover'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="min-w-0 text-sm font-semibold text-ink [overflow-wrap:anywhere]">
                            {med.name}
                          </span>
                          <StatusBadge
                            kind="drug"
                            classification={med.classification}
                            compact
                          />
                        </div>

                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-ink-muted">
                          <span className="font-mono tabular-nums [overflow-wrap:anywhere]">SKU {med.sku}</span>
                          <span className="min-w-0 [overflow-wrap:anywhere]">
                            {med.activeIngredient}
                          </span>
                        </div>
                      </div>

                      <div className="flex max-w-[47%] flex-col items-end text-right [overflow-wrap:anywhere]">
                        <div className="tabular-nums font-mono text-sm font-semibold text-ink">
                          {formatRupiah(displayPrice)}
                          <span className="text-xs font-normal text-ink-muted">
                            /{med.baseUnit}
                          </span>
                        </div>

                        <div className="mt-0.5 flex flex-wrap items-center justify-end gap-1">
                          <Package
                            className={`h-3.5 w-3.5 shrink-0 ${
                              isStockAvailable ? 'text-action' : 'text-danger'
                            }`}
                          />
                          <span
                            className={`tabular-nums text-xs font-semibold ${
                              isStockAvailable ? 'text-ink' : 'text-danger'
                            }`}
                          >
                            Stok: {formatNumberId(activeStock)} {med.baseUnit}
                          </span>
                        </div>

                        {isHighlighted && (
                          <div className="mt-1 flex items-center gap-1 text-[11px] font-semibold text-action">
                            <CornerDownLeft className="h-3 w-3" />
                            <span>Tekan Enter</span>
                          </div>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-sunken px-4 py-2.5 text-xs text-ink-soft">
              <span className="pos-shortcuts">Pilih dengan tombol panah, lalu tekan Enter.</span>
              <span className="font-semibold text-ink">{results.length} obat ditemukan</span>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

export default PosSearchCommand;
