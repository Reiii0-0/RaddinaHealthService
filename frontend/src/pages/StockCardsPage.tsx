import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Lock,
  RefreshCw,
  Search,
} from 'lucide-react';
import type { StockCardEntryDto } from '@shared/api-contracts';
import { inventoryApi } from '@/lib/api-client';
import { formatDateId, formatNumberId } from '@/lib/formatters';
import { Pagination } from '@/components/shared/Pagination';
import { StatusBadge } from '@/components/shared/StatusBadge';

export const StockCardsPage: React.FC = () => {
  const requestId = useRef(0);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(25);
  const [meta, setMeta] = useState({ page: 1, limit: 25, totalItems: 0, totalPages: 1 });
  const [loadError, setLoadError] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [cards, setCards] = useState<StockCardEntryDto[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [movementFilter, setMovementFilter] = useState('');
  const [search, setSearch] = useState('');

  useEffect(() => {
    loadStockCards();
  }, [movementFilter, search, dateFrom, dateTo, page, limit]);

  const loadStockCards = async () => {
    const current = ++requestId.current;
    setLoadError('');
    setIsLoading(true);
    try {
      const res = await inventoryApi.listStockCards({
        movementType:
          movementFilter === 'IN_INVOICE' ||
          movementFilter === 'OUT_SALE' ||
          movementFilter === 'ADJUSTMENT'
            ? movementFilter
            : undefined,
        search,
        dateFrom,
        dateTo,
        page,
        limit,
      });
      if (current !== requestId.current) return;
      setCards(res.items);
      setMeta(res.meta);
    } catch (error) {
      if (current === requestId.current) {
        setLoadError(
          error instanceof Error
            ? error.message
            : 'Kartu stok gagal dimuat. Periksa koneksi lalu coba lagi.',
        );
      }
    } finally {
      if (current === requestId.current) setIsLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Kartu stok</h1>
          <p className="mt-1 text-sm text-ink-soft">
            Buku besar mutasi stok masuk, keluar penjualan, dan saldo akhir per batch
          </p>
        </div>

        <button
          type="button"
          onClick={loadStockCards}
          disabled={isLoading}
          className="inline-flex min-h-10 items-center gap-2 rounded-control border border-line-input bg-surface px-4 text-xs font-semibold text-ink hover:bg-hover active:bg-selected disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin text-action' : ''}`} />
          <span>Segarkan catatan</span>
        </button>
      </div>

      <div className="flex items-center gap-2.5 rounded-control border border-line bg-sunken px-4 py-3 text-xs text-ink-soft">
        <Lock className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
        <span>
          Kartu stok bersifat permanen. Catatan mutasi tidak dapat diubah atau dihapus untuk menjaga keabsahan audit persediaan farmasi.
        </span>
      </div>

      {/* Baris Filter Utama */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
          <input
            type="text"
            value={search}
            aria-label="Cari mutasi stok"
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Cari obat, nomor batch, referensi, atau staf..."
            className="h-10 w-full rounded-control border border-line-input bg-surface pl-10 pr-3.5 text-sm text-ink placeholder:text-ink-muted focus:border-action focus:outline-none"
          />
        </div>

        <select
          value={movementFilter}
          onChange={(e) => {
            setMovementFilter(e.target.value);
            setPage(1);
          }}
          className="h-10 rounded-control border border-line-input bg-surface px-3 text-sm text-ink focus:border-action focus:outline-none"
          aria-label="Filter jenis mutasi stok"
        >
          <option value="">Semua jenis mutasi</option>
          <option value="IN_INVOICE">Masuk faktur PBF</option>
          <option value="OUT_SALE">Keluar penjualan kasir</option>
          <option value="ADJUSTMENT">Penyesuaian stok</option>
        </select>
      </div>

      {/* Filter Tanggal Terlipat */}
      <details className="rounded-control border border-line bg-surface px-4 py-2.5 text-sm">
        <summary className="w-fit cursor-pointer py-1 font-semibold text-action">
          Filter rentang tanggal{(dateFrom || dateTo) ? ' (aktif)' : ''}
        </summary>
        <div className="mt-3 flex flex-wrap items-end gap-3 border-t border-line pt-3">
          <label className="flex flex-col gap-1 text-xs font-medium text-ink-soft">
            <span>Dari tanggal</span>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
                setPage(1);
              }}
              className="h-10 rounded-control border border-line-input bg-surface px-3 tabular-nums text-sm text-ink"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-ink-soft">
            <span>Sampai tanggal</span>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                setPage(1);
              }}
              className="h-10 rounded-control border border-line-input bg-surface px-3 tabular-nums text-sm text-ink"
            />
          </label>
          {(dateFrom || dateTo) && (
            <button
              type="button"
              onClick={() => {
                setDateFrom('');
                setDateTo('');
                setPage(1);
              }}
              className="min-h-10 rounded-control border border-line-input bg-surface px-3 text-xs font-semibold text-ink hover:bg-hover"
            >
              Reset tanggal
            </button>
          )}
        </div>
      </details>

      {loadError && (
        <div
          role="alert"
          className="rounded-control border border-danger bg-danger-soft p-4 text-sm text-danger-ink"
        >
          {loadError}{' '}
          <button type="button" onClick={loadStockCards} className="ml-2 font-semibold underline">
            Coba muat ulang
          </button>
        </div>
      )}

      {/* Tampilan Ponsel (< md, 390px): Kartu Berurutan dengan Delta +/- & Saldo Akhir Langsung Terbaca */}
      <div className="overflow-hidden rounded-panel border border-line bg-surface md:hidden">
        {isLoading ? (
          <div role="status" className="flex items-center justify-center gap-2 py-12 text-sm text-ink-muted">
            <RefreshCw className="h-4 w-4 animate-spin text-action" />
            <span>Memuat mutasi stok...</span>
          </div>
        ) : !loadError && cards.length === 0 ? (
          <p className="p-6 text-center text-sm text-ink-muted">
            Belum ada mutasi yang cocok. Periksa filter atau kata pencarian.
          </p>
        ) : (
          <div className="divide-y divide-line">
            {cards.map((entry) => {
              const isPositive = entry.qtyChange > 0;
              return (
                <article key={entry.id} className="space-y-2.5 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <h2 className="min-w-0 break-words text-sm font-semibold text-ink">
                      {entry.medicineName}
                    </h2>
                    <StatusBadge
                      kind="movement"
                      movementType={entry.movementType}
                      compact
                      className="shrink-0"
                    />
                  </div>

                  {/* Perubahan (+/-) dan Saldo Akhir langsung terlihat tanpa geser horizontal */}
                  <dl className="grid grid-cols-2 gap-3 rounded-control bg-sunken px-3 py-2.5">
                    <div>
                      <dt className="text-[11px] font-medium text-ink-soft">Perubahan</dt>
                      <dd
                        className={`mt-0.5 flex items-center gap-1 text-base font-bold tabular-nums ${
                          isPositive ? 'text-action' : 'text-danger-ink'
                        }`}
                      >
                        {isPositive ? (
                          <ArrowUpRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                        ) : (
                          <ArrowDownRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                        )}
                        <span>
                          {isPositive ? '+' : ''}
                          {formatNumberId(entry.qtyChange)} {entry.baseUnit}
                        </span>
                      </dd>
                    </div>

                    <div className="text-right">
                      <dt className="text-[11px] font-medium text-ink-soft">Saldo akhir</dt>
                      <dd className="mt-0.5 text-base font-bold tabular-nums text-ink">
                        {formatNumberId(entry.balanceAfter)}{' '}
                        <span className="text-xs font-normal text-ink-soft">{entry.baseUnit}</span>
                      </dd>
                    </div>
                  </dl>

                  <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
                    <div>
                      <dt className="text-ink-muted">Batch</dt>
                      <dd className="font-mono font-semibold text-ink-soft">{entry.batchNumber}</dd>
                    </div>
                    <div className="text-right">
                      <dt className="text-ink-muted">Waktu</dt>
                      <dd className="tabular-nums text-ink-soft">
                        {formatDateId(entry.createdAt, { includeTime: true })}
                      </dd>
                    </div>
                    <div className="col-span-2">
                      <dt className="text-ink-muted">Referensi &amp; staf</dt>
                      <dd className="break-all font-mono text-ink-soft">
                        {entry.referenceId} · <span className="font-sans">{entry.actorFullName}</span>
                      </dd>
                    </div>
                  </dl>
                </article>
              );
            })}
          </div>
        )}
        <Pagination
          meta={meta}
          onPage={setPage}
          onLimit={(next) => {
            setLimit(next);
            setPage(1);
          }}
          busy={isLoading}
        />
      </div>

      {/* Tampilan Desktop (md+): Tabel Semantik Penuh Rata Kanan untuk Angka */}
      <div className="hidden overflow-hidden rounded-panel border border-line bg-surface md:block">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1000px] text-left text-sm">
            <thead className="sticky top-0 z-10 border-b border-line bg-sunken text-ink-soft">
              <tr className="h-10 text-xs font-semibold">
                <th scope="col" className="px-4 py-2">Waktu</th>
                <th scope="col" className="px-3 py-2">Obat</th>
                <th scope="col" className="px-3 py-2">Batch</th>
                <th scope="col" className="px-3 py-2">Jenis mutasi</th>
                <th scope="col" className="px-3 py-2">Referensi</th>
                <th scope="col" className="px-3 py-2 text-right">Perubahan</th>
                <th scope="col" className="px-4 py-2 text-right">Saldo akhir</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line text-ink">
              {isLoading ? (
                <tr>
                  <td colSpan={7} className="py-16 text-center text-ink-muted">
                    <div className="flex items-center justify-center gap-2">
                      <RefreshCw className="h-4 w-4 animate-spin text-action" />
                      <span>Memuat buku kartu stok...</span>
                    </div>
                  </td>
                </tr>
              ) : cards.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-16 text-center text-ink-muted">
                    Belum ada mutasi stok. Terima faktur atau lakukan penjualan untuk mulai mencatat.
                  </td>
                </tr>
              ) : (
                cards.map((entry) => {
                  const isPositive = entry.qtyChange > 0;

                  return (
                    <tr key={entry.id} className="h-12 transition-colors hover:bg-hover">
                      <td className="whitespace-nowrap px-4 py-2 tabular-nums text-xs text-ink-muted">
                        {formatDateId(entry.createdAt, { includeTime: true })}
                      </td>

                      <td className="px-3 py-2">
                        <div className="font-semibold text-ink">{entry.medicineName}</div>
                        <div className="text-xs text-ink-muted">Oleh: {entry.actorFullName}</div>
                      </td>

                      <td className="px-3 py-2 font-mono text-xs font-semibold text-ink-soft">
                        {entry.batchNumber}
                      </td>

                      <td className="px-3 py-2">
                        <StatusBadge kind="movement" movementType={entry.movementType} compact />
                      </td>

                      <td className="px-3 py-2 font-mono text-xs text-ink-muted">
                        {entry.referenceId}
                      </td>

                      <td className="px-3 py-2 text-right">
                        <div className="inline-flex items-center justify-end gap-1 font-semibold tabular-nums">
                          {isPositive ? (
                            <span className="inline-flex items-center text-action">
                              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                              +{formatNumberId(entry.qtyChange)}
                            </span>
                          ) : (
                            <span className="inline-flex items-center text-danger-ink">
                              <ArrowDownRight className="h-3.5 w-3.5" aria-hidden="true" />
                              {formatNumberId(entry.qtyChange)}
                            </span>
                          )}
                          <span className="text-xs font-normal text-ink-muted">
                            {entry.baseUnit}
                          </span>
                        </div>
                      </td>

                      <td className="px-4 py-2 text-right text-sm font-bold tabular-nums text-ink">
                        {formatNumberId(entry.balanceAfter)}{' '}
                        <span className="text-xs font-normal text-ink-muted">{entry.baseUnit}</span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <Pagination
          meta={meta}
          onPage={setPage}
          onLimit={(next) => {
            setLimit(next);
            setPage(1);
          }}
          busy={isLoading}
        />
      </div>
    </div>
  );
};

export default StockCardsPage;
