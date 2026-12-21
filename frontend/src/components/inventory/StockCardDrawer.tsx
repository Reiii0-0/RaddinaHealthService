import { MedicinePhoto } from '@/components/inventory/MedicinePhoto';
import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Box, Pill, RefreshCw, X } from 'lucide-react';
import { toast } from 'sonner';
import type {
  BatchStockItemDto,
  MedicineSummaryDto,
  StockCardEntryDto,
} from '@shared/api-contracts';
import { inventoryApi, medicinesApi } from '@/lib/api-client';
import {
  formatDateId,
  formatNumberId,
  formatRupiah,
} from '@/lib/formatters';
import { useAuthStore } from '@/stores/auth.store';
import { AccessibleDialog } from '@/components/shared/AccessibleDialog';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { FileDropzone } from '@/components/shared/FileDropzone';

const Medicine3DViewer = lazy(() =>
  import('@/components/shared/Medicine3DViewer').then((module) => ({
    default: module.Medicine3DViewer,
  })),
);

interface StockCardDrawerProps {
  medicine: MedicineSummaryDto | null;
  isOpen: boolean;
  onClose: () => void;
  onImageUpdated?: (newImagePath: string) => void;
}

type DrawerTab = 'batches' | 'uom' | 'cards' | 'photo';

function getJakartaDaysUntil(dateInput: string | null | undefined): number | undefined {
  if (!dateInput) return undefined;
  const isoPart = dateInput.slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoPart);
  if (!match) return undefined;
  const todayIso = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const [ty, tm, td] = todayIso.split('-').map(Number);
  const todayUtc = Date.UTC(ty, tm - 1, td);
  const targetUtc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Math.round((targetUtc - todayUtc) / 86400000);
}

export const StockCardDrawer: React.FC<StockCardDrawerProps> = ({
  medicine,
  isOpen,
  onClose,
  onImageUpdated,
}) => {
  const role = useAuthStore((state) => state.user?.role);
  const canManage = role === 'OWNER' || role === 'PHARMACIST';
  const requestGeneration = useRef(0);
  const [batchError, setBatchError] = useState('');
  const [cardsError, setCardsError] = useState('');
  const [cardsPage, setCardsPage] = useState(1);
  const [cardsHasMore, setCardsHasMore] = useState(false);
  const [show3D, setShow3D] = useState(false);
  const [webGlFailed, setWebGlFailed] = useState(false);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  const [activeTab, setActiveTab] = useState<DrawerTab>('batches');
  const [batches, setBatches] = useState<BatchStockItemDto[]>([]);
  const [entries, setEntries] = useState<StockCardEntryDto[]>([]);
  const [isLoadingBatches, setIsLoadingBatches] = useState(false);
  const [isLoadingCards, setIsLoadingCards] = useState(false);
  const [isUploading, setIsUploading] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setPrefersReducedMotion(mq.matches);
    const handler = (event: MediaQueryListEvent) => setPrefersReducedMotion(event.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  useEffect(() => {
    if (isOpen && medicine) {
      requestGeneration.current++;
      setActiveTab(canManage ? 'batches' : 'uom');
      setShow3D(false);
      setWebGlFailed(false);
      setCardsPage(1);
      if (canManage) {
        loadBatches(medicine.id);
        loadStockCards(medicine.id);
      }
    } else {
      requestGeneration.current++;
      setShow3D(false);
      setBatches([]);
      setEntries([]);
    }
  }, [isOpen, medicine?.id, canManage]);

  const loadBatches = async (medicineId: string) => {
    const generation = requestGeneration.current;
    setBatchError('');
    setIsLoadingBatches(true);
    try {
      const data = await inventoryApi.listBatches({ medicineId });
      if (generation === requestGeneration.current) setBatches(data.items);
    } catch (error) {
      if (generation === requestGeneration.current) {
        setBatchError(
          error instanceof Error
            ? error.message
            : 'Batch gagal dimuat. Periksa koneksi lalu coba lagi.',
        );
      }
    } finally {
      if (generation === requestGeneration.current) setIsLoadingBatches(false);
    }
  };

  const loadStockCards = async (medicineId: string, page = 1) => {
    const generation = requestGeneration.current;
    setCardsError('');
    setIsLoadingCards(true);
    try {
      const response = await inventoryApi.listStockCards({
        medicineId,
        page,
        limit: 25,
      });
      if (generation !== requestGeneration.current) return;
      setEntries((previous) => (page === 1 ? response.items : [...previous, ...response.items]));
      setCardsPage(page);
      setCardsHasMore(page < response.meta.totalPages);
    } catch (error) {
      if (generation === requestGeneration.current) {
        setCardsError(
          error instanceof Error
            ? error.message
            : 'Riwayat gagal dimuat. Periksa koneksi lalu coba lagi.',
        );
      }
    } finally {
      if (generation === requestGeneration.current) setIsLoadingCards(false);
    }
  };

  const handleUploadImage = async (file: File) => {
    if (!medicine) return;
    setIsUploading(true);
    try {
      const result = await medicinesApi.uploadImage(medicine.id, file);
      const imgPath = result.imagePath;
      toast.success('Foto kemasan obat berhasil diunggah.');
      if (onImageUpdated && imgPath) {
        onImageUpdated(imgPath);
      }
    } finally {
      setIsUploading(false);
    }
  };

  if (!isOpen || !medicine) return null;

  const nearestEdDays = getJakartaDaysUntil(medicine.earliestExpiryDate);

  return (
    <AccessibleDialog
      open={isOpen}
      onClose={onClose}
      labelledBy="stock-drawer-title"
      className="drawer w-full max-w-[520px]"
      closeDisabled={isUploading}
    >
      <div className="flex h-full w-full flex-col bg-surface text-ink">
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <h2 id="stock-drawer-title" className="break-words text-xl font-semibold tracking-tight text-ink">
              {medicine.name}
            </h2>
            <p className="mt-0.5 font-mono text-xs text-ink-muted">
              SKU: {medicine.sku} · {medicine.baseUnit}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-control text-ink-soft hover:bg-hover hover:text-ink"
            aria-label="Tutup laci rincian obat"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Ringkasan bentuk sediaan 2D (default) + inspeksi 3D atas permintaan pengguna */}
        <div className="space-y-3 border-b border-line bg-sunken px-5 py-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-2.5">
              <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-control border border-line bg-surface text-action">
                <Pill className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0 space-y-1">
                <p className="text-xs font-semibold text-ink">
                  Sediaan 2D: {medicine.baseUnit}
                </p>
                <p className="text-xs text-ink-soft">
                  Zat aktif: <span className="font-medium text-ink">{medicine.activeIngredient}</span>
                </p>
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  <StatusBadge kind="drug" status={medicine.classification} compact />
                  <StatusBadge kind="pareto" status={medicine.paretoClass} label={`Pareto ${medicine.paretoClass}`} compact />
                  {nearestEdDays !== undefined && (
                    <StatusBadge kind="batch" daysUntilExpiry={nearestEdDays} compact />
                  )}
                </div>
              </div>
            </div>

            <div className="shrink-0 text-right">
              <p className="text-[11px] text-ink-muted">Stok aktif</p>
              <p className="tabular-nums text-lg font-bold text-ink">
                {formatNumberId(medicine.totalActiveStockBaseUnit)} {medicine.baseUnit}
              </p>
              <p className="tabular-nums text-[11px] text-ink-muted">
                Min {formatNumberId(medicine.minStockBaseUnit)}
              </p>
            </div>
          </div>

          {prefersReducedMotion && (
            <p className="text-xs text-ink-soft">
              Mode gerak dikurangi aktif. Ringkasan 2D menjadi tampilan utama; inspeksi 3D tetap dapat dibuka tanpa rotasi otomatis.
            </p>
          )}

          {webGlFailed && (
            <p role="status" className="text-xs text-warn-ink">
              WebGL tidak tersedia pada peramban ini. Ringkasan bentuk sediaan 2D di atas tetap dapat digunakan.
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-expanded={show3D}
              onClick={() => {
                setWebGlFailed(false);
                setShow3D((prev) => !prev);
              }}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-control border border-line-input bg-surface px-3 py-1.5 text-xs font-semibold text-ink hover:bg-hover"
            >
              <Box className="h-3.5 w-3.5 text-action" aria-hidden="true" />
              <span>{show3D ? 'Tutup inspeksi bentuk 3D' : 'Muat inspeksi bentuk 3D'}</span>
            </button>
          </div>

          {show3D && (
            <Suspense
              fallback={
                <div className="flex min-h-48 items-center justify-center rounded-panel border border-line bg-surface text-xs text-ink-muted">
                  Memuat inspeksi bentuk 3D...
                </div>
              }
            >
              <Medicine3DViewer
                name={medicine.name}
                dosageForm={medicine.baseUnit}
                activeIngredient={medicine.activeIngredient}
                onWebGlUnavailable={() => setWebGlFailed(true)}
                className="w-full"
              />
            </Suspense>
          )}
        </div>

        {/* Tab Navigasi Laci */}
        <div className="flex shrink-0 overflow-x-auto border-b border-line bg-surface px-3 text-sm font-semibold [&>button]:whitespace-nowrap">
          {canManage && (
            <button
              type="button"
              aria-pressed={activeTab === 'batches'}
              onClick={() => setActiveTab('batches')}
              className={`flex items-center gap-1.5 border-b-2 px-3 py-3 transition-colors ${
                activeTab === 'batches'
                  ? 'border-action font-bold text-ink'
                  : 'border-transparent text-ink-muted hover:text-ink'
              }`}
            >
              <span>Batch ({batches.length})</span>
            </button>
          )}

          <button
            type="button"
            aria-pressed={activeTab === 'uom'}
            onClick={() => setActiveTab('uom')}
            className={`border-b-2 px-3 py-3 transition-colors ${
              activeTab === 'uom'
                ? 'border-action font-bold text-ink'
                : 'border-transparent text-ink-muted hover:text-ink'
            }`}
          >
            <span>Satuan &amp; harga</span>
          </button>

          {canManage && (
            <button
              type="button"
              aria-pressed={activeTab === 'cards'}
              onClick={() => setActiveTab('cards')}
              className={`border-b-2 px-3 py-3 transition-colors ${
                activeTab === 'cards'
                  ? 'border-action font-bold text-ink'
                  : 'border-transparent text-ink-muted hover:text-ink'
              }`}
            >
              <span>Riwayat stok</span>
            </button>
          )}

          <button
            type="button"
            aria-pressed={activeTab === 'photo'}
            onClick={() => setActiveTab('photo')}
            className={`border-b-2 px-3 py-3 transition-colors ${
              activeTab === 'photo'
                ? 'border-action font-bold text-ink'
                : 'border-transparent text-ink-muted hover:text-ink'
            }`}
          >
            <span>Foto kemasan</span>
          </button>
        </div>

        {/* Isi Tab */}
        <div className="flex-1 overflow-y-auto p-4 text-xs">
          {batchError && activeTab === 'batches' && (
            <p role="alert" className="mb-3 rounded-control border border-danger bg-danger-soft p-3 text-xs text-danger-ink">
              {batchError}{' '}
              <button type="button" onClick={() => loadBatches(medicine.id)} className="font-semibold underline">
                Muat ulang batch
              </button>
            </p>
          )}
          {cardsError && activeTab === 'cards' && (
            <p role="alert" className="mb-3 rounded-control border border-danger bg-danger-soft p-3 text-xs text-danger-ink">
              {cardsError}{' '}
              <button type="button" onClick={() => loadStockCards(medicine.id)} className="font-semibold underline">
                Muat ulang riwayat
              </button>
            </p>
          )}

          {activeTab === 'batches' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs text-ink-muted">
                <span>Urutan batch FEFO berdasarkan tanggal kedaluwarsa</span>
                <button
                  type="button"
                  onClick={() => loadBatches(medicine.id)}
                  className="inline-flex items-center gap-1 font-semibold text-action hover:underline"
                >
                  <RefreshCw className={`h-3 w-3 ${isLoadingBatches ? 'animate-spin' : ''}`} />
                  <span>Segarkan</span>
                </button>
              </div>

              {isLoadingBatches ? (
                <div className="py-12 text-center text-ink-muted">Memuat data batch FEFO...</div>
              ) : batches.length === 0 ? (
                <div className="rounded-control border border-line bg-sunken p-6 text-center text-ink-muted">
                  Belum ada batch aktif untuk obat ini. Terima faktur PBF untuk menambah stok.
                </div>
              ) : (
                <ul className="divide-y divide-line rounded-control border border-line bg-surface">
                  {batches.map((batch, idx) => {
                    const days = batch.daysUntilExpiry;
                    const isFirstActive = idx === 0 && days > 0;
                    const isExpired = days <= 0;

                    return (
                      <li
                        key={batch.id}
                        className={`p-3 ${
                          isExpired ? 'bg-danger-soft/50' : isFirstActive ? 'bg-selected/70' : ''
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono font-semibold text-ink">{batch.batchNumber}</span>
                            {isFirstActive && (
                              <span className="rounded-full border border-line-input bg-selected px-2 py-0.5 text-[11px] font-semibold text-ink">
                                Dijual lebih dulu
                              </span>
                            )}
                            {isExpired && (
                              <span className="rounded-full bg-danger px-2 py-0.5 text-[11px] font-semibold text-white">
                                Tidak dijual
                              </span>
                            )}
                          </div>
                          <span className="tabular-nums font-semibold text-ink">
                            {formatNumberId(batch.currentStock)} {batch.baseUnit}
                          </span>
                        </div>

                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted">
                          <span>PBF: {batch.supplierName}</span>
                          <div className="flex items-center gap-2">
                            <span className="tabular-nums">ED: {formatDateId(batch.expiryDate)}</span>
                            <StatusBadge kind="batch" daysUntilExpiry={days} compact />
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}

          {activeTab === 'uom' && (
            <div className="space-y-3">
              <p className="text-xs text-ink-muted">Tingkatan harga jual per satuan kemasan</p>
              <div className="overflow-x-auto rounded-control border border-line">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-line bg-sunken text-ink-soft">
                    <tr>
                      <th scope="col" className="px-3 py-2 font-semibold">Kemasan</th>
                      <th scope="col" className="px-3 py-2 text-right font-semibold">Pengali</th>
                      <th scope="col" className="px-3 py-2 text-right font-semibold">Harga reguler</th>
                      <th scope="col" className="px-3 py-2 text-right font-semibold">Harga mitra</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line bg-surface">
                    {medicine.uomConversions.map((uom) => (
                      <tr key={uom.unitName} className="hover:bg-hover">
                        <td className="px-3 py-2 font-semibold text-ink">{uom.unitName}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-ink-soft">
                          x{uom.multiplierToBase}
                        </td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums text-ink">
                          {formatRupiah(uom.sellingPriceRegular)}
                        </td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums text-action">
                          {formatRupiah(uom.sellingPricePartner)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'cards' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs text-ink-muted">
                <span>Buku besar mutasi stok permanen</span>
                <button
                  type="button"
                  onClick={() => loadStockCards(medicine.id)}
                  className="inline-flex items-center gap-1 font-semibold text-action hover:underline"
                >
                  <RefreshCw className={`h-3 w-3 ${isLoadingCards ? 'animate-spin' : ''}`} />
                  <span>Segarkan</span>
                </button>
              </div>

              {isLoadingCards && entries.length === 0 ? (
                <div className="py-12 text-center text-ink-muted">Memuat data kartu stok...</div>
              ) : entries.length === 0 ? (
                <div className="rounded-control border border-line bg-sunken p-6 text-center text-ink-muted">
                  Belum ada mutasi stok untuk obat ini.
                </div>
              ) : (
                <>
                  <ul className="divide-y divide-line rounded-control border border-line bg-surface">
                    {entries.map((entry) => {
                      const isPositive = entry.qtyChange > 0;
                      return (
                        <li key={entry.id} className="p-3 hover:bg-hover">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <StatusBadge kind="movement" movementType={entry.movementType} compact />
                              <span className="font-mono text-xs text-ink-soft">
                                Batch: {entry.batchNumber}
                              </span>
                            </div>
                            <span className="tabular-nums text-xs text-ink-muted">
                              {formatDateId(entry.createdAt, { includeTime: true })}
                            </span>
                          </div>

                          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span className="text-ink-muted">
                              Ref: <span className="font-mono text-ink-soft">{entry.referenceId}</span>
                            </span>
                            <div className="flex items-center gap-2 tabular-nums">
                              <span
                                className={`font-semibold ${
                                  isPositive ? 'text-action' : 'text-danger-ink'
                                }`}
                              >
                                {isPositive ? `+${formatNumberId(entry.qtyChange)}` : formatNumberId(entry.qtyChange)}
                              </span>
                              <span className="text-ink-muted">saldo</span>
                              <span className="font-bold text-ink">
                                {formatNumberId(entry.balanceAfter)} {entry.baseUnit}
                              </span>
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>

                  {cardsHasMore && (
                    <button
                      type="button"
                      disabled={isLoadingCards}
                      onClick={() => loadStockCards(medicine.id, cardsPage + 1)}
                      className="min-h-10 w-full rounded-control border border-line-input bg-surface px-3 py-2 text-xs font-semibold text-ink hover:bg-hover"
                    >
                      {isLoadingCards ? 'Memuat mutasi...' : 'Muat mutasi berikutnya'}
                    </button>
                  )}
                </>
              )}
            </div>
          )}

          {activeTab === 'photo' && (
            <div className="space-y-4">
              <div>
                <h3 className="text-sm font-semibold text-ink">Foto kemasan obat</h3>
                <p className="mt-0.5 text-xs text-ink-muted">
                  Unggah berkas foto kemasan resmi (JPEG, PNG, atau WEBP maks 5 MB).
                </p>
              </div>

              {medicine.imagePath && (
                <div className="rounded-control border border-line bg-canvas p-3 text-center">
                  <MedicinePhoto
                    src={medicine.imagePath}
                    alt={medicine.name}
                    className="mx-auto max-h-48 rounded object-contain"
                  />
                </div>
              )}

              {canManage && (
                <FileDropzone
                  label="Unggah foto kemasan obat"
                  acceptMimeTypes={['image/jpeg', 'image/png', 'image/webp']}
                  maxSizeBytes={5 * 1024 * 1024}
                  onUploadFile={handleUploadImage}
                  isUploading={isUploading}
                />
              )}
            </div>
          )}
        </div>
      </div>
    </AccessibleDialog>
  );
};

export default StockCardDrawer;
