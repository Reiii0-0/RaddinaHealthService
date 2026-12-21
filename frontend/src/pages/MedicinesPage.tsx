import { MedicinePhoto } from '@/components/inventory/MedicinePhoto';
import React, { useEffect, useRef, useState } from 'react';
import {
  History,
  Pencil,
  Pill,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  CreateMedicineRequestDto,
  MedicineSummaryDto,
} from '@shared/api-contracts';
import { ApiError, categoriesApi, medicinesApi, type CategoryDto } from '@/lib/api-client';
import {
  formatDateId,
  formatNumberId,
  formatRupiah,
} from '@/lib/formatters';
import { useAuthStore } from '@/stores/auth.store';
import { Pagination } from '@/components/shared/Pagination';
import { ConfirmModal } from '@/components/shared/ConfirmModal';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { MedicineFormModal } from '@/components/inventory/MedicineFormModal';
import { StockCardDrawer } from '@/components/inventory/StockCardDrawer';

type StockStatusFilter = 'ALL' | 'LOW' | 'EMPTY' | 'NEAR_ED';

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

function getBaseSellingPrice(med: MedicineSummaryDto): number | null {
  const baseUom = med.uomConversions.find((uom) => uom.multiplierToBase === 1);
  return baseUom ? baseUom.sellingPriceRegular : null;
}

export const MedicinesPage: React.FC = () => {
  const requestId = useRef(0);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(25);
  const [meta, setMeta] = useState({ page: 1, limit: 25, totalItems: 0, totalPages: 1 });
  const [loadError, setLoadError] = useState('');
  const [isDeleting, setIsDeleting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [medicines, setMedicines] = useState<MedicineSummaryDto[]>([]);
  const [categories, setCategories] = useState<CategoryDto[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('');
  const [selectedPareto, setSelectedPareto] = useState('');
  const [statusFilter, setStatusFilter] = useState<StockStatusFilter>(() => {
    const requested = new URLSearchParams(window.location.search).get('stockStatus');
    return requested === 'LOW' || requested === 'EMPTY' || requested === 'NEAR_ED'
      ? requested
      : 'ALL';
  });

  const [isFormModalOpen, setIsFormModalOpen] = useState(false);
  const [editingMedicine, setEditingMedicine] = useState<MedicineSummaryDto | null>(null);
  const [inspectingMedicine, setInspectingMedicine] = useState<MedicineSummaryDto | null>(null);
  const [medicineToDelete, setMedicineToDelete] = useState<MedicineSummaryDto | null>(null);
  const [isStockDrawerOpen, setIsStockDrawerOpen] = useState(false);

  const { user } = useAuthStore();
  const isManager = user?.role === 'OWNER' || user?.role === 'PHARMACIST';

  useEffect(() => {
    loadCategories();
  }, []);

  useEffect(() => {
    loadMedicines();
  }, [search, selectedCategory, selectedPareto, statusFilter, page, limit]);

  const loadCategories = async () => {
    try {
      const data = await categoriesApi.list();
      setCategories(data);
    } catch {
      toast.error('Kategori gagal dimuat. Periksa koneksi dan segarkan halaman.');
    }
  };

  const loadMedicines = async () => {
    const current = ++requestId.current;
    setIsLoading(true);
    setLoadError('');
    try {
      const res = await medicinesApi.list({
        search: search || undefined,
        categoryId: selectedCategory || undefined,
        paretoClass:
          selectedPareto === 'A' || selectedPareto === 'B' || selectedPareto === 'C'
            ? selectedPareto
            : undefined,
        stockStatus: statusFilter,
        page,
        limit,
      });
      if (current !== requestId.current) return;
      setMedicines(res.items);
      setMeta(res.meta);
    } catch (err: unknown) {
      if (current === requestId.current) {
        const message = err instanceof ApiError && err.statusCode >= 500
          ? `Katalog obat gagal dimuat (HTTP ${err.statusCode}). Penyebab rinci belum tersedia. Segarkan daftar; hubungi administrator jika tetap gagal.`
          : err instanceof Error
            ? err.message
            : 'Katalog gagal dimuat. Periksa koneksi lalu segarkan data.';
        setLoadError(message);
      }
    } finally {
      if (current === requestId.current) setIsLoading(false);
    }
  };

  const handleSaveMedicine = async (dto: CreateMedicineRequestDto) => {
    if (isSaving) return;
    setIsSaving(true);
    try {
      if (editingMedicine) {
        await medicinesApi.update(editingMedicine.id, dto);
        toast.success(`Data obat ${dto.name} berhasil diperbarui.`);
      } else {
        await medicinesApi.create(dto);
        toast.success(`Obat ${dto.name} berhasil ditambahkan ke katalog.`);
      }
      setIsFormModalOpen(false);
      setEditingMedicine(null);
      loadMedicines();
    } finally {
      setIsSaving(false);
    }
  };

  const executeDeleteMedicine = async (med: MedicineSummaryDto) => {
    if (isDeleting) return;
    setIsDeleting(true);
    try {
      const result = await medicinesApi.remove(med.id);
      const outcome = result?.mode === 'HARD_DELETE'
        ? 'dihapus'
        : result?.mode === 'SOFT_DEACTIVATE' ? 'dinonaktifkan' : 'dikeluarkan';
      toast.success(`Obat ${med.name} telah ${outcome} dari katalog.`);
      setMedicineToDelete(null);
      loadMedicines();
    } catch (err: unknown) {
      toast.error(
        err instanceof Error
          ? err.message
          : 'Obat gagal dikeluarkan dari katalog. Periksa koneksi lalu coba lagi.',
      );
    } finally {
      setIsDeleting(false);
    }
  };

  const handleOpenStockCard = (med: MedicineSummaryDto) => {
    setInspectingMedicine(med);
    setIsStockDrawerOpen(true);
  };

  const statusTabs: Array<{ value: StockStatusFilter; label: string }> = [
    { value: 'ALL', label: 'Semua' },
    { value: 'LOW', label: 'Menipis' },
    { value: 'EMPTY', label: 'Habis' },
    { value: 'NEAR_ED', label: 'Mendekati ED' },
  ];

  return (
    <div className="space-y-6">
      <div className="rhs-page-heading">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Obat</h1>
          <p className="mt-1 text-sm text-ink-soft">
            Katalog obat, harga satuan dasar, stok layak jual, dan tanggal kedaluwarsa terdekat
          </p>
        </div>

        {isManager && (
          <button
            type="button"
            onClick={() => {
              setEditingMedicine(null);
              setIsFormModalOpen(true);
            }}
            className="inline-flex min-h-10 items-center gap-2 rounded-control bg-action px-4 text-sm font-semibold text-nav-ink transition-colors hover:bg-action-hover active:bg-action-press"
          >
            <Plus className="h-4 w-4" />
            <span>Tambah obat</span>
          </button>
        )}
      </div>

      {/* Filter Ringkas */}
      <div className="rhs-filter-bar">
        <div className="relative min-w-0 flex-[1_1_17rem]">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
          <input
            type="text"
            value={search}
            aria-label="Cari obat"
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Cari nama obat, SKU, atau zat aktif..."
            className="h-10 w-full rounded-control border border-line-input bg-surface pl-10 pr-3.5 text-sm text-ink placeholder:text-ink-muted focus:border-action focus:outline-none"
          />
        </div>

        <select
          value={selectedCategory}
          onChange={(e) => {
            setSelectedCategory(e.target.value);
            setPage(1);
          }}
          className="h-10 rounded-control border border-line-input bg-surface px-3 text-sm text-ink focus:border-action focus:outline-none"
          aria-label="Filter kategori obat"
        >
          <option value="">Semua kategori</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>

        <select
          value={selectedPareto}
          onChange={(e) => {
            setSelectedPareto(e.target.value);
            setPage(1);
          }}
          className="h-10 rounded-control border border-line-input bg-surface px-3 text-sm text-ink focus:border-action focus:outline-none"
          aria-label="Filter kelas Pareto"
        >
          <option value="">Semua Pareto</option>
          <option value="A">Kelas A (80% omzet)</option>
          <option value="B">Kelas B (15% omzet)</option>
          <option value="C">Kelas C (5% omzet)</option>
        </select>

        <div className="inline-flex flex-wrap rounded-control border border-line bg-sunken p-1">
          {statusTabs.map((tab) => (
            <button
              key={tab.value}
              type="button"
              aria-pressed={statusFilter === tab.value}
              onClick={() => {
                setStatusFilter(tab.value);
                setPage(1);
              }}
              className={`rounded-control px-3 py-1.5 text-xs font-semibold transition-colors ${
                statusFilter === tab.value
                  ? 'border border-line-input bg-selected text-ink'
                  : 'text-ink-soft hover:text-ink'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={loadMedicines}
          disabled={isLoading}
          className="flex h-10 w-10 items-center justify-center rounded-control border border-line-input bg-surface text-ink-soft hover:bg-hover active:bg-selected disabled:opacity-50"
          title="Segarkan data obat"
          aria-label="Segarkan data obat"
        >
          <RefreshCw className={`h-4 w-4 ${isLoading ? 'animate-spin text-action' : ''}`} />
        </button>
      </div>

      {loadError && (
        <div
          role="alert"
          className="rounded-control border border-danger bg-danger-soft p-4 text-sm text-danger-ink"
        >
          {loadError}{' '}
          <button type="button" onClick={loadMedicines} className="ml-2 font-semibold underline">
            Coba muat ulang
          </button>
        </div>
      )}

      {/* Tampilan Ponsel (< md): Prioritaskan Nama, Harga, Stok, ED Terdekat, dan Aksi Eksplisit */}
      <div className="overflow-hidden rounded-panel border border-line bg-surface md:hidden">
        {isLoading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-sm text-ink-muted">
            <RefreshCw className="h-4 w-4 animate-spin text-action" />
            <span>Memuat katalog obat...</span>
          </div>
        ) : medicines.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-4 py-12 text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-selected text-action">
              <Pill className="h-5 w-5" />
            </div>
            <p className="text-sm font-semibold text-ink">Belum ada obat yang cocok dengan filter</p>
            <p className="mt-1 text-xs text-ink-muted">
              Ubah kata kunci pencarian atau tambahkan obat baru ke katalog apotek.
            </p>
            {isManager && (
              <button
                type="button"
                onClick={() => {
                  setEditingMedicine(null);
                  setIsFormModalOpen(true);
                }}
                className="mt-4 inline-flex min-h-10 items-center gap-1.5 rounded-control bg-action px-4 text-xs font-semibold text-nav-ink hover:bg-action-hover"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Tambah obat</span>
              </button>
            )}
          </div>
        ) : (
          <div className="divide-y divide-line">
            {medicines.map((med) => {
              const daysUntilExpiry = getJakartaDaysUntil(med.earliestExpiryDate);
              const basePrice = getBaseSellingPrice(med);
              const isLowStock =
                med.totalActiveStockBaseUnit === 0 ||
                med.totalActiveStockBaseUnit <= med.minStockBaseUnit;

              return (
                <article key={med.id} className="space-y-3 p-4">
                  <div className="flex items-start gap-3">
                    {med.imagePath && (
                      <MedicinePhoto
                        src={med.imagePath}
                        alt=""
                        className="h-10 w-10 shrink-0 rounded-control border border-line object-cover"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <h2 className="break-words text-sm font-semibold text-ink">{med.name}</h2>
                      <p className="mt-0.5 text-xs text-ink-soft">
                        {med.activeIngredient} · <span className="font-mono text-ink-muted">{med.sku}</span>
                      </p>
                    </div>
                  </div>

                  <dl className="grid grid-cols-2 gap-3 text-xs">
                    <div>
                      <dt className="text-ink-muted">Stok layak jual</dt>
                      <dd
                        className={`mt-0.5 text-sm font-semibold tabular-nums ${
                          isLowStock ? 'text-danger-ink' : 'text-ink'
                        }`}
                      >
                        {formatNumberId(med.totalActiveStockBaseUnit)} {med.baseUnit}
                      </dd>
                      <dd className="tabular-nums text-ink-muted">
                        {isLowStock ? 'Stok rendah · ' : ''}Min {formatNumberId(med.minStockBaseUnit)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-ink-muted">ED terdekat</dt>
                      <dd className="mt-0.5 font-semibold tabular-nums text-ink">
                        {med.earliestExpiryDate ? formatDateId(med.earliestExpiryDate) : 'Belum ada batch'}
                      </dd>
                      {daysUntilExpiry !== undefined && (
                        <dd className="mt-1"><StatusBadge kind="batch" daysUntilExpiry={daysUntilExpiry} compact /></dd>
                      )}
                    </div>
                    <div>
                      <dt className="text-ink-muted">Harga dasar</dt>
                      <dd className="mt-0.5 font-semibold tabular-nums text-ink">
                        {basePrice !== null ? formatRupiah(basePrice) : 'Belum diatur'}
                      </dd>
                      <dd className="text-ink-muted">per {med.baseUnit}</dd>
                    </div>
                  </dl>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <StatusBadge kind="drug" status={med.classification} compact />
                    <span className="text-xs text-ink-soft">Pareto {med.paretoClass}</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => handleOpenStockCard(med)}
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-control border border-line-input bg-surface px-3 py-1.5 text-xs font-semibold text-ink hover:bg-hover"
                    >
                      <History className="h-3.5 w-3.5 text-action" />
                      <span>Kartu stok &amp; detail</span>
                    </button>

                    {isManager && (
                      <>
                        <details className="medicine-row-actions">
                          <summary aria-label={`Aksi lain untuk ${med.name}`} className="flex min-h-10 cursor-pointer items-center rounded-control px-2 text-xs font-semibold text-action hover:bg-hover">Aksi lain</summary>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingMedicine(med);
                              setIsFormModalOpen(true);
                            }}
                            className="inline-flex min-h-10 items-center gap-1.5 rounded-control border border-line-input bg-surface px-3 py-1.5 text-xs font-semibold text-ink hover:bg-hover"
                          >
                            <Pencil className="h-3.5 w-3.5 text-action" />
                            <span>Edit obat</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setMedicineToDelete(med)}
                            className="flex min-h-10 items-center gap-1.5 rounded-control px-2 text-xs font-semibold text-danger-ink hover:bg-danger-soft"
                          >
                            <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
                            Keluarkan dari katalog
                          </button>
                        </details>
                      </>
                    )}
                  </div>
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

      {/* Tampilan Desktop (md+): Tabel Semantik */}
      <div className="hidden overflow-hidden rounded-panel border border-line bg-surface md:block">
        <div className="rhs-table-scroll" role="region" aria-label="Tabel katalog obat" tabIndex={0}>
          <table className="rhs-data-table w-full min-w-[960px] text-left">
            <thead className="sticky top-0 z-10 border-b border-line bg-sunken text-ink-soft">
              <tr className="h-10 text-xs font-semibold">
                <th scope="col" className="px-4 py-2">Obat</th>
                <th scope="col" className="px-3 py-2 text-right">Stok layak jual</th>
                <th scope="col" className="px-3 py-2">ED terdekat</th>
                <th scope="col" className="px-3 py-2 text-right">Harga dasar</th>
                <th scope="col" className="px-3 py-2">Golongan &amp; Pareto</th>
                <th scope="col" className="px-4 py-2 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line text-ink">
              {isLoading ? (
                <tr>
                  <td colSpan={6} className="py-16 text-center text-ink-muted">
                    <div className="flex flex-col items-center justify-center gap-2">
                      <RefreshCw className="h-5 w-5 animate-spin text-action" />
                      <span>Memuat katalog obat...</span>
                    </div>
                  </td>
                </tr>
              ) : medicines.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-16 text-center">
                    <div className="flex flex-col items-center justify-center">
                      <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-selected text-action">
                        <Pill className="h-6 w-6" />
                      </div>
                      <p className="text-sm font-semibold text-ink">
                        Belum ada obat yang cocok dengan filter
                      </p>
                      <p className="mt-1 text-xs text-ink-muted">
                        Sesuaikan kata kunci pencarian atau tambahkan obat baru ke katalog apotek.
                      </p>
                      {isManager && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingMedicine(null);
                            setIsFormModalOpen(true);
                          }}
                          className="mt-4 inline-flex min-h-9 items-center gap-1.5 rounded-control bg-action px-3.5 text-xs font-semibold text-nav-ink hover:bg-action-hover"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>Tambah obat</span>
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ) : (
                medicines.map((med) => {
                  const daysUntilExpiry = getJakartaDaysUntil(med.earliestExpiryDate);
                  const basePrice = getBaseSellingPrice(med);
                  const isLowStock =
                    med.totalActiveStockBaseUnit === 0 ||
                    med.totalActiveStockBaseUnit <= med.minStockBaseUnit;

                  return (
                    <tr
                      key={med.id}
                      className="transition-colors hover:bg-hover"
                    >
                      <td className="max-w-[340px] px-4 py-3">
                        <div className="flex items-center gap-3">
                          {med.imagePath && (
                            <MedicinePhoto
                              src={med.imagePath}
                              alt=""
                              className="h-10 w-10 shrink-0 rounded-control border border-line object-cover"
                            />
                          )}
                          <div className="min-w-0">
                            <div className="break-words text-sm font-semibold text-ink">
                              {med.name}
                            </div>
                            <div className="mt-0.5 text-xs text-ink-soft">
                              {med.activeIngredient} · {med.categoryName} ·{' '}
                              <span className="font-mono text-ink-muted">{med.sku}</span>
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="px-3 py-3 text-right">
                        <div
                          className={`whitespace-nowrap text-sm font-semibold tabular-nums ${
                            isLowStock ? 'text-danger-ink' : 'text-ink'
                          }`}
                        >
                          {formatNumberId(med.totalActiveStockBaseUnit)} {med.baseUnit}
                        </div>
                        <div className="mt-0.5 tabular-nums text-xs text-ink-muted">
                          {isLowStock ? 'Stok rendah · ' : ''}Min {formatNumberId(med.minStockBaseUnit)}
                        </div>
                      </td>

                      <td className="px-3 py-3">
                        {daysUntilExpiry !== undefined ? (
                          <div className="flex flex-col items-start gap-1">
                            <StatusBadge kind="batch" daysUntilExpiry={daysUntilExpiry} compact />
                            {med.earliestExpiryDate && (
                              <span className="tabular-nums text-xs text-ink-muted">
                                {formatDateId(med.earliestExpiryDate)}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-xs text-ink-muted">Belum ada batch</span>
                        )}
                      </td>

                      <td className="px-3 py-3 text-right">
                        <div className="whitespace-nowrap font-semibold tabular-nums text-ink">
                          {basePrice !== null ? formatRupiah(basePrice) : 'Belum diatur'}
                        </div>
                        <div className="mt-0.5 text-xs text-ink-muted">
                          per {med.baseUnit} ({med.uomConversions.length} kemasan)
                        </div>
                      </td>

                      <td className="px-3 py-3">
                        <div className="flex flex-col items-start gap-1">
                          <StatusBadge kind="drug" status={med.classification} compact />
                          <span className="text-xs text-ink-soft">Pareto {med.paretoClass}</span>
                        </div>
                      </td>

                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleOpenStockCard(med)}
                            className="inline-flex min-h-9 items-center gap-1 rounded-control border border-line-input bg-surface px-2.5 py-1 text-xs font-semibold text-ink hover:bg-hover"
                          >
                            <History className="h-3.5 w-3.5 text-action" />
                            <span>Kartu stok &amp; detail</span>
                          </button>

                          {isManager && (
                            <>
                              <details className="medicine-row-actions">
                                <summary aria-label={`Aksi lain untuk ${med.name}`} className="flex min-h-10 cursor-pointer items-center rounded-control px-2 text-xs font-semibold text-action hover:bg-hover">Aksi lain</summary>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingMedicine(med);
                                    setIsFormModalOpen(true);
                                  }}
                                  className="inline-flex min-h-9 items-center gap-1 rounded-control border border-line-input bg-surface px-2.5 py-1 text-xs font-semibold text-ink hover:bg-hover"
                                >
                                  <Pencil className="h-3.5 w-3.5 text-action" />
                                  <span>Edit obat</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setMedicineToDelete(med)}
                                  className="flex min-h-10 items-center gap-1.5 rounded-control px-2 text-xs font-semibold text-danger-ink hover:bg-danger-soft"
                                >
                                  <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
                                  Keluarkan dari katalog
                                </button>
                              </details>
                            </>
                          )}
                        </div>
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

      {isFormModalOpen && (
        <MedicineFormModal
          isOpen={isFormModalOpen}
          initialMedicine={editingMedicine}
          categories={categories}
          onClose={() => {
            setIsFormModalOpen(false);
            setEditingMedicine(null);
          }}
          isSubmitting={isSaving}
          onUpdateCategory={async (id, name) => {
            const category = await categoriesApi.update(id, { name });
            setCategories((previous) =>
              previous.map((item) => (item.id === id ? category : item)),
            );
            return category;
          }}
          onCreateCategory={async (name) => {
            const category = await categoriesApi.create({ name });
            setCategories((previous) => [...previous, category]);
            return category;
          }}
          onSubmit={(dto) => handleSaveMedicine(dto)}
        />
      )}

      {isStockDrawerOpen && inspectingMedicine && (
        <StockCardDrawer
          isOpen={isStockDrawerOpen}
          medicine={inspectingMedicine}
          onClose={() => {
            setIsStockDrawerOpen(false);
            setInspectingMedicine(null);
          }}
          onImageUpdated={(newImagePath) => {
            setInspectingMedicine((current) =>
              current ? { ...current, imagePath: newImagePath } : current,
            );
            setMedicines((prev) =>
              prev.map((m) =>
                m.id === inspectingMedicine.id ? { ...m, imagePath: newImagePath } : m,
              ),
            );
          }}
        />
      )}

      <ConfirmModal
        isOpen={Boolean(medicineToDelete)}
        isPending={isDeleting}
        title={
          medicineToDelete
            ? `Keluarkan ${medicineToDelete.name} dari katalog?`
            : 'Keluarkan obat dari katalog'
        }
        description={
          medicineToDelete
            ? `Obat ${medicineToDelete.name} (${medicineToDelete.sku}) akan dinonaktifkan bila memiliki riwayat terkait. Jika belum pernah dirujuk, data obat akan dihapus.`
            : 'Obat dengan riwayat terkait akan dinonaktifkan. Obat tanpa riwayat akan dihapus.'
        }
        confirmLabel="Keluarkan dari katalog"
        cancelLabel="Batal"
        variant="danger"
        onConfirm={() => {
          if (medicineToDelete) {
            executeDeleteMedicine(medicineToDelete);
          }
        }}
        onCancel={() => setMedicineToDelete(null)}
      />
    </div>
  );
};

export default MedicinesPage;
