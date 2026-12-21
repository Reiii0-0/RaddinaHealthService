import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  FileText,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  CreateInvoiceItemInputDto,
  MedicineSummaryDto,
  SupplierDto,
} from '@shared/api-contracts';
import {
  ApiError,
  invoicesApi,
  medicinesApi,
  suppliersApi,
  type PbfInvoiceSummaryDto,
} from '@/lib/api-client';
import { formatDateId, formatNumberId, formatRupiah } from '@/lib/formatters';
import { useAuthStore } from '@/stores/auth.store';
import { AccessibleDialog } from '@/components/shared/AccessibleDialog';
import { Pagination } from '@/components/shared/Pagination';
import { SupplierManager } from '@/components/shared/SupplierManager';
import { FileDropzone } from '@/components/shared/FileDropzone';
import { MarketplaceReceiptPanel } from '@/components/inventory/MarketplaceReceiptPanel';

interface ValidationErrorItem {
  fieldId: string;
  message: string;
}

interface SavedInvoiceState {
  id: string;
  invoiceNumber: string;
  itemCount: number;
  scanUploaded: boolean;
}

function getJakartaDateIso(offsetDays = 0): string {
  const date = new Date(Date.now() + offsetDays * 86400000);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function createEmptyItem(): CreateInvoiceItemInputDto {
  return {
    medicineId: '',
    batchNumber: '',
    expiryDate: '',
    uomUnitName: '',
    qtyInUom: 1,
    purchasePricePerUom: 0,
  };
}

export const PbfInvoicesPage: React.FC = () => {
  const requestId = useRef(0);
  const medicineRequestId = useRef(0);
  const scanFetchId = useRef(0);
  const activeBlobUrlRef = useRef<string | null>(null);
  const errorSummaryRef = useRef<HTMLDivElement>(null);

  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(25);
  const [paymentFilter, setPaymentFilter] = useState<'ALL' | 'UNPAID' | 'PAID'>(() => {
    const requested = new URLSearchParams(window.location.search).get('paymentStatus');
    return requested === 'UNPAID' || requested === 'PAID' ? requested : 'ALL';
  });
  const [meta, setMeta] = useState({ page: 1, limit: 25, totalItems: 0, totalPages: 1 });
  const [loadError, setLoadError] = useState('');
  const [medicineSearch, setMedicineSearch] = useState('');
  const [supplierManagerOpen, setSupplierManagerOpen] = useState(false);
  const [invoices, setInvoices] = useState<PbfInvoiceSummaryDto[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierDto[]>([]);
  const [medicines, setMedicines] = useState<MedicineSummaryDto[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  // Lembar Penerimaan Faktur (Worksheet 3 tahap)
  const [isWorksheetOpen, setIsWorksheetOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(() => getJakartaDateIso(0));
  const [dueDate, setDueDate] = useState(() => getJakartaDateIso(30));
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState<CreateInvoiceItemInputDto[]>([createEmptyItem()]);
  const [validationErrors, setValidationErrors] = useState<ValidationErrorItem[]>([]);
  const [serverSubmitError, setServerSubmitError] = useState('');
  const [savedInvoice, setSavedInvoice] = useState<SavedInvoiceState | null>(null);
  const [isUploadingAfterSave, setIsUploadingAfterSave] = useState(false);
  const [marketplaceReceiptId, setMarketplaceReceiptId] = useState(
    () => new URLSearchParams(window.location.search).get('purchaseOrderId'),
  );

  useEffect(() => {
    const syncMarketplaceReceiptId = () => {
      setMarketplaceReceiptId(new URLSearchParams(window.location.search).get('purchaseOrderId'));
    };
    window.addEventListener('popstate', syncMarketplaceReceiptId);
    return () => window.removeEventListener('popstate', syncMarketplaceReceiptId);
  }, []);

  // Modal Unggah Pindai untuk faktur yang sudah ada di daftar
  const [uploadInvoice, setUploadInvoice] = useState<PbfInvoiceSummaryDto | null>(null);
  const [isUploading, setIsUploading] = useState(false);

  // Modal Lihat Pindai (PR 2)
  const [scanViewerInvoice, setScanViewerInvoice] = useState<PbfInvoiceSummaryDto | null>(null);
  const [scanLoading, setScanLoading] = useState(false);
  const [scanBlobUrl, setScanBlobUrl] = useState<string | null>(null);
  const [scanContentType, setScanContentType] = useState('');
  const [scanError, setScanError] = useState<{ statusCode: number; message: string } | null>(null);

  const { user } = useAuthStore();
  const isManager = user?.role === 'OWNER' || user?.role === 'PHARMACIST';

  const revokeActiveBlob = () => {
    if (activeBlobUrlRef.current) {
      URL.revokeObjectURL(activeBlobUrlRef.current);
      activeBlobUrlRef.current = null;
    }
    setScanBlobUrl(null);
    setScanContentType('');
  };

  useEffect(() => {
    return () => {
      scanFetchId.current++;
      if (activeBlobUrlRef.current) {
        URL.revokeObjectURL(activeBlobUrlRef.current);
        activeBlobUrlRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    loadInitialData();
  }, [page, limit, paymentFilter]);

  const loadInitialData = async () => {
    const current = ++requestId.current;
    setLoadError('');
    setIsLoading(true);
    try {
      const [invData, supData, medData] = await Promise.all([
        invoicesApi.list({ page, limit, paymentStatus: paymentFilter === 'ALL' ? '' : paymentFilter }),
        suppliersApi.list({ limit: 100 }),
        medicinesApi.list({ limit: 100 }),
      ]);
      if (current !== requestId.current) return;
      setInvoices(invData.items);
      setMeta(invData.meta);
      setSuppliers(supData);
      setMedicines(medData.items);
      if (supData.length > 0 && !supplierId) {
        setSupplierId(supData[0].id);
      }
    } catch (error) {
      if (current === requestId.current) {
        setLoadError(
          error instanceof Error
            ? error.message
            : 'Faktur gagal dimuat. Periksa koneksi lalu coba lagi.',
        );
      }
    } finally {
      if (current === requestId.current) setIsLoading(false);
    }
  };

  useEffect(() => {
    if (!isWorksheetOpen || savedInvoice) return;
    const current = ++medicineRequestId.current;
    const timer = window.setTimeout(async () => {
      try {
        const result = await medicinesApi.list({ search: medicineSearch, limit: 25 });
        if (current !== medicineRequestId.current) return;
        setMedicines((previous) => [
          ...previous.filter(
            (medicine) =>
              items.some((item) => item.medicineId === medicine.id) &&
              !result.items.some((found) => found.id === medicine.id),
          ),
          ...result.items,
        ]);
      } catch (error) {
        if (current === medicineRequestId.current) {
          toast.error(
            error instanceof Error
              ? error.message
              : 'Pencarian obat gagal. Periksa koneksi lalu coba lagi.',
          );
        }
      }
    }, 200);
    return () => {
      window.clearTimeout(timer);
      medicineRequestId.current++;
    };
  }, [medicineSearch, isWorksheetOpen, savedInvoice]);

  useEffect(() => {
    if (validationErrors.length > 0 || serverSubmitError) {
      errorSummaryRef.current?.focus();
    }
  }, [validationErrors, serverSubmitError]);

  const resetWorksheetForm = () => {
    setInvoiceNumber('');
    setInvoiceDate(getJakartaDateIso(0));
    setDueDate(getJakartaDateIso(30));
    setNotes('');
    setItems([createEmptyItem()]);
    setValidationErrors([]);
    setServerSubmitError('');
    setSavedInvoice(null);
    setMedicineSearch('');
  };

  const handleOpenWorksheet = () => {
    if (!savedInvoice) {
      setInvoiceDate((prev) => prev || getJakartaDateIso(0));
      setDueDate((prev) => prev || getJakartaDateIso(30));
    }
    setValidationErrors([]);
    setServerSubmitError('');
    setIsWorksheetOpen(true);
  };

  const handleCloseWorksheet = () => {
    if (isSubmitting || isUploadingAfterSave) return;
    if (savedInvoice) {
      resetWorksheetForm();
    }
    setIsWorksheetOpen(false);
  };

  const handleAddItemRow = () => {
    const defaultMed = medicines[0];
    setItems((prev) => [
      ...prev,
      {
        medicineId: defaultMed?.id || '',
        batchNumber: '',
        expiryDate: '',
        uomUnitName: defaultMed?.uomConversions[0]?.unitName || defaultMed?.baseUnit || '',
        qtyInUom: 1,
        purchasePricePerUom: 0,
      },
    ]);
  };

  const handleRemoveItemRow = (idx: number) => {
    if (items.length <= 1) return;
    const remainingItems = items.filter((_, i) => i !== idx);
    setItems(remainingItems);
    if (validationErrors.length) setValidationErrors(collectValidationErrors(remainingItems));
  };

  const handleItemChange = <K extends keyof CreateInvoiceItemInputDto>(
    idx: number,
    field: K,
    val: CreateInvoiceItemInputDto[K],
  ) => {
    setItems((prev) =>
      prev.map((item, i) => {
        if (i !== idx) return item;
        const updated = { ...item, [field]: val };
        if (field === 'medicineId') {
          const med = medicines.find((m) => m.id === val);
          if (med && med.uomConversions.length > 0) {
            updated.uomUnitName = med.uomConversions[0].unitName;
          } else if (med) {
            updated.uomUnitName = med.baseUnit;
          }
        }
        return updated;
      }),
    );
  };

  const focusFieldById = (fieldId: string) => {
    const el = document.getElementById(fieldId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.focus();
    }
  };

  const collectValidationErrors = (invoiceItems = items): ValidationErrorItem[] => {
    const errors: ValidationErrorItem[] = [];
    if (!supplierId) {
      errors.push({ fieldId: 'inv-sup', message: 'Pilih pemasok PBF terlebih dahulu.' });
    }
    if (!invoiceNumber.trim()) {
      errors.push({ fieldId: 'inv-num', message: 'Nomor faktur resmi wajib diisi.' });
    }
    if (!invoiceDate) {
      errors.push({ fieldId: 'inv-date', message: 'Tanggal terima faktur wajib diisi.' });
    }
    if (!dueDate) {
      errors.push({ fieldId: 'inv-due', message: 'Tanggal jatuh tempo faktur wajib diisi.' });
    } else if (invoiceDate && dueDate < invoiceDate) {
      errors.push({
        fieldId: 'inv-due',
        message: 'Tanggal jatuh tempo tidak boleh lebih awal dari tanggal terima.',
      });
    }

    invoiceItems.forEach((it, idx) => {
      const rowNum = idx + 1;
      if (!it.medicineId) {
        errors.push({
          fieldId: `inv-item-med-${idx}`,
          message: `Baris ${rowNum}: Pilih obat dari katalog.`,
        });
      }
      if (!it.uomUnitName.trim()) {
        errors.push({
          fieldId: `inv-item-uom-${idx}`,
          message: `Baris ${rowNum}: Pilih satuan kemasan obat.`,
        });
      }
      if (!Number.isFinite(it.qtyInUom) || it.qtyInUom <= 0) {
        errors.push({
          fieldId: `inv-item-qty-${idx}`,
          message: `Baris ${rowNum}: Jumlah kemasan harus lebih dari 0.`,
        });
      }
      if (!Number.isFinite(it.purchasePricePerUom) || it.purchasePricePerUom < 0) {
        errors.push({
          fieldId: `inv-item-price-${idx}`,
          message: `Baris ${rowNum}: Harga beli per kemasan tidak boleh negatif.`,
        });
      }
      if (!it.batchNumber.trim()) {
        errors.push({
          fieldId: `inv-item-batch-${idx}`,
          message: `Baris ${rowNum}: Nomor batch wajib diisi.`,
        });
      }
      if (!it.expiryDate) {
        errors.push({
          fieldId: `inv-item-ed-${idx}`,
          message: `Baris ${rowNum}: Tanggal kedaluwarsa (ED) wajib diisi.`,
        });
      }
    });

    return errors;
  };

  const handleSubmitInvoice = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isSubmitting || savedInvoice) return;
    setServerSubmitError('');

    const errors = collectValidationErrors();
    setValidationErrors(errors);
    if (errors.length > 0) {
      errorSummaryRef.current?.focus();
      return;
    }

    setIsSubmitting(true);
    try {
      const created = await invoicesApi.create({
        invoiceNumber: invoiceNumber.trim(),
        supplierId,
        invoiceDate,
        dueDate,
        notes: notes.trim() || undefined,
        items: items.map((it) => ({
          ...it,
          batchNumber: it.batchNumber.trim(),
        })),
      });

      setSavedInvoice({
        id: created.id,
        invoiceNumber: created.invoiceNumber || invoiceNumber.trim(),
        itemCount: items.length,
        scanUploaded: Boolean(created.scanFilePath),
      });
      toast.success(`Faktur ${created.invoiceNumber || invoiceNumber.trim()} tersimpan. Stok ${items.length} obat bertambah.`);
      loadInitialData();
    } catch (err: unknown) {
      setServerSubmitError(
        err instanceof Error
          ? err.message
          : 'Faktur gagal disimpan. Periksa koneksi atau keunikan nomor faktur, lalu coba lagi.',
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleUploadScanAfterSave = async (file: File) => {
    if (!savedInvoice) return;
    setIsUploadingAfterSave(true);
    try {
      await invoicesApi.uploadScan(savedInvoice.id, file);
      setSavedInvoice((prev) => (prev ? { ...prev, scanUploaded: true } : prev));
      toast.success(`Pindai faktur ${savedInvoice.invoiceNumber} berhasil diunggah.`);
      loadInitialData();
    } catch (failure) {
      const detail = failure instanceof Error ? ` ${failure.message}` : '';
      throw new Error(`Faktur tersimpan. Unggah ulang berkas pindai pada faktur ini.${detail}`);
    } finally {
      setIsUploadingAfterSave(false);
    }
  };

  const handleUploadScanFile = async (file: File) => {
    if (!uploadInvoice) return;
    setIsUploading(true);
    try {
      await invoicesApi.uploadScan(uploadInvoice.id, file);
      toast.success(`Pindai faktur ${uploadInvoice.invoiceNumber} berhasil diunggah.`);
      setUploadInvoice(null);
      loadInitialData();
    } finally {
      setIsUploading(false);
    }
  };

  const loadScanPreview = async (inv: PbfInvoiceSummaryDto) => {
    const currentFetch = ++scanFetchId.current;
    revokeActiveBlob();
    setScanError(null);
    setScanLoading(true);
    try {
      const { blobUrl, contentType } = await invoicesApi.fetchScanBlob(inv.id);
      if (currentFetch !== scanFetchId.current) {
        URL.revokeObjectURL(blobUrl);
        return;
      }
      activeBlobUrlRef.current = blobUrl;
      setScanBlobUrl(blobUrl);
      setScanContentType(contentType);
    } catch (err: unknown) {
      if (currentFetch !== scanFetchId.current) return;
      if (err instanceof ApiError) {
        if (err.statusCode === 403) {
          setScanError({
            statusCode: 403,
            message:
              'Akses pindai faktur dibatasi (HTTP 403). Hanya Apoteker dan Pemilik apotek yang berizin membuka berkas ini.',
          });
        } else if (err.statusCode === 404) {
          setScanError({
            statusCode: 404,
            message:
              'Berkas pindai faktur tidak ditemukan di server (HTTP 404). Unggah ulang berkas pindai untuk faktur ini.',
          });
        } else {
          setScanError({ statusCode: err.statusCode, message: err.message });
        }
      } else {
        setScanError({
          statusCode: 0,
          message:
            err instanceof Error
              ? err.message
              : 'Berkas pindai gagal dimuat. Periksa koneksi lalu coba lagi.',
        });
      }
    } finally {
      if (currentFetch === scanFetchId.current) {
        setScanLoading(false);
      }
    }
  };

  const handleOpenScanViewer = (inv: PbfInvoiceSummaryDto) => {
    setScanViewerInvoice(inv);
    void loadScanPreview(inv);
  };

  const handleCloseScanViewer = () => {
    scanFetchId.current++;
    revokeActiveBlob();
    setScanError(null);
    setScanLoading(false);
    setScanViewerInvoice(null);
  };

  const fieldErrors = new Map(validationErrors.map(({ fieldId, message }) => [fieldId, message]));
  const fieldErrorId = (fieldId: string) => fieldErrors.has(fieldId) ? `${fieldId}-error` : undefined;
  const renderItemError = (fieldId: string) => {
    const message = fieldErrors.get(fieldId);
    return message && (
      <p id={fieldErrorId(fieldId)} className="mt-1 text-xs text-danger-ink">
        {message.replace(/^Baris \d+: /, '')}
      </p>
    );
  };

  const totalCalculatedAmount = items.reduce(
    (sum, it) => sum + (it.qtyInUom || 0) * (it.purchasePricePerUom || 0),
    0,
  );

  return (
    <div className="space-y-6">
      <div className="rhs-page-heading">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Faktur masuk</h1>
          <p className="mt-1 text-sm text-ink-soft">
            Penerimaan faktur pedagang besar farmasi (PBF), pencatatan lot FEFO, dan arsip pindai faktur
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isManager && (
            <button
              type="button"
              onClick={() => setSupplierManagerOpen(true)}
              className="inline-flex min-h-10 items-center rounded-control border border-line-input bg-surface px-3.5 text-sm font-semibold text-ink hover:bg-hover"
            >
              Kelola pemasok PBF
            </button>
          )}
          {isManager && (
            <button
              type="button"
              onClick={handleOpenWorksheet}
              className="inline-flex min-h-10 items-center gap-2 rounded-control bg-action px-4 text-sm font-semibold text-nav-ink transition-colors hover:bg-action-hover active:bg-action-press"
            >
              <Plus className="h-4 w-4" />
              <span>Terima faktur</span>
            </button>
          )}
        </div>
      </div>

      {marketplaceReceiptId && (
        <MarketplaceReceiptPanel
          key={marketplaceReceiptId}
          purchaseOrderId={marketplaceReceiptId}
          onClose={() => {
            const nextUrl = new URL(window.location.href);
            nextUrl.searchParams.delete('purchaseOrderId');
            window.history.replaceState({}, '', `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`);
            setMarketplaceReceiptId(null);
          }}
          onSaved={() => void loadInitialData()}
        />
      )}

      <div className="flex flex-wrap items-center gap-3">
        <label className="flex min-h-9 items-center gap-2 text-sm text-ink-soft">
          Status pembayaran
          <select value={paymentFilter} onChange={(event) => { setPaymentFilter(event.target.value as 'ALL' | 'UNPAID' | 'PAID'); setPage(1); }} className="h-9 rounded-control border border-line-input bg-surface px-3 text-sm text-ink focus:border-action focus:outline-none" aria-label="Filter status pembayaran faktur">
            <option value="ALL">Semua status</option>
            <option value="UNPAID">Belum lunas</option>
            <option value="PAID">Lunas</option>
          </select>
        </label>
        {paymentFilter !== 'ALL' && <button type="button" onClick={() => { setPaymentFilter('ALL'); setPage(1); }} className="min-h-9 rounded-control px-3 text-sm font-semibold text-action hover:bg-hover">Hapus filter</button>}
      </div>

      {loadError && (
        <div
          role="alert"
          className="rounded-control border border-danger bg-danger-soft p-4 text-sm text-danger-ink"
        >
          {loadError}{' '}
          <button type="button" onClick={loadInitialData} className="ml-2 font-semibold underline">
            Coba muat ulang
          </button>
        </div>
      )}

      {/* Tampilan ponsel */}
      <div className="overflow-hidden rounded-panel border border-line bg-surface md:hidden">
        {isLoading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-sm text-ink-muted">
            <RefreshCw className="h-4 w-4 animate-spin text-action" />
            <span>Memuat riwayat faktur...</span>
          </div>
        ) : invoices.length === 0 ? (
          <div className="px-4 py-12 text-center text-sm text-ink-muted">
            Belum ada riwayat faktur masuk. Pilih Terima faktur untuk mencatat penerimaan obat.
          </div>
        ) : (
          <div className="divide-y divide-line">
            {invoices.map((inv) => (
              <article key={inv.id} className="space-y-2.5 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="[overflow-wrap:anywhere] font-mono text-sm font-semibold text-ink">
                      {inv.invoiceNumber}
                    </h2>
                    <p className="mt-0.5 text-xs text-ink-soft">
                      {inv.supplierName || 'Pemasok terdaftar'}
                    </p>
                  </div>
                </div>

                <dl className="grid grid-cols-2 gap-2 text-xs">
                  <div className="col-span-2">
                    <dt className="text-ink-muted">Total tagihan</dt>
                    <dd className="mt-0.5 text-sm font-semibold tabular-nums text-ink">
                      {formatRupiah(inv.totalAmount)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-ink-muted">Jatuh tempo</dt>
                    <dd className="mt-0.5 whitespace-nowrap tabular-nums text-ink-soft">
                      {formatDateId(inv.dueDate)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-ink-muted">Tanggal faktur</dt>
                    <dd className="mt-0.5 whitespace-nowrap tabular-nums text-ink-soft">
                      {formatDateId(inv.invoiceDate)}
                    </dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-ink-muted">Pembayaran</dt>
                    <dd className={inv.paymentStatus === 'PAID' ? 'mt-0.5 font-semibold text-action' : 'mt-0.5 font-semibold text-warn-ink'}>
                      {inv.paymentStatus === 'PAID' ? 'Lunas' : 'Belum lunas'}
                    </dd>
                  </div>
                </dl>

                <div className="flex flex-wrap items-center gap-2 border-t border-line pt-2">
                  {inv.scanFilePath ? (
                    <span className="rounded-full border border-line-input bg-selected px-2.5 py-0.5 text-xs font-semibold text-ink">
                      Ada pindai
                    </span>
                  ) : (
                    <span className="rounded-full border border-line-input bg-cream px-2.5 py-0.5 text-xs font-semibold text-warn-ink">
                      Belum ada pindai
                    </span>
                  )}
                  {inv.scanFilePath && (
                    <button
                      type="button"
                      onClick={() => handleOpenScanViewer(inv)}
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-control border border-line-input bg-selected px-3 py-1.5 text-xs font-semibold text-ink hover:bg-hover"
                    >
                      <Eye className="h-3.5 w-3.5 text-action" />
                      <span>Lihat pindai</span>
                    </button>
                  )}
                  {isManager && (
                    <button
                      type="button"
                      onClick={() => setUploadInvoice(inv)}
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-control border border-line-input bg-surface px-3 py-1.5 text-xs font-semibold text-ink hover:bg-hover"
                    >
                      <Upload className="h-3.5 w-3.5 text-action" />
                      <span>{inv.scanFilePath ? 'Ganti pindai' : 'Unggah pindai'}</span>
                    </button>
                  )}
                </div>
              </article>
            ))}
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

      {/* Tampilan desktop */}
      <div className="hidden overflow-hidden rounded-panel border border-line bg-surface md:block">
        <div className="rhs-table-scroll" role="region" aria-label="Daftar faktur masuk" tabIndex={0}>
          <table className="rhs-data-table w-full min-w-[900px] table-fixed text-left">
            <colgroup>
              <col className="w-[26%]" />
              <col className="w-[12%]" />
              <col className="w-[12%]" />
              <col className="w-[17%]" />
              <col className="w-[13%]" />
              <col className="w-[20%]" />
            </colgroup>
            <thead className="sticky top-0 z-10 border-b border-line bg-sunken text-ink-soft">
              <tr className="h-10 text-xs font-semibold">
                <th scope="col" className="px-4 py-2">Faktur dan pemasok</th>
                <th scope="col" className="px-3 py-2">Tanggal faktur</th>
                <th scope="col" className="px-3 py-2">Jatuh tempo</th>
                <th scope="col" className="px-3 py-2 text-right">Total tagihan</th>
                <th scope="col" className="px-3 py-2">Pembayaran</th>
                <th scope="col" className="px-3 py-2">Lampiran pindai</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line text-ink">
              {isLoading ? (
                <tr>
                  <td colSpan={6} className="py-16 text-center text-ink-muted">
                    <div className="flex items-center justify-center gap-2">
                      <RefreshCw className="h-4 w-4 animate-spin text-action" />
                      <span>Memuat riwayat faktur...</span>
                    </div>
                  </td>
                </tr>
              ) : invoices.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-16 text-center text-ink-muted">
                    Belum ada riwayat faktur masuk. Pilih Terima faktur untuk mencatat penerimaan obat.
                  </td>
                </tr>
              ) : (
                invoices.map((inv) => (
                  <tr key={inv.id} className="transition-colors hover:bg-hover">
                    <td className="px-4 py-2 align-top">
                      <p className="[overflow-wrap:anywhere] font-mono text-xs font-semibold text-ink">
                        {inv.invoiceNumber}
                      </p>
                      <p className="mt-0.5 text-xs font-medium leading-4 text-ink-soft [overflow-wrap:anywhere]">
                        {inv.supplierName || 'Pemasok terdaftar'}
                      </p>
                    </td>

                    <td className="whitespace-nowrap px-3 py-2 align-top tabular-nums text-ink-muted">
                      {formatDateId(inv.invoiceDate)}
                    </td>

                    <td className="whitespace-nowrap px-3 py-2 align-top tabular-nums text-ink-muted">
                      {formatDateId(inv.dueDate)}
                    </td>

                    <td className="whitespace-nowrap px-3 py-2 text-right align-top font-semibold tabular-nums text-ink">
                      {formatRupiah(inv.totalAmount)}
                    </td>

                    <td className="whitespace-nowrap px-3 py-2 align-top font-medium text-ink">{inv.paymentStatus === 'PAID' ? 'Lunas' : 'Belum lunas'}</td>
                    <td className="px-3 py-2 align-top">
                      {inv.scanFilePath ? (
                        <>
                          <span className="inline-flex items-center rounded-full border border-line-input bg-selected px-2 py-0.5 text-[11px] font-semibold text-ink">
                            Ada pindai
                          </span>
                          <div className="mt-1 flex flex-wrap items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleOpenScanViewer(inv)}
                              className="inline-flex min-h-8 items-center gap-1 whitespace-nowrap rounded-control border border-line-input bg-selected px-2 py-1 text-[11px] font-semibold text-ink hover:bg-hover"
                            >
                              <Eye className="h-3.5 w-3.5 text-action" />
                              <span>Lihat pindai</span>
                            </button>
                            {isManager && (
                              <button
                                type="button"
                                onClick={() => setUploadInvoice(inv)}
                                className="inline-flex min-h-8 items-center gap-1 whitespace-nowrap rounded-control border border-line-input bg-surface px-2 py-1 text-[11px] font-semibold text-ink hover:bg-hover"
                              >
                                <Upload className="h-3.5 w-3.5 text-action" />
                                <span>Ganti pindai</span>
                              </button>
                            )}
                          </div>
                        </>
                      ) : (
                        <>
                          <span className="inline-flex items-center rounded-full border border-line-input bg-cream px-2 py-0.5 text-[11px] font-semibold text-warn-ink">
                            Belum ada pindai
                          </span>
                          {isManager && (
                          <button
                            type="button"
                            onClick={() => setUploadInvoice(inv)}
                            className="mt-1 inline-flex min-h-8 items-center gap-1 whitespace-nowrap rounded-control border border-line-input bg-surface px-2 py-1 text-[11px] font-semibold text-ink hover:bg-hover"
                          >
                            <Upload className="h-3.5 w-3.5 text-action" />
                            <span>Unggah pindai</span>
                          </button>
                          )}
                        </>
                      )}
                    </td>
                  </tr>
                ))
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

      {/* Lembar Kerja Penerimaan Faktur: Alur 3 Tahap + GOV.UK Error Summary + Unggah Pindai Terpisah */}
      {isWorksheetOpen && (
        <AccessibleDialog
          open={isWorksheetOpen}
          onClose={handleCloseWorksheet}
          labelledBy="worksheet-title"
          className="w-full max-w-5xl"
          closeDisabled={isSubmitting || isUploadingAfterSave}
        >
          <div className="flex max-h-[92vh] w-full flex-col overflow-hidden bg-surface text-ink">
            <div className="flex items-start justify-between gap-3 border-b border-line bg-sunken px-4 py-4 sm:px-6">
              <div>
                <h2 id="worksheet-title" className="text-lg font-semibold text-ink">
                  Lembar penerimaan faktur PBF
                </h2>
                <p className="mt-0.5 text-xs text-ink-soft">
                  Catat detail faktur, baris item obat beserta lot FEFO, lalu simpan dan unggah pindai secara terpisah
                </p>
              </div>
              <button
                type="button"
                disabled={isSubmitting || isUploadingAfterSave}
                onClick={handleCloseWorksheet}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-control text-ink-soft hover:bg-hover hover:text-ink"
                aria-label="Tutup lembar kerja"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {savedInvoice ? (
              /* Tahap Pasca-Simpan: Unggah Pindai Terpisah Tanpa Membuat Faktur Kedua */
              <div className="flex-1 space-y-5 overflow-y-auto p-6">
                <div
                  role="status"
                  className="flex items-start gap-3 rounded-control border border-line-input bg-selected p-4 text-sm text-ink"
                >
                  <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-action" />
                  <div className="space-y-1">
                    <p className="font-semibold">
                      Faktur {savedInvoice.invoiceNumber} berhasil disimpan
                    </p>
                    <p className="text-xs text-ink-soft">
                      Stok untuk {formatNumberId(savedInvoice.itemCount)} baris obat sudah tercatat. Anda dapat mengunggah berkas pindai faktur sekarang atau mengulang unggah jika gagal tanpa membuat faktur ganda.
                    </p>
                  </div>
                </div>

                <div className="space-y-3 rounded-panel border border-line bg-canvas p-5">
                  <h3 className="text-sm font-semibold text-ink">
                    Unggah pindai faktur fisik (opsional)
                  </h3>
                  <FileDropzone
                    label={`Berkas pindai untuk faktur ${savedInvoice.invoiceNumber}`}
                    helperText="Pilih berkas PDF atau gambar (JPEG, PNG, WEBP) maksimal 5 MB."
                    acceptMimeTypes={['application/pdf', 'image/jpeg', 'image/png', 'image/webp']}
                    maxSizeBytes={5 * 1024 * 1024}
                    onUploadFile={handleUploadScanAfterSave}
                    isUploading={isUploadingAfterSave}
                    submitButtonLabel={
                      savedInvoice.scanUploaded ? 'Unggah ulang pindai' : 'Unggah pindai faktur'
                    }
                  />
                </div>

                <div className="flex flex-wrap items-center justify-end gap-3 border-t border-line pt-4">
                  <button
                    type="button"
                    disabled={isUploadingAfterSave}
                    onClick={resetWorksheetForm}
                    className="inline-flex min-h-10 items-center rounded-control border border-line-input bg-surface px-4 text-sm font-semibold text-ink hover:bg-hover"
                  >
                    Catat faktur baru
                  </button>
                  <button
                    type="button"
                    disabled={isUploadingAfterSave}
                    onClick={handleCloseWorksheet}
                    className="inline-flex min-h-10 items-center rounded-control bg-action px-5 text-sm font-semibold text-nav-ink hover:bg-action-hover"
                  >
                    Selesai &amp; tutup
                  </button>
                </div>
              </div>
            ) : (
              <form
                noValidate
                onSubmit={handleSubmitInvoice}
                className="flex-1 space-y-6 overflow-y-auto p-6"
              >
                {/* Ringkasan Kesalahan Terfokus (Pola GOV.UK) */}
                {(validationErrors.length > 0 || serverSubmitError) && (
                  <div
                    ref={errorSummaryRef}
                    role="alert"
                    tabIndex={-1}
                    className="rounded-control border border-danger bg-danger-soft p-4 text-sm text-danger-ink focus:outline-none focus:ring-2 focus:ring-focus"
                  >
                    <p className="font-semibold">
                      Faktur belum dapat disimpan. Perbaiki isian berikut; seluruh baris valid tetap dipertahankan.
                    </p>
                    {serverSubmitError && <p className="mt-1.5 text-xs">{serverSubmitError}</p>}
                    {validationErrors.length > 0 && (
                      <ul className="mt-2 list-disc space-y-1 pl-5 text-xs">
                        {validationErrors.map((err, idx) => (
                          <li key={`${err.fieldId}-${idx}`}>
                            <button
                              type="button"
                              onClick={() => focusFieldById(err.fieldId)}
                              className="text-left font-semibold underline underline-offset-2 hover:opacity-80"
                            >
                              {err.message}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                {/* Tahap 1: Pemasok & Detail Faktur */}
                <section className="space-y-4">
                  <h3 className="text-sm font-semibold text-ink">
                    1. Pemasok &amp; detail faktur
                  </h3>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="sm:col-span-2">
                      <label htmlFor="inv-sup" className="block text-xs font-medium text-ink">
                        Pemasok (PBF)
                      </label>
                      <select
                        id="inv-sup"
                        required
                        aria-invalid={fieldErrors.has('inv-sup')}
                        value={supplierId}
                        onChange={(e) => setSupplierId(e.target.value)}
                        className={`mt-1 h-10 w-full rounded-control border bg-surface px-3 text-xs text-ink focus:border-action focus:outline-none ${
                          fieldErrors.has('inv-sup') ? 'border-danger' : 'border-line-input'
                        }`}
                      >
                        <option value="">Pilih pemasok PBF...</option>
                        {suppliers.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="sm:col-span-2">
                      <label htmlFor="inv-num" className="block text-xs font-medium text-ink">
                        Nomor faktur resmi
                      </label>
                      <input
                        id="inv-num"
                        type="text"
                        required
                        aria-invalid={fieldErrors.has('inv-num')}
                        value={invoiceNumber}
                        onChange={(e) => setInvoiceNumber(e.target.value)}
                        placeholder="Contoh: INV-KF-2026-001"
                        className={`mt-1 h-10 w-full rounded-control border bg-surface px-3 font-mono text-xs text-ink focus:border-action focus:outline-none ${
                          fieldErrors.has('inv-num') ? 'border-danger' : 'border-line-input'
                        }`}
                      />
                    </div>

                    <div>
                      <label htmlFor="inv-date" className="block text-xs font-medium text-ink">
                        Tanggal terima (WIB)
                      </label>
                      <input
                        id="inv-date"
                        type="date"
                        required
                        aria-invalid={fieldErrors.has('inv-date')}
                        value={invoiceDate}
                        onChange={(e) => setInvoiceDate(e.target.value)}
                        className={`mt-1 h-10 w-full rounded-control border bg-surface px-2.5 tabular-nums text-xs text-ink focus:border-action focus:outline-none ${
                          fieldErrors.has('inv-date') ? 'border-danger' : 'border-line-input'
                        }`}
                      />
                    </div>

                    <div>
                      <label htmlFor="inv-due" className="block text-xs font-medium text-ink">
                        Jatuh tempo (WIB)
                      </label>
                      <input
                        id="inv-due"
                        type="date"
                        required
                        aria-invalid={fieldErrors.has('inv-due')}
                        value={dueDate}
                        onChange={(e) => setDueDate(e.target.value)}
                        className={`mt-1 h-10 w-full rounded-control border bg-surface px-2.5 tabular-nums text-xs text-ink focus:border-action focus:outline-none ${
                          fieldErrors.has('inv-due') ? 'border-danger' : 'border-line-input'
                        }`}
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label htmlFor="inv-notes" className="block text-xs font-medium text-ink">
                        Catatan faktur (opsional)
                      </label>
                      <input
                        id="inv-notes"
                        type="text"
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        placeholder="Keterangan pengiriman atau nomor DO"
                        className="mt-1 h-10 w-full rounded-control border border-line-input bg-surface px-3 text-xs text-ink focus:border-action focus:outline-none"
                      />
                    </div>
                  </div>
                </section>

                <hr className="border-t border-line" />

                {/* Tahap 2: Baris Item Obat */}
                <section className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-ink">
                      2. Baris item obat ({items.length})
                    </h3>
                    <button
                      type="button"
                      onClick={handleAddItemRow}
                      className="inline-flex min-h-9 items-center gap-1.5 rounded-control border border-line-input bg-selected px-3 text-xs font-semibold text-ink hover:bg-hover"
                    >
                      <Plus className="h-3.5 w-3.5 text-action" />
                      <span>Tambah baris obat</span>
                    </button>
                  </div>

                  <div>
                    <label htmlFor="inv-med-search" className="block text-xs font-medium text-ink-soft">
                      Cari obat di katalog untuk mempersempit pilihan
                    </label>
                    <input
                      id="inv-med-search"
                      value={medicineSearch}
                      onChange={(event) => setMedicineSearch(event.target.value)}
                      placeholder="Ketik nama obat, SKU, atau zat aktif..."
                      className="mt-1 h-10 w-full rounded-control border border-line-input bg-surface px-3 text-xs text-ink focus:border-action focus:outline-none"
                    />
                  </div>

                  <div className="space-y-3">
                    {items.map((item, idx) => {
                      const selectedMed = medicines.find((m) => m.id === item.medicineId);
                      const selectedUom = selectedMed?.uomConversions.find(
                        (u) => u.unitName === item.uomUnitName,
                      );
                      const multiplier = selectedUom?.multiplierToBase || 1;
                      const totalBaseUnits = (item.qtyInUom || 0) * multiplier;
                      const hppPerBase =
                        totalBaseUnits > 0 ? (item.purchasePricePerUom || 0) / multiplier : 0;

                      return (
                        <div
                          key={idx}
                          className="space-y-3 rounded-panel border border-line bg-canvas p-4 text-xs"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-semibold text-ink">Baris obat #{idx + 1}</span>
                            <button
                              type="button"
                              onClick={() => handleRemoveItemRow(idx)}
                              disabled={items.length <= 1}
                              className="inline-flex h-8 items-center gap-1 rounded-control px-2 text-xs font-medium text-ink-muted hover:bg-danger-soft hover:text-danger-ink disabled:opacity-30"
                              aria-label={`Hapus baris obat ${idx + 1}`}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              <span>Hapus</span>
                            </button>
                          </div>

                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                            <div className="sm:col-span-5">
                              <label
                                htmlFor={`inv-item-med-${idx}`}
                                className="mb-1 block text-xs font-medium text-ink-soft"
                              >
                                Obat
                              </label>
                              <select
                                id={`inv-item-med-${idx}`}
                                required
                                aria-invalid={fieldErrors.has(`inv-item-med-${idx}`)}
                                aria-describedby={fieldErrorId(`inv-item-med-${idx}`)}
                                value={item.medicineId}
                                onChange={(e) =>
                                  handleItemChange(idx, 'medicineId', e.target.value)
                                }
                                className={`h-9 w-full rounded-control border bg-surface px-2.5 text-xs text-ink focus:border-action focus:outline-none ${
                                  fieldErrors.has(`inv-item-med-${idx}`)
                                    ? 'border-danger'
                                    : 'border-line-input'
                                }`}
                              >
                                <option value="">Pilih obat...</option>
                                {medicines.map((m) => (
                                  <option key={m.id} value={m.id}>
                                    {m.name} ({m.sku})
                                  </option>
                                ))}
                              </select>
                              {renderItemError(`inv-item-med-${idx}`)}
                            </div>

                            <div className="sm:col-span-3">
                              <label
                                htmlFor={`inv-item-uom-${idx}`}
                                className="mb-1 block text-xs font-medium text-ink-soft"
                              >
                                Satuan kemasan
                              </label>
                              <select
                                id={`inv-item-uom-${idx}`}
                                required
                                aria-invalid={fieldErrors.has(`inv-item-uom-${idx}`)}
                                aria-describedby={fieldErrorId(`inv-item-uom-${idx}`)}
                                value={item.uomUnitName}
                                onChange={(e) =>
                                  handleItemChange(idx, 'uomUnitName', e.target.value)
                                }
                                className={`h-9 w-full rounded-control border bg-surface px-2 text-xs text-ink focus:border-action focus:outline-none ${
                                  fieldErrors.has(`inv-item-uom-${idx}`)
                                    ? 'border-danger'
                                    : 'border-line-input'
                                }`}
                              >
                                {selectedMed?.uomConversions.length ? (
                                  selectedMed.uomConversions.map((u) => (
                                    <option key={u.unitName} value={u.unitName}>
                                      {u.unitName} (x{u.multiplierToBase})
                                    </option>
                                  ))
                                ) : (
                                  <option value={item.uomUnitName || ''}>
                                    {item.uomUnitName || 'Pilih obat dulu'}
                                  </option>
                                )}
                              </select>
                              {renderItemError(`inv-item-uom-${idx}`)}
                            </div>

                            <div className="sm:col-span-2">
                              <label
                                htmlFor={`inv-item-qty-${idx}`}
                                className="mb-1 block text-xs font-medium text-ink-soft"
                              >
                                Jumlah
                              </label>
                              <input
                                id={`inv-item-qty-${idx}`}
                                type="number"
                                min={1}
                                required
                                aria-invalid={fieldErrors.has(`inv-item-qty-${idx}`)}
                                aria-describedby={fieldErrorId(`inv-item-qty-${idx}`)}
                                value={item.qtyInUom}
                                onChange={(e) =>
                                  handleItemChange(idx, 'qtyInUom', Number(e.target.value))
                                }
                                className={`h-9 w-full rounded-control border bg-surface px-2 text-right tabular-nums text-xs text-ink focus:border-action focus:outline-none ${
                                  fieldErrors.has(`inv-item-qty-${idx}`)
                                    ? 'border-danger'
                                    : 'border-line-input'
                                }`}
                              />
                              {renderItemError(`inv-item-qty-${idx}`)}
                            </div>

                            <div className="sm:col-span-2">
                              <label
                                htmlFor={`inv-item-price-${idx}`}
                                className="mb-1 block text-xs font-medium text-ink-soft"
                              >
                                Harga / kemasan
                              </label>
                              <input
                                id={`inv-item-price-${idx}`}
                                type="number"
                                min={0}
                                required
                                aria-invalid={fieldErrors.has(`inv-item-price-${idx}`)}
                                aria-describedby={fieldErrorId(`inv-item-price-${idx}`)}
                                value={item.purchasePricePerUom}
                                onChange={(e) =>
                                  handleItemChange(
                                    idx,
                                    'purchasePricePerUom',
                                    Number(e.target.value),
                                  )
                                }
                                className={`h-9 w-full rounded-control border bg-surface px-2 text-right tabular-nums text-xs text-ink focus:border-action focus:outline-none ${
                                  fieldErrors.has(`inv-item-price-${idx}`)
                                    ? 'border-danger'
                                    : 'border-line-input'
                                }`}
                              />
                              {renderItemError(`inv-item-price-${idx}`)}
                            </div>
                          </div>

                          <div className="grid grid-cols-1 gap-3 border-t border-line pt-2.5 sm:grid-cols-12">
                            <div className="sm:col-span-6">
                              <label
                                htmlFor={`inv-item-batch-${idx}`}
                                className="mb-1 block text-xs font-medium text-ink-soft"
                              >
                                Nomor batch / lot
                              </label>
                              <input
                                id={`inv-item-batch-${idx}`}
                                type="text"
                                required
                                aria-invalid={fieldErrors.has(`inv-item-batch-${idx}`)}
                                aria-describedby={fieldErrorId(`inv-item-batch-${idx}`)}
                                value={item.batchNumber}
                                onChange={(e) =>
                                  handleItemChange(idx, 'batchNumber', e.target.value)
                                }
                                placeholder="Misal: B-2401"
                                className={`h-9 w-full rounded-control border bg-surface px-2.5 font-mono text-xs text-ink focus:border-action focus:outline-none ${
                                  fieldErrors.has(`inv-item-batch-${idx}`)
                                    ? 'border-danger'
                                    : 'border-line-input'
                                }`}
                              />
                              {renderItemError(`inv-item-batch-${idx}`)}
                            </div>

                            <div className="sm:col-span-6">
                              <label
                                htmlFor={`inv-item-ed-${idx}`}
                                className="mb-1 block text-xs font-medium text-ink-soft"
                              >
                                Tanggal kedaluwarsa (ED)
                              </label>
                              <input
                                id={`inv-item-ed-${idx}`}
                                type="date"
                                required
                                aria-invalid={fieldErrors.has(`inv-item-ed-${idx}`)}
                                aria-describedby={fieldErrorId(`inv-item-ed-${idx}`)}
                                value={item.expiryDate}
                                onChange={(e) =>
                                  handleItemChange(idx, 'expiryDate', e.target.value)
                                }
                                className={`h-9 w-full rounded-control border bg-surface px-2.5 tabular-nums text-xs text-ink focus:border-action focus:outline-none ${
                                  fieldErrors.has(`inv-item-ed-${idx}`)
                                    ? 'border-danger'
                                    : 'border-line-input'
                                }`}
                              />
                              {renderItemError(`inv-item-ed-${idx}`)}
                            </div>
                          </div>

                          <p className="tabular-nums text-xs text-ink-soft">
                            Masuk{' '}
                            <strong className="text-ink">
                              {formatNumberId(totalBaseUnits)}
                            </strong>{' '}
                            {selectedMed?.baseUnit || 'satuan dasar'}, perkiraan HPP{' '}
                            <strong className="text-action">
                              {formatRupiah(hppPerBase)}
                            </strong>{' '}
                            per {selectedMed?.baseUnit || 'satuan dasar'}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </section>

                <hr className="border-t border-line" />

                {/* Tahap 3: Total & Simpan Faktur */}
                <section className="flex flex-wrap items-center justify-between gap-4 rounded-panel bg-sunken p-5">
                  <div>
                    <h3 className="text-sm font-semibold text-ink">
                      3. Total &amp; simpan faktur
                    </h3>
                    <p className="mt-0.5 text-xs text-ink-soft">
                      {formatNumberId(items.length)} baris item obat · Unggah pindai dapat dilakukan setelah faktur tersimpan
                    </p>
                    <p className="mt-2 tabular-nums text-2xl font-bold text-ink">
                      {formatRupiah(totalCalculatedAmount)}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={handleCloseWorksheet}
                      className="inline-flex min-h-11 items-center rounded-control border border-line-input bg-surface px-4 text-sm font-semibold text-ink hover:bg-hover"
                    >
                      Batal
                    </button>
                    <button
                      type="submit"
                      disabled={isSubmitting}
                      className="inline-flex min-h-11 items-center justify-center rounded-control bg-action px-6 text-sm font-semibold text-nav-ink transition-colors hover:bg-action-hover active:bg-action-press disabled:opacity-50"
                    >
                      {isSubmitting ? 'Menyimpan faktur...' : 'Simpan faktur'}
                    </button>
                  </div>
                </section>
              </form>
            )}
          </div>
        </AccessibleDialog>
      )}

      {/* Modal Lihat Pindai Faktur (PR 2: Fetch Berizin + Blob URL Cleanup + Recovery 403/404) */}
      {scanViewerInvoice && (
        <AccessibleDialog
          open={Boolean(scanViewerInvoice)}
          onClose={handleCloseScanViewer}
          labelledBy="scan-viewer-title"
          className="w-full max-w-4xl"
        >
          <div className="flex max-h-[90vh] w-full flex-col overflow-hidden bg-surface text-ink">
            <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
              <div className="min-w-0">
                <h2 id="scan-viewer-title" className="truncate text-base font-semibold text-ink">
                  Pindai faktur {scanViewerInvoice.invoiceNumber}
                </h2>
                <p className="mt-0.5 text-xs text-ink-soft">
                  {scanViewerInvoice.supplierName || 'Pemasok PBF'} ·{' '}
                  {formatDateId(scanViewerInvoice.invoiceDate)}
                </p>
              </div>
              <button
                type="button"
                onClick={handleCloseScanViewer}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-control text-ink-soft hover:bg-hover hover:text-ink"
                aria-label="Tutup pratinjau pindai faktur"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5">
              {scanLoading ? (
                <div className="flex flex-col items-center justify-center gap-2 py-16 text-sm text-ink-muted">
                  <RefreshCw className="h-5 w-5 animate-spin text-action" />
                  <span>Memuat berkas pindai berizin...</span>
                </div>
              ) : scanError ? (
                <div
                  role="alert"
                  className="space-y-3 rounded-control border border-danger bg-danger-soft p-4 text-sm text-danger-ink"
                >
                  <p className="font-semibold">
                    {scanError.statusCode === 403
                      ? 'Akses pindai dibatasi'
                      : scanError.statusCode === 404
                        ? 'Berkas pindai tidak ditemukan'
                        : 'Berkas pindai gagal dibuka'}
                  </p>
                  <p className="text-xs leading-relaxed">{scanError.message}</p>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {scanError.statusCode === 404 && isManager && (
                      <button
                        type="button"
                        onClick={() => {
                          const target = scanViewerInvoice;
                          handleCloseScanViewer();
                          setUploadInvoice(target);
                        }}
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-control bg-action px-3.5 text-xs font-semibold text-nav-ink hover:bg-action-hover"
                      >
                        <Upload className="h-3.5 w-3.5" />
                        <span>Unggah ulang pindai</span>
                      </button>
                    )}
                    {scanError.statusCode !== 403 && (
                      <button
                        type="button"
                        onClick={() => void loadScanPreview(scanViewerInvoice)}
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-control border border-line-input bg-surface px-3.5 text-xs font-semibold text-ink hover:bg-hover"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        <span>Coba muat ulang</span>
                      </button>
                    )}
                  </div>
                </div>
              ) : scanBlobUrl ? (
                <div className="space-y-3">
                  {scanContentType.includes('pdf') ? (
                    <iframe
                      src={scanBlobUrl}
                      title={`Dokumen PDF faktur ${scanViewerInvoice.invoiceNumber}`}
                      className="h-[68vh] w-full rounded-control border border-line bg-canvas"
                    />
                  ) : (
                    <div className="flex justify-center rounded-control border border-line bg-canvas p-3">
                      <img
                        src={scanBlobUrl}
                        alt={`Pindai faktur ${scanViewerInvoice.invoiceNumber}`}
                        className="max-h-[68vh] rounded object-contain"
                      />
                    </div>
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-soft">
                    <span className="inline-flex items-center gap-1.5">
                      <FileText className="h-3.5 w-3.5 text-action" />
                      <span>Tipe berkas: {scanContentType}</span>
                    </span>
                    <a
                      href={scanBlobUrl}
                      download={`faktur-${scanViewerInvoice.invoiceNumber}`}
                      className="font-semibold text-action underline underline-offset-2 hover:text-action-hover"
                    >
                      Unduh salinan berkas
                    </a>
                  </div>
                </div>
              ) : null}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-line px-5 py-3">
              <button
                type="button"
                onClick={handleCloseScanViewer}
                className="inline-flex min-h-10 items-center rounded-control border border-line-input bg-surface px-4 text-sm font-semibold text-ink hover:bg-hover"
              >
                Kembali ke daftar faktur
              </button>
            </div>
          </div>
        </AccessibleDialog>
      )}

      {/* Modal Unggah Pindai Berkas Faktur */}
      {uploadInvoice && (
        <AccessibleDialog
          open={Boolean(uploadInvoice)}
          onClose={() => setUploadInvoice(null)}
          labelledBy="upload-scan-title"
          className="w-full max-w-md"
          closeDisabled={isUploading}
        >
          <div className="w-full bg-surface p-6 text-ink">
            <div className="flex items-center justify-between border-b border-line pb-3">
              <div>
                <h2 id="upload-scan-title" className="text-sm font-semibold text-ink">
                  Unggah pindai faktur fisik
                </h2>
                <p className="mt-0.5 font-mono text-xs text-ink-muted">
                  {uploadInvoice.invoiceNumber}
                </p>
              </div>
              <button
                type="button"
                disabled={isUploading}
                aria-label="Tutup unggah faktur"
                onClick={() => setUploadInvoice(null)}
                className="flex h-8 w-8 items-center justify-center rounded-control text-ink-muted hover:bg-hover hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4">
              <FileDropzone
                label="Pindai faktur fisik"
                helperText="Pilih berkas PDF atau gambar (JPEG, PNG, WEBP) faktur fisik maksimal 5 MB."
                acceptMimeTypes={['application/pdf', 'image/jpeg', 'image/png', 'image/webp']}
                maxSizeBytes={5 * 1024 * 1024}
                onUploadFile={handleUploadScanFile}
                isUploading={isUploading}
              />
            </div>
          </div>
        </AccessibleDialog>
      )}

      {supplierManagerOpen && (
        <SupplierManager
          suppliers={suppliers}
          onClose={() => setSupplierManagerOpen(false)}
          onSaved={loadInitialData}
        />
      )}
    </div>
  );
};

export default PbfInvoicesPage;
