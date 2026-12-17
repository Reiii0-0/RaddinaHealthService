import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  LoaderCircle,
  RefreshCw,
  Upload,
} from 'lucide-react';
import {
  MARKETPLACE_CSV_HEADERS,
  type MarketplaceCsvHeader,
  type MarketplaceOfferImportDto,
  type MarketplaceOfferImportPreviewDto,
  type MarketplaceOfferImportRowDto,
  type MarketplaceOfferImportRowStatus,
  type SupplierDto,
} from '@shared/api-contracts';
import { ApiError, marketplaceApi, suppliersApi } from '@/lib/api-client';
import { formatDateId, formatNumberId, formatRupiah } from '@/lib/formatters';

const MAX_CSV_BYTES = 1_048_576;
const RECENT_IMPORTS_KEY = 'rhs.marketplace.offer-imports.v1';
const MAX_RECENT_IMPORTS = 8;
const IMPORT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CSV_TEMPLATE = `${MARKETPLACE_CSV_HEADERS.join(',')}\r\n`;

interface FileLevelIssue {
  code: string;
  sourceLine: number | null;
  column: string | null;
  message: string;
}

function isRecentImport(value: unknown): value is MarketplaceOfferImportDto {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<MarketplaceOfferImportDto>;
  return (
    typeof item.id === 'string' &&
    IMPORT_ID_PATTERN.test(item.id) &&
    typeof item.fileName === 'string' &&
    typeof item.uploadedAt === 'string' &&
    item.status === 'PREVIEW_READY' &&
    Boolean(item.supplier && typeof item.supplier.id === 'string' && typeof item.supplier.name === 'string') &&
    Boolean(item.summary && Number.isFinite(item.summary.totalRows))
  );
}

function readRecentImports(): MarketplaceOfferImportDto[] {
  try {
    const stored = window.localStorage.getItem(RECENT_IMPORTS_KEY);
    if (!stored) return [];
    const parsed: unknown = JSON.parse(stored);
    return Array.isArray(parsed) ? parsed.filter(isRecentImport).slice(0, MAX_RECENT_IMPORTS) : [];
  } catch {
    return [];
  }
}

function persistRecentImports(items: MarketplaceOfferImportDto[]): void {
  try {
    window.localStorage.setItem(RECENT_IMPORTS_KEY, JSON.stringify(items.slice(0, MAX_RECENT_IMPORTS)));
  } catch {
    // The current import remains usable when browser storage is unavailable.
  }
}

function initialImportId(): string {
  const requested = new URLSearchParams(window.location.search).get('importId') ?? '';
  if (IMPORT_ID_PATTERN.test(requested)) return requested;
  return readRecentImports()[0]?.id ?? '';
}

function getFileIssues(error: unknown): FileLevelIssue[] {
  if (!(error instanceof ApiError) || !error.details || typeof error.details !== 'object') return [];
  const details = error.details as { issues?: unknown };
  if (!Array.isArray(details.issues)) return [];
  return details.issues.filter((issue): issue is FileLevelIssue => {
    if (!issue || typeof issue !== 'object') return false;
    const candidate = issue as Partial<FileLevelIssue>;
    return typeof candidate.code === 'string' && typeof candidate.message === 'string';
  });
}

function updateImportUrl(id: string): void {
  const nextUrl = new URL(window.location.href);
  if (id) nextUrl.searchParams.set('importId', id);
  else nextUrl.searchParams.delete('importId');
  window.history.replaceState({}, '', `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`);
}

function downloadCsvTemplate(): void {
  const blob = new Blob([CSV_TEMPLATE], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'template-penawaran-pbf.csv';
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

function validateSelectedFile(file: File | null): string {
  if (!file) return '';
  if (!file.name.toLowerCase().endsWith('.csv')) {
    return 'Berkas belum dapat diunggah karena nama berkas tidak berakhiran .csv. Pilih file CSV dari PBF lalu coba lagi.';
  }
  if (file.size > MAX_CSV_BYTES) {
    return 'Berkas belum dapat diunggah karena ukurannya melebihi 1 MiB (1.048.576 byte). Ringkas file PBF menjadi maksimal 1 MiB lalu pilih ulang.';
  }
  return '';
}

function cellText(value: string | null | undefined): string {
  return value?.trim() ? value : 'Belum diisi';
}

function statusText(status: MarketplaceOfferImportRowStatus): string {
  return status === 'VALID_UNMAPPED' ? 'Menunggu pemetaan' : 'Perlu diperbaiki';
}

function fieldLabel(header: MarketplaceCsvHeader): string {
  const labels: Record<MarketplaceCsvHeader, string> = {
    supplier_sku: 'SKU PBF',
    product_name: 'Nama produk',
    package_label: 'Kemasan PBF',
    units_per_pack: 'Isi per kemasan',
    price_per_pack: 'Harga per kemasan',
    min_order_packs: 'Minimum pesanan',
    available_packs: 'Stok tersedia',
    observed_at: 'Harga diamati',
    valid_until: 'Berlaku sampai',
    estimated_delivery_days: 'Estimasi kirim',
  };
  return labels[header];
}

function rowCellText(row: MarketplaceOfferImportRowDto, header: MarketplaceCsvHeader): string {
  const rawValue = cellText(row.rawCells[header]);
  if (header === 'price_per_pack' && row.values) {
    return `${rawValue} (${formatRupiah(row.values.pricePerPack)})`;
  }
  return rawValue;
}

export const MarketplaceImportPage: React.FC = () => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const previewRequestId = useRef(0);
  const [suppliers, setSuppliers] = useState<SupplierDto[]>([]);
  const [supplierId, setSupplierId] = useState('');
  const [isLoadingSuppliers, setIsLoadingSuppliers] = useState(true);
  const [supplierError, setSupplierError] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState('');
  const [uploadError, setUploadError] = useState('');
  const [fileIssues, setFileIssues] = useState<FileLevelIssue[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [recentImports, setRecentImports] = useState<MarketplaceOfferImportDto[]>(readRecentImports);
  const [selectedImportId, setSelectedImportId] = useState(initialImportId);
  const [preview, setPreview] = useState<MarketplaceOfferImportPreviewDto | null>(null);
  const [statusFilter, setStatusFilter] = useState<MarketplaceOfferImportRowStatus | ''>('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(50);
  const [previewError, setPreviewError] = useState('');
  const [isLoadingPreview, setIsLoadingPreview] = useState(false);

  const activeSuppliers = suppliers.filter((supplier) => supplier.isActive);

  const loadSuppliers = useCallback(async () => {
    setIsLoadingSuppliers(true);
    setSupplierError('');
    try {
      const result = await suppliersApi.list({ limit: 100 });
      const active = result.filter((supplier) => supplier.isActive);
      setSuppliers(active);
      setSupplierId((current) => current || active[0]?.id || '');
    } catch (error) {
      setSupplierError(
        error instanceof Error
          ? error.message
          : 'Daftar PBF gagal dimuat karena koneksi belum tersedia. Periksa koneksi lalu muat ulang daftar.',
      );
    } finally {
      setIsLoadingSuppliers(false);
    }
  }, []);

  useEffect(() => {
    void loadSuppliers();
  }, [loadSuppliers]);

  const rememberImport = useCallback((item: MarketplaceOfferImportDto) => {
    setRecentImports((current) => {
      const next = [item, ...current.filter((existing) => existing.id !== item.id)].slice(0, MAX_RECENT_IMPORTS);
      persistRecentImports(next);
      return next;
    });
  }, []);

  const loadPreview = useCallback(async (id: string, requestedPage: number, requestedLimit: number, requestedStatus: MarketplaceOfferImportRowStatus | '') => {
    if (!id) {
      setPreview(null);
      setPreviewError('');
      setIsLoadingPreview(false);
      return;
    }
    const request = ++previewRequestId.current;
    setIsLoadingPreview(true);
    setPreviewError('');
    try {
      const result = await marketplaceApi.offerImportPreview(id, {
        page: requestedPage,
        limit: requestedLimit,
        status: requestedStatus || undefined,
      });
      if (request !== previewRequestId.current) return;
      setPreview(result);
      rememberImport({
        id: result.id,
        supplier: result.supplier,
        fileName: result.fileName,
        uploadedAt: result.uploadedAt,
        status: result.status,
        summary: result.summary,
      });
    } catch (error) {
      if (request !== previewRequestId.current) return;
      setPreview(null);
      setPreviewError(
        error instanceof Error
          ? error.message
          : 'Pratinjau gagal dimuat karena server tidak merespons. Periksa koneksi lalu buka kembali impor.',
      );
    } finally {
      if (request === previewRequestId.current) setIsLoadingPreview(false);
    }
  }, [rememberImport]);

  useEffect(() => {
    if (selectedImportId) updateImportUrl(selectedImportId);
    else updateImportUrl('');
    void loadPreview(selectedImportId, page, limit, statusFilter);
  }, [selectedImportId, page, limit, statusFilter, loadPreview]);

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0] ?? null;
    setSelectedFile(file);
    setFileError(validateSelectedFile(file));
    setUploadError('');
    setFileIssues([]);
  };

  const handleUpload = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const validationMessage = validateSelectedFile(selectedFile);
    if (validationMessage) {
      setFileError(validationMessage);
      return;
    }
    if (!selectedFile || !supplierId) return;
    setFileError('');
    setUploadError('');
    setFileIssues([]);
    setIsUploading(true);
    try {
      const result = await marketplaceApi.uploadOfferImport(supplierId, selectedFile);
      rememberImport(result);
      setSelectedImportId(result.id);
      setPage(1);
      setStatusFilter('');
      setPreviewError('');
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    } catch (error) {
      setUploadError(
        error instanceof Error
          ? error.message
          : 'Unggahan gagal diproses karena koneksi belum tersedia. Periksa koneksi lalu unggah ulang file yang sama.',
      );
      setFileIssues(getFileIssues(error));
    } finally {
      setIsUploading(false);
    }
  };

  const openImport = (item: MarketplaceOfferImportDto) => {
    setSelectedImportId(item.id);
    setPage(1);
    setStatusFilter('');
  };

  const totalPages = preview ? Math.max(1, Math.ceil(preview.matchedRows / preview.limit)) : 1;
  const canUpload = Boolean(supplierId && selectedFile && !fileError && !isUploading && !isLoadingSuppliers);

  return (
    <div className="mx-auto w-full max-w-[1440px] space-y-7 pb-8">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-5">
        <div className="max-w-3xl">
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Impor penawaran PBF</h1>
          <p className="mt-2 max-w-[72ch] text-sm leading-relaxed text-ink-soft">
            Unggah daftar harga dari satu PBF untuk memeriksa format dan nilai setiap baris sebelum pemetaan obat.
          </p>
        </div>
        <button
          type="button"
          onClick={downloadCsvTemplate}
          className="inline-flex min-h-10 items-center gap-2 rounded-control border border-line-input bg-surface px-3.5 py-2 text-sm font-semibold text-ink hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action focus-visible:ring-offset-2"
        >
          <Download aria-hidden="true" className="h-4 w-4" />
          Unduh template CSV
        </button>
      </header>

      <section aria-labelledby="upload-heading" className="space-y-4 border-b border-line pb-7">
        <div>
          <h2 id="upload-heading" className="text-lg font-semibold text-ink">Unggah file penawaran</h2>
          <p className="mt-1 max-w-[72ch] text-sm text-ink-soft">
            Pilih PBF aktif, lalu gunakan file CSV UTF-8 maksimal 1 MiB.
          </p>
        </div>

        {supplierError && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-danger bg-danger-soft px-4 py-3 text-sm text-danger-ink">
            <p>{supplierError}</p>
            <button type="button" onClick={() => void loadSuppliers()} className="inline-flex min-h-9 items-center gap-2 rounded-control border border-danger px-3 font-semibold hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action">
              <RefreshCw aria-hidden="true" className="h-4 w-4" />
              Muat ulang daftar PBF
            </button>
          </div>
        )}

        <form onSubmit={handleUpload} className="grid gap-4 xl:grid-cols-[minmax(14rem,0.75fr)_minmax(18rem,1.4fr)_auto] xl:items-end">
          <label className="flex flex-col gap-1.5 text-sm font-medium text-ink">
            PBF aktif
            <select
              value={supplierId}
              onChange={(event) => setSupplierId(event.target.value)}
              disabled={isLoadingSuppliers || activeSuppliers.length === 0 || isUploading}
              className="h-11 rounded-control border border-line-input bg-surface px-3 text-sm text-ink focus:border-action focus:outline-none focus-visible:ring-2 focus-visible:ring-action disabled:cursor-not-allowed disabled:bg-sunken disabled:text-ink-muted"
            >
              <option value="">{isLoadingSuppliers ? 'Memuat daftar PBF...' : 'Pilih PBF'}</option>
              {activeSuppliers.map((supplier) => (
                <option key={supplier.id} value={supplier.id}>{supplier.name}</option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1.5 text-sm font-medium text-ink">
            File CSV
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,text/csv"
              onChange={handleFileChange}
              disabled={isUploading}
              className="min-h-11 w-full rounded-control border border-line-input bg-surface px-3 py-2 text-sm text-ink file:mr-3 file:rounded-control file:border-0 file:bg-selected file:px-3 file:py-1 file:text-sm file:font-semibold file:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action disabled:cursor-not-allowed disabled:bg-sunken"
            />
          </label>

          <button
            type="submit"
            disabled={!canUpload}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-control bg-action px-4 py-2 text-sm font-semibold text-nav-ink hover:bg-action-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:bg-sunken disabled:text-ink-muted"
          >
            {isUploading ? <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" /> : <Upload aria-hidden="true" className="h-4 w-4" />}
            {isUploading ? 'Memeriksa file...' : 'Unggah dan periksa CSV'}
          </button>
        </form>

        {activeSuppliers.length === 0 && !isLoadingSuppliers && !supplierError && (
          <p className="text-sm text-ink-soft">Belum ada PBF aktif. Aktifkan PBF di data pemasok sebelum mengunggah penawaran.</p>
        )}
        {selectedFile && !fileError && (
          <p className="text-sm text-ink-soft">
            {selectedFile.name} · {formatNumberId(selectedFile.size)} byte
          </p>
        )}
        {fileError && <p role="alert" className="text-sm text-danger-ink">{fileError}</p>}
        {uploadError && (
          <div role="alert" className="space-y-2 rounded-control border border-danger bg-danger-soft px-4 py-3 text-sm text-danger-ink">
            <p>{uploadError}</p>
            {fileIssues.length > 0 && (
              <ul className="list-disc space-y-1 pl-5">
                {fileIssues.map((issue, index) => (
                  <li key={`${issue.code}-${issue.column ?? 'file'}-${index}`}>
                    {issue.sourceLine ? `Baris ${formatNumberId(issue.sourceLine)} · ` : ''}
                    {issue.column ? `${issue.column} · ` : ''}
                    {issue.message}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      <section aria-labelledby="history-heading" className="space-y-3">
          <div className="flex items-center justify-between gap-3 border-b border-line pb-3">
            <h2 id="history-heading" className="text-base font-semibold text-ink">Impor tersimpan</h2>
            <span className="text-xs tabular-nums text-ink-muted">{formatNumberId(recentImports.length)} tersimpan</span>
          </div>
          <p className="max-w-[72ch] text-xs leading-relaxed text-ink-soft">
            Daftar ini disimpan di browser perangkat ini. Data pratinjau dimuat ulang dari server saat impor dibuka.
          </p>
          {recentImports.length === 0 ? (
            <p className="border-b border-line py-3 text-sm text-ink-muted">Belum ada impor yang tersimpan di perangkat ini.</p>
          ) : (
            <ul className="flex flex-wrap gap-x-5 gap-y-2">
              {recentImports.map((item) => (
                <li key={item.id} className="min-w-52 flex-1 sm:max-w-xs">
                  <button
                    type="button"
                    onClick={() => openImport(item)}
                    aria-current={selectedImportId === item.id ? 'page' : undefined}
                    className={`w-full border-b px-2 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action ${selectedImportId === item.id ? 'border-line-input bg-selected' : 'border-line hover:bg-hover'}`}
                  >
                    <span className="block truncate text-sm font-semibold text-ink">{item.fileName}</span>
                    <span className="mt-1 block truncate text-xs text-ink-soft">{item.supplier.name}</span>
                    <span className="mt-1 block text-xs tabular-nums text-ink-muted">{formatDateId(item.uploadedAt, { includeTime: true })}</span>
                    <span className="mt-1 block text-xs text-ink-soft">
                      {formatNumberId(item.summary.validUnmappedRows)} menunggu pemetaan · {formatNumberId(item.summary.invalidRows)} gagal
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
      </section>

      <section aria-labelledby="preview-heading" className="min-w-0 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-3">
            <div>
              <h2 id="preview-heading" className="text-lg font-semibold text-ink">Pratinjau hasil pemeriksaan</h2>
              <p className="mt-1 text-sm text-ink-soft">Baris valid menunggu pemetaan obat. Barang belum masuk ke stok.</p>
            </div>
            {selectedImportId && (
              <button
                type="button"
                onClick={() => void loadPreview(selectedImportId, page, limit, statusFilter)}
                disabled={isLoadingPreview}
                className="inline-flex min-h-9 items-center gap-2 rounded-control border border-line-input bg-surface px-3 text-sm font-semibold text-ink hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action disabled:cursor-wait disabled:text-ink-muted"
              >
                <RefreshCw aria-hidden="true" className={`h-4 w-4 ${isLoadingPreview ? 'animate-spin' : ''}`} />
                Muat ulang pratinjau
              </button>
            )}
          </div>

          {previewError && (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-danger bg-danger-soft px-4 py-3 text-sm text-danger-ink">
              <p>{previewError} Periksa ID dan akses akun, lalu pilih impor tersimpan untuk mencoba lagi.</p>
              {selectedImportId && (
                <button type="button" onClick={() => void loadPreview(selectedImportId, page, limit, statusFilter)} className="inline-flex min-h-9 items-center gap-2 rounded-control border border-danger px-3 font-semibold hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action">
                  <RefreshCw aria-hidden="true" className="h-4 w-4" />
                  Coba buka lagi
                </button>
              )}
            </div>
          )}

          {!selectedImportId && !isLoadingPreview && (
            <div className="flex min-h-48 flex-col items-center justify-center border-y border-line py-10 text-center">
              <FileSpreadsheet aria-hidden="true" className="h-8 w-8 text-ink-muted" />
              <p className="mt-3 text-sm font-semibold text-ink">Belum ada pratinjau</p>
              <p className="mt-1 max-w-md text-sm text-ink-soft">Pilih file CSV untuk memulai. Setelah diunggah, hasilnya akan tersimpan dan dapat dibuka kembali dari daftar impor.</p>
            </div>
          )}

          {isLoadingPreview && (
            <p role="status" className="flex min-h-36 items-center justify-center gap-2 text-sm text-ink-soft">
              <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" />
              Memuat pratinjau dari server...
            </p>
          )}

          {preview && !isLoadingPreview && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-4">
                <div>
                  <p className="font-semibold text-ink">{preview.fileName}</p>
                  <p className="mt-1 text-sm text-ink-soft">
                    {preview.supplier.name} · diunggah {formatDateId(preview.uploadedAt, { includeTime: true })}
                  </p>
                </div>
                <label className="flex items-center gap-2 text-sm text-ink-soft">
                  Status baris
                  <select
                    value={statusFilter}
                    onChange={(event) => {
                      setStatusFilter(event.target.value as MarketplaceOfferImportRowStatus | '');
                      setPage(1);
                    }}
                    className="h-10 rounded-control border border-line-input bg-surface px-3 text-sm text-ink focus:border-action focus:outline-none focus-visible:ring-2 focus-visible:ring-action"
                  >
                    <option value="">Semua status</option>
                    <option value="VALID_UNMAPPED">Menunggu pemetaan</option>
                    <option value="INVALID">Perlu diperbaiki</option>
                  </select>
                </label>
              </div>

              <dl className="grid gap-4 border-b border-line pb-4 sm:grid-cols-3">
                <div>
                  <dt className="text-xs font-medium text-ink-muted">Jumlah baris</dt>
                  <dd className="mt-1 text-lg font-semibold tabular-nums text-ink">{formatNumberId(preview.summary.totalRows)}</dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-ink-muted">Menunggu pemetaan</dt>
                  <dd className="mt-1 text-lg font-semibold tabular-nums text-ink">{formatNumberId(preview.summary.validUnmappedRows)}</dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-ink-muted">Perlu diperbaiki</dt>
                  <dd className="mt-1 text-lg font-semibold tabular-nums text-ink">{formatNumberId(preview.summary.invalidRows)}</dd>
                </div>
              </dl>

              {preview.rows.length === 0 ? (
                <p className="border-y border-line py-12 text-center text-sm text-ink-muted">Tidak ada baris yang cocok dengan filter ini.</p>
              ) : (
                <>
                  <div className="divide-y divide-line rounded-panel border border-line bg-surface lg:hidden">
                    {preview.rows.map((row) => <CompactPreviewRow key={row.id} row={row} />)}
                  </div>
                  <div className="hidden overflow-x-auto rounded-panel border border-line bg-surface lg:block">
                    <p id="preview-table-hint" className="mb-2 text-xs text-ink-muted">Geser tabel ke samping untuk melihat seluruh data penawaran.</p>
                    <table aria-describedby="preview-table-hint" className="w-full min-w-[1900px] border-collapse text-left text-sm">
                      <thead className="border-b border-line bg-sunken text-xs text-ink-soft">
                        <tr>
                          <th scope="col" className="whitespace-nowrap px-3 py-3 font-semibold">Status</th>
                          <th scope="col" className="whitespace-nowrap px-3 py-3 font-semibold">Pemeriksaan</th>
                          <th scope="col" className="whitespace-nowrap px-3 py-3 font-semibold">Baris sumber</th>
                          <th scope="col" className="whitespace-nowrap px-3 py-3 font-semibold">SKU PBF</th>
                          <th scope="col" className="whitespace-nowrap px-3 py-3 font-semibold">Nama produk</th>
                          <th scope="col" className="whitespace-nowrap px-3 py-3 font-semibold">Kemasan</th>
                          <th scope="col" className="whitespace-nowrap px-3 py-3 font-semibold">Isi per kemasan</th>
                          <th scope="col" className="whitespace-nowrap px-3 py-3 font-semibold">Harga per kemasan</th>
                          <th scope="col" className="whitespace-nowrap px-3 py-3 font-semibold">Minimum order</th>
                          <th scope="col" className="whitespace-nowrap px-3 py-3 font-semibold">Stok tersedia</th>
                          <th scope="col" className="whitespace-nowrap px-3 py-3 font-semibold">Harga diamati</th>
                          <th scope="col" className="whitespace-nowrap px-3 py-3 font-semibold">Berlaku sampai</th>
                          <th scope="col" className="whitespace-nowrap px-3 py-3 font-semibold">Estimasi kirim</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line text-ink">
                        {preview.rows.map((row) => <PreviewRow key={row.id} row={row} />)}
                      </tbody>
                    </table>
                  </div>
                </>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3 text-sm">
                <span className="tabular-nums text-ink-soft">
                  {formatNumberId(preview.matchedRows)} baris cocok · Halaman {formatNumberId(preview.page)} dari {formatNumberId(totalPages)}
                </span>
                <div className="flex items-center gap-2">
                  <label className="flex items-center gap-2 text-sm text-ink-soft">
                    Baris per halaman
                    <select
                      value={limit}
                      onChange={(event) => {
                        setLimit(Number(event.target.value));
                        setPage(1);
                      }}
                      className="h-9 rounded-control border border-line-input bg-surface px-2 text-sm text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
                    >
                      <option value={25}>25</option>
                      <option value={50}>50</option>
                      <option value={100}>100</option>
                    </select>
                  </label>
                  <button type="button" aria-label="Halaman sebelumnya" disabled={page <= 1 || isLoadingPreview} onClick={() => setPage((current) => Math.max(1, current - 1))} className="inline-flex h-9 w-9 items-center justify-center rounded-control border border-line-input bg-surface text-ink hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action disabled:cursor-not-allowed disabled:text-ink-muted">
                    <ChevronLeft aria-hidden="true" className="h-4 w-4" />
                  </button>
                  <button type="button" aria-label="Halaman berikutnya" disabled={page >= totalPages || isLoadingPreview} onClick={() => setPage((current) => Math.min(totalPages, current + 1))} className="inline-flex h-9 w-9 items-center justify-center rounded-control border border-line-input bg-surface text-ink hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action disabled:cursor-not-allowed disabled:text-ink-muted">
                    <ChevronRight aria-hidden="true" className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </>
          )}
      </section>
    </div>
  );
};

function PreviewRow({ row }: { row: MarketplaceOfferImportRowDto }) {
  return (
    <tr className="align-top">
      <td className="whitespace-nowrap px-3 py-3">
        <span className={`inline-flex rounded-full border border-line-input px-2.5 py-1 text-xs font-semibold ${row.status === 'VALID_UNMAPPED' ? 'bg-selected text-ink' : 'bg-danger-soft text-danger-ink'}`}>
          {statusText(row.status)}
        </span>
      </td>
      <td className="min-w-64 max-w-[340px] break-words px-3 py-3">
        {row.issues.length === 0 ? (
          <span className="text-sm text-ink-soft">Semua nilai lolos pemeriksaan.</span>
        ) : (
          <ul className="list-disc space-y-1 pl-4 text-xs text-danger-ink">
            {row.issues.map((issue, index) => (
              <li key={`${issue.code}-${issue.column ?? 'row'}-${index}`}>
                <span className="font-semibold">{issue.column ? fieldLabel(issue.column) : 'Jumlah kolom'}:</span> {issue.message}
              </li>
            ))}
          </ul>
        )}
      </td>
      <td className="whitespace-nowrap px-3 py-3 tabular-nums text-ink-soft">{formatNumberId(row.sourceLine)}</td>
      <td className="max-w-32 break-all px-3 py-3 font-mono text-xs">{cellText(row.rawCells.supplier_sku)}</td>
      <td className="px-3 py-3">
        <p className="break-words font-medium">{rowCellText(row, 'product_name')}</p>
      </td>
      <td className="whitespace-nowrap px-3 py-3 text-ink-soft">{rowCellText(row, 'package_label')}</td>
      <td className="whitespace-nowrap px-3 py-3 tabular-nums">{rowCellText(row, 'units_per_pack')}</td>
      <td className="whitespace-nowrap px-3 py-3 tabular-nums">{rowCellText(row, 'price_per_pack')}</td>
      <td className="whitespace-nowrap px-3 py-3 tabular-nums">{rowCellText(row, 'min_order_packs')}</td>
      <td className="whitespace-nowrap px-3 py-3 tabular-nums">{rowCellText(row, 'available_packs')}</td>
      <td className="break-all px-3 py-3 tabular-nums text-ink-soft">{rowCellText(row, 'observed_at')}</td>
      <td className="break-all px-3 py-3 tabular-nums text-ink-soft">{rowCellText(row, 'valid_until')}</td>
      <td className="whitespace-nowrap px-3 py-3 tabular-nums">{rowCellText(row, 'estimated_delivery_days')}</td>
    </tr>
  );
}

function CompactPreviewRow({ row }: { row: MarketplaceOfferImportRowDto }) {
  return (
    <article className="space-y-2 px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={`inline-flex rounded-full border border-line-input px-2.5 py-1 text-xs font-semibold ${row.status === 'VALID_UNMAPPED' ? 'bg-selected text-ink' : 'bg-danger-soft text-danger-ink'}`}>
          {statusText(row.status)}
        </span>
        <span className="text-xs tabular-nums text-ink-muted">Baris {formatNumberId(row.sourceLine)}</span>
      </div>
      <p className="break-words text-sm font-semibold text-ink">{rowCellText(row, 'product_name')}</p>
      <dl className="grid min-w-0 grid-cols-2 gap-x-4 gap-y-3 border-t border-line pt-3 sm:grid-cols-3">
        {MARKETPLACE_CSV_HEADERS.map((header) => (
          <div key={header} className="min-w-0">
            <dt className="text-xs font-medium text-ink-muted">{fieldLabel(header)}</dt>
            <dd className="mt-1 break-all text-sm text-ink">{rowCellText(row, header)}</dd>
          </div>
        ))}
      </dl>
      {row.issues.length > 0 && (
        <ul className="list-disc space-y-1 pl-4 text-xs text-danger-ink">
          {row.issues.map((issue, index) => (
            <li key={`${issue.code}-${issue.column ?? 'row'}-${index}`}>
              <span className="font-semibold">{issue.column ? fieldLabel(issue.column) : 'Jumlah kolom'}:</span> {issue.message}
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}

export default MarketplaceImportPage;
