import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  LoaderCircle,
  RefreshCw,
  Search,
  Upload,
} from 'lucide-react';
import {
  MARKETPLACE_CSV_HEADERS,
  type MarketplaceCsvHeader,
  type MedicineSummaryDto,
  type MarketplaceOfferImportDto,
  type MarketplaceOfferImportPreviewDto,
  type MarketplaceOfferImportRowDto,
  type MarketplaceOfferImportRowStatus,
  type MarketplacePublicationDecision,
  type MarketplacePublicationOfferFactsDto,
  type MarketplacePublicationReviewDto,
  type MarketplacePublicationReviewRowDto,
  type PublishMarketplaceOfferImportRequestDto,
  type PublishMarketplaceOfferImportResponseDto,
  type SupplierDto,
} from '@shared/api-contracts';
import { ApiError, marketplaceApi, medicinesApi, suppliersApi } from '@/lib/api-client';
import { formatDateId, formatNumberId, formatRupiah, formatRupiahCost } from '@/lib/formatters';
import { navigateTo } from '@/components/layout/AppShell';
import { useWorstCaseMode } from '@/lib/worst-case-fixtures';
import { useAuthStore } from '@/stores/auth.store';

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

interface MappingNotice {
  kind: 'success' | 'error';
  importId: string;
  fileName: string;
  sourceLine: number;
  supplierSku: string;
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

function readRecentImports(key: string): MarketplaceOfferImportDto[] {
  try {
    const stored = window.localStorage.getItem(key);
    if (!stored) return [];
    const parsed: unknown = JSON.parse(stored);
    return Array.isArray(parsed) ? parsed.filter(isRecentImport).slice(0, MAX_RECENT_IMPORTS) : [];
  } catch {
    return [];
  }
}

function persistRecentImports(items: MarketplaceOfferImportDto[], key: string): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(items.slice(0, MAX_RECENT_IMPORTS)));
  } catch {
    // The current import remains usable when browser storage is unavailable.
  }
}

function initialImportId(key: string): string {
  const requested = new URLSearchParams(window.location.search).get('importId') ?? '';
  if (IMPORT_ID_PATTERN.test(requested)) return requested;
  return readRecentImports(key)[0]?.id ?? '';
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
  switch (status) {
    case 'INVALID':
      return 'Perlu diperbaiki';
    case 'VALID_UNMAPPED':
      return 'Menunggu pemetaan';
    case 'MAPPING_REVIEW_REQUIRED':
      return 'Periksa ulang padanan';
    case 'READY_TO_PUBLISH':
      return 'Siap terbit';
  }
}

function statusClass(status: MarketplaceOfferImportRowStatus): string {
  switch (status) {
    case 'INVALID':
      return 'border-danger bg-danger-soft text-danger-ink';
    case 'VALID_UNMAPPED':
      return 'border-line-input bg-selected text-ink';
    case 'MAPPING_REVIEW_REQUIRED':
      return 'border-warn-line bg-cream text-warn-ink';
    case 'READY_TO_PUBLISH':
      return 'border-line-input bg-selected text-ink';
  }
}

function mappingReviewText(row: MarketplaceOfferImportRowDto): string {
  switch (row.mappingReviewReason) {
    case 'PACKAGE_CHANGED':
      return 'Isi atau label kemasan pada file berbeda dari padanan aktif. Periksa perubahan sebelum mengonfirmasi.';
    case 'MAPPING_CHANGED':
      return 'Revisi padanan aktif berubah setelah baris ini diimpor. Tinjau obat dan konversi terbaru.';
    case 'CATALOG_CHANGED':
      return 'Obat atau konversi katalog sudah berubah. Pilih obat aktif dan konversi yang masih tersedia.';
    default:
      return '';
  }
}

function rowNeedsMapping(row: MarketplaceOfferImportRowDto): boolean {
  return !row.publishedOfferVersionId && row.values !== null &&
    (row.status === 'VALID_UNMAPPED' || row.status === 'MAPPING_REVIEW_REQUIRED');
}

function normalizeUnitName(unitName: string): string {
  return unitName.trim().toLocaleLowerCase('id-ID');
}

function mappingErrorText(
  error: unknown,
  row: MarketplaceOfferImportRowDto,
  fileName: string,
  catalogUnitName: string,
): string {
  const sourceLine = formatNumberId(row.sourceLine);
  const supplierSku = row.values?.supplierSku ?? cellText(row.rawCells.supplier_sku);
  const context = `Baris ${sourceLine} dengan SKU PBF ${supplierSku} pada impor ${fileName}`;

  if (!(error instanceof ApiError)) {
    return `Konfirmasi padanan gagal untuk ${context} karena server tidak merespons. Pilih kembali obat dan konversinya, lalu coba konfirmasi lagi.`;
  }

  switch (error.errorCode) {
    case 'MAPPING_REVISION_CONFLICT':
      return `Padanan untuk ${context} berubah setelah pratinjau dibuka. Pratinjau sedang dimuat ulang; tinjau status terbaru dan pilih ulang obat serta konversi sebelum mengonfirmasi.`;
    case 'CATALOG_CONVERSION_CHANGED':
      return `Konversi ${catalogUnitName || 'yang dipilih'} pada ${context} berubah sejak katalog dimuat. Pratinjau sedang dimuat ulang; buka kembali baris dan pilih konversi katalog terbaru.`;
    case 'STALE_PACKAGE_OBSERVATION':
      return `Padanan untuk ${context} tidak dapat diperbarui karena waktu pengamatan ${row.values?.observedAt ?? 'pada file'} lebih lama dari data aktif. Unggah file PBF dengan waktu pengamatan yang lebih baru sebelum mengonfirmasi.`;
    case 'PACK_SIZE_MISMATCH':
      return `Isi kemasan pada ${context} tidak cocok dengan konversi ${catalogUnitName || 'yang dipilih'}. ${error.message} Pilih konversi ${formatNumberId(row.values?.unitsPerPack ?? 0)} unit di Katalog Obat lalu coba lagi.`;
    case 'MEDICINE_NOT_ACTIVE':
      return `Obat yang dipilih untuk ${context} sudah tidak aktif. Cari obat RHS yang aktif, pilih konversi yang sesuai, lalu konfirmasi kembali.`;
    case 'SUPPLIER_INACTIVE':
      return `PBF pada ${context} sudah tidak aktif sehingga padanan baru ditolak. Minta Pemilik atau Apoteker mengaktifkan PBF, lalu buka ulang impor ini.`;
    case 'IMPORT_ROW_INVALID':
      return `Baris ${sourceLine} pada impor ${fileName} tidak lagi lolos validasi. Perbaiki nilai CSV yang ditampilkan pada pratinjau, lalu unggah file yang sudah diperbaiki.`;
    default:
      if (error.statusCode === 401) {
        return `Konfirmasi padanan untuk ${context} gagal karena sesi akun sudah berakhir. Masuk kembali dengan akun yang berhak, lalu buka impor ini dan ulangi konfirmasi.`;
      }
      if (error.statusCode === 403) {
        return `Konfirmasi padanan untuk ${context} ditolak karena akun tidak memiliki izin mapping. Minta Pemilik atau Apoteker yang berwenang untuk mengonfirmasi padanan.`;
      }
      if (error.statusCode === 404) {
        return `${context} tidak ditemukan di server. Pilih impor yang benar dari daftar tersimpan, lalu muat ulang pratinjau sebelum memilih baris.`;
      }
      return `Konfirmasi padanan gagal untuk ${context}: ${error.message} Periksa obat dan faktor konversi ${row.values?.unitsPerPack ?? ''}, lalu coba lagi.`;
  }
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
  const userId = useAuthStore((state) => state.user?.id);
  const outletId = useAuthStore((state) => state.outletId);
  const recentImportsKey = `${RECENT_IMPORTS_KEY}:${userId ?? 'guest'}:${outletId ?? 'legacy'}`;
  const fileInputRef = useRef<HTMLInputElement>(null);
  const previewRequestId = useRef(0);
  const medicineSearchRequestId = useRef(0);
  const medicineDetailRequestId = useRef(0);
  const [suppliers, setSuppliers] = useState<SupplierDto[]>([]);
  const [supplierId, setSupplierId] = useState('');
  const [isLoadingSuppliers, setIsLoadingSuppliers] = useState(true);
  const [supplierError, setSupplierError] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState('');
  const [uploadError, setUploadError] = useState('');
  const [fileIssues, setFileIssues] = useState<FileLevelIssue[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [recentImports, setRecentImports] = useState<MarketplaceOfferImportDto[]>(() => readRecentImports(recentImportsKey));
  const [selectedImportId, setSelectedImportId] = useState(() => initialImportId(recentImportsKey));
  const activeImportIdRef = useRef(selectedImportId);
  const importViewGenerationRef = useRef(0);
  const [preview, setPreview] = useState<MarketplaceOfferImportPreviewDto | null>(null);
  const [statusFilter, setStatusFilter] = useState<MarketplaceOfferImportRowStatus | ''>('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(50);
  const previewQueryRef = useRef({ page: 1, limit: 50, statusFilter: '' as MarketplaceOfferImportRowStatus | '' });
  const [previewError, setPreviewError] = useState('');
  const [isLoadingPreview, setIsLoadingPreview] = useState(false);
  const [mappingRowId, setMappingRowId] = useState('');
  const mappingEditorGenerationRef = useRef(0);
  const [medicineQuery, setMedicineQuery] = useState('');
  const [medicineResults, setMedicineResults] = useState<MedicineSummaryDto[]>([]);
  const [hasSearchedMedicines, setHasSearchedMedicines] = useState(false);
  const [isSearchingMedicines, setIsSearchingMedicines] = useState(false);
  const [medicineSearchError, setMedicineSearchError] = useState('');
  const [selectedMedicineId, setSelectedMedicineId] = useState('');
  const [selectedMedicine, setSelectedMedicine] = useState<MedicineSummaryDto | null>(null);
  const [isLoadingMedicine, setIsLoadingMedicine] = useState(false);
  const [medicineDetailError, setMedicineDetailError] = useState('');
  const [selectedCatalogUnitName, setSelectedCatalogUnitName] = useState('');
  const [isConfirmingMapping, setIsConfirmingMapping] = useState(false);
  const [mappingConfirmError, setMappingConfirmError] = useState('');
  const [mappingNotice, setMappingNotice] = useState<MappingNotice | null>(null);
  const recentScopeRef = useRef(recentImportsKey);

  const selectImportView = (id: string) => {
    activeImportIdRef.current = id;
    importViewGenerationRef.current++;
    setSelectedImportId(id);
  };

  useEffect(() => {
    activeImportIdRef.current = selectedImportId;
    previewQueryRef.current = { page, limit, statusFilter };
  }, [selectedImportId, page, limit, statusFilter]);

  useEffect(() => {
    if (recentScopeRef.current === recentImportsKey) return;
    recentScopeRef.current = recentImportsKey;
    previewRequestId.current++;
    importViewGenerationRef.current++;
    mappingEditorGenerationRef.current++;
    const nextImports = readRecentImports(recentImportsKey);
    const nextImportId = nextImports[0]?.id ?? '';
    activeImportIdRef.current = nextImportId;
    setRecentImports(nextImports);
    setSelectedImportId(nextImportId);
    setPreview(null);
    setPreviewError('');
    setMappingRowId('');
    setSelectedMedicineId('');
    setSelectedMedicine(null);
    setMappingNotice(null);
    updateImportUrl(nextImportId);
  }, [recentImportsKey]);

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
      persistRecentImports(next, recentImportsKey);
      return next;
    });
  }, [recentImportsKey]);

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

  const activeMappingRow = preview?.rows.find((row) => row.id === mappingRowId) ?? null;

  const searchActiveMedicines = async (query: string, row: MarketplaceOfferImportRowDto) => {
    const request = ++medicineSearchRequestId.current;
    setMedicineQuery(query);
    setHasSearchedMedicines(true);
    setMedicineResults([]);
    setMedicineSearchError('');
    setIsSearchingMedicines(true);
    try {
      const result = await medicinesApi.list({
        search: query.trim() || undefined,
        page: 1,
        limit: 25,
      });
      if (request !== medicineSearchRequestId.current) return;
      setMedicineResults(result.items.filter((medicine) => medicine.isActive));
    } catch (error) {
      if (request !== medicineSearchRequestId.current) return;
      const context = `baris ${formatNumberId(row.sourceLine)} pada impor ${preview?.fileName ?? 'yang dipilih'}`;
      setMedicineSearchError(
        `Pencarian obat aktif untuk ${context} gagal${error instanceof Error ? `: ${error.message}` : ' karena server tidak merespons'}. Ubah kata pencarian atau periksa koneksi, lalu tekan Cari obat aktif lagi.`,
      );
    } finally {
      if (request === medicineSearchRequestId.current) setIsSearchingMedicines(false);
    }
  };

  const openMappingEditor = (row: MarketplaceOfferImportRowDto) => {
    if (!rowNeedsMapping(row)) return;
    mappingEditorGenerationRef.current++;
    medicineSearchRequestId.current++;
    medicineDetailRequestId.current++;
    setMappingRowId(row.id);
    setSelectedMedicineId('');
    setSelectedMedicine(null);
    setSelectedCatalogUnitName('');
    setMedicineDetailError('');
    setMappingConfirmError('');
    setMappingNotice(null);
    setHasSearchedMedicines(false);
    const initialQuery = row.values?.productName ?? '';
    void searchActiveMedicines(initialQuery, row);
  };

  const changeMedicineQuery = (query: string) => {
    medicineSearchRequestId.current++;
    medicineDetailRequestId.current++;
    setMedicineQuery(query);
    setMedicineResults([]);
    setHasSearchedMedicines(false);
    setMedicineSearchError('');
    setSelectedMedicineId('');
    setSelectedMedicine(null);
    setSelectedCatalogUnitName('');
    setMedicineDetailError('');
    setIsSearchingMedicines(false);
    setIsLoadingMedicine(false);
  };

  const closeMappingEditor = () => {
    mappingEditorGenerationRef.current++;
    medicineSearchRequestId.current++;
    medicineDetailRequestId.current++;
    setMappingRowId('');
    setIsSearchingMedicines(false);
    setIsLoadingMedicine(false);
    setIsConfirmingMapping(false);
  };

  const chooseMedicine = async (medicineId: string, row: MarketplaceOfferImportRowDto) => {
    const request = ++medicineDetailRequestId.current;
    setSelectedMedicineId(medicineId);
    setSelectedMedicine(null);
    setSelectedCatalogUnitName('');
    setMedicineDetailError('');
    if (!medicineId) {
      setIsLoadingMedicine(false);
      return;
    }

    setIsLoadingMedicine(true);
    try {
      const detail = await medicinesApi.detail(medicineId);
      if (request !== medicineDetailRequestId.current) return;
      if (!detail.isActive) {
        setMedicineDetailError(`Obat ${detail.name} sudah tidak aktif untuk baris ${formatNumberId(row.sourceLine)}. Cari obat RHS yang aktif, lalu pilih kembali.`);
        return;
      }
      setSelectedMedicine(detail);
    } catch (error) {
      if (request !== medicineDetailRequestId.current) return;
      const context = `obat untuk baris ${formatNumberId(row.sourceLine)} pada impor ${preview?.fileName ?? 'yang dipilih'}`;
      setMedicineDetailError(
        `Detail ${context} gagal dimuat${error instanceof Error ? `: ${error.message}` : ' karena server tidak merespons'}. Pilih obat lagi atau cari obat aktif lain.`,
      );
    } finally {
      if (request === medicineDetailRequestId.current) setIsLoadingMedicine(false);
    }
  };

  const confirmRowMapping = async () => {
    const row = activeMappingRow;
    const medicine = selectedMedicine;
    const importId = selectedImportId;
    const conversion = medicine?.uomConversions.find(
      (unit) => normalizeUnitName(unit.unitName) === normalizeUnitName(selectedCatalogUnitName),
    );
    if (!row?.values || !medicine || !conversion || !importId) return;

    const importGeneration = importViewGenerationRef.current;
    const editorGeneration = mappingEditorGenerationRef.current;
    const isCurrentAttempt = () =>
      activeImportIdRef.current === importId &&
      importViewGenerationRef.current === importGeneration &&
      mappingEditorGenerationRef.current === editorGeneration;

    setIsConfirmingMapping(true);
    setMappingConfirmError('');
    try {
      await marketplaceApi.confirmOfferImportRowMapping(importId, row.id, {
        medicineId: medicine.id,
        catalogUnitName: conversion.unitName,
        expectedBaseUnit: medicine.baseUnit,
        expectedMultiplierToBase: conversion.multiplierToBase,
        expectedMappingRevision: row.mappingRevision,
      });
      if (!isCurrentAttempt()) return;
      const fileName = preview?.fileName ?? 'impor yang dipilih';
      const supplierSku = row.values.supplierSku;
      setMappingNotice({
        kind: 'success',
        importId,
        fileName,
        sourceLine: row.sourceLine,
        supplierSku,
        message: `Padanan baris ${formatNumberId(row.sourceLine)} (${supplierSku}) pada impor ${fileName} tersimpan. Pratinjau sedang diperbarui dari server.`,
      });
      closeMappingEditor();
      const query = previewQueryRef.current;
      await loadPreview(importId, query.page, query.limit, query.statusFilter);
    } catch (error) {
      if (!isCurrentAttempt()) return;
      const fileName = preview?.fileName ?? 'impor yang dipilih';
      const message = mappingErrorText(error, row, fileName, selectedCatalogUnitName);
      setMappingConfirmError(message);
      setMappingNotice({
        kind: 'error',
        importId,
        fileName,
        sourceLine: row.sourceLine,
        supplierSku: row.values.supplierSku,
        message,
      });
      if (
        error instanceof ApiError &&
        error.statusCode === 409 &&
        ['MAPPING_REVISION_CONFLICT', 'CATALOG_CONVERSION_CHANGED', 'STALE_PACKAGE_OBSERVATION'].includes(error.errorCode)
      ) {
        closeMappingEditor();
        const query = previewQueryRef.current;
        await loadPreview(importId, query.page, query.limit, query.statusFilter);
      }
    } finally {
      if (isCurrentAttempt()) setIsConfirmingMapping(false);
    }
  };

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
      closeMappingEditor();
      selectImportView(result.id);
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
    closeMappingEditor();
    setMappingNotice(null);
    selectImportView(item.id);
    setPage(1);
    setStatusFilter('');
  };

  const totalPages = preview ? Math.max(1, Math.ceil(preview.matchedRows / preview.limit)) : 1;
  const canUpload = Boolean(supplierId && selectedFile && !fileError && !isUploading && !isLoadingSuppliers);
  const showMappingNotice = mappingNotice?.importId === selectedImportId &&
    (mappingNotice.kind === 'success' || activeMappingRow?.sourceLine !== mappingNotice.sourceLine);
  const editorPropsForRow = (row: MarketplaceOfferImportRowDto): MappingEditorProps => ({
    row,
    search: medicineQuery,
    searchResults: medicineResults,
    hasSearched: hasSearchedMedicines,
    isSearching: isSearchingMedicines,
    searchError: medicineSearchError,
    selectedMedicineId,
    selectedMedicine,
    isLoadingMedicine,
    medicineDetailError,
    selectedCatalogUnitName,
    isConfirming: isConfirmingMapping,
    confirmError: mappingConfirmError,
    onSearch: (query) => void searchActiveMedicines(query, row),
    onSearchQueryChange: changeMedicineQuery,
    onSelectMedicine: (medicineId) => void chooseMedicine(medicineId, row),
    onSelectCatalogUnit: setSelectedCatalogUnitName,
    onConfirm: () => void confirmRowMapping(),
    onClose: closeMappingEditor,
    onOpenCatalogue: () => navigateTo('/medicines'),
  });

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

          {preview && preview.id === selectedImportId && (
            <PublicationReview
              key={preview.id}
              importId={preview.id}
              onPublished={() => {
                const query = previewQueryRef.current;
                if (activeImportIdRef.current === preview.id) {
                  void loadPreview(preview.id, query.page, query.limit, query.statusFilter);
                }
              }}
            />
          )}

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

          {showMappingNotice && mappingNotice && (
            <div
              role={mappingNotice.kind === 'error' ? 'alert' : 'status'}
              className={`rounded-control border px-4 py-3 text-sm ${mappingNotice.kind === 'error' ? 'border-danger bg-danger-soft text-danger-ink' : 'border-line-input bg-selected text-ink'}`}
            >
              <p className="font-semibold">{mappingNotice.message}</p>
              {mappingNotice.kind === 'error' && statusFilter && (
                <button
                  type="button"
                  onClick={() => { setStatusFilter(''); setPage(1); }}
                  className="mt-2 min-h-9 rounded-control border border-danger px-3 font-semibold hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
                >
                  Tampilkan semua status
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
                    <option value="READY_TO_PUBLISH">Siap terbit</option>
                    <option value="MAPPING_REVIEW_REQUIRED">Periksa ulang padanan</option>
                    <option value="VALID_UNMAPPED">Menunggu pemetaan</option>
                    <option value="INVALID">Perlu diperbaiki</option>
                  </select>
                </label>
              </div>

              <dl className="grid gap-4 border-b border-line pb-4 sm:grid-cols-2 lg:grid-cols-5">
                <div>
                  <dt className="text-xs font-medium text-ink-muted">Jumlah baris</dt>
                  <dd className="mt-1 text-lg font-semibold tabular-nums text-ink">{formatNumberId(preview.summary.totalRows)}</dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-ink-muted">Menunggu pemetaan</dt>
                  <dd className="mt-1 text-lg font-semibold tabular-nums text-ink">{formatNumberId(preview.summary.validUnmappedRows)}</dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-ink-muted">Perlu tinjau padanan</dt>
                  <dd className="mt-1 text-lg font-semibold tabular-nums text-ink">{formatNumberId(preview.summary.mappingReviewRequiredRows)}</dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-ink-muted">Siap terbit</dt>
                  <dd className="mt-1 text-lg font-semibold tabular-nums text-ink">{formatNumberId(preview.summary.readyToPublishRows)}</dd>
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
                    {preview.rows.map((row) => (
                      <CompactPreviewRow
                        key={row.id}
                        row={row}
                        isMappingOpen={mappingRowId === row.id}
                        onOpenMapping={() => mappingRowId === row.id ? closeMappingEditor() : openMappingEditor(row)}
                        mappingEditor={mappingRowId === row.id ? <MappingEditor {...editorPropsForRow(row)} /> : null}
                      />
                    ))}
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
                          <th scope="col" className="whitespace-nowrap px-3 py-3 font-semibold">Padanan obat</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line text-ink">
                        {preview.rows.map((row) => (
                          <PreviewRow
                            key={row.id}
                            row={row}
                            isMappingOpen={mappingRowId === row.id}
                            onOpenMapping={() => mappingRowId === row.id ? closeMappingEditor() : openMappingEditor(row)}
                            mappingEditor={mappingRowId === row.id ? <MappingEditor {...editorPropsForRow(row)} /> : null}
                          />
                        ))}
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

interface MappingEditorProps {
  row: MarketplaceOfferImportRowDto;
  search: string;
  searchResults: MedicineSummaryDto[];
  hasSearched: boolean;
  isSearching: boolean;
  searchError: string;
  selectedMedicineId: string;
  selectedMedicine: MedicineSummaryDto | null;
  isLoadingMedicine: boolean;
  medicineDetailError: string;
  selectedCatalogUnitName: string;
  isConfirming: boolean;
  confirmError: string;
  onSearch: (query: string) => void;
  onSearchQueryChange: (query: string) => void;
  onSelectMedicine: (medicineId: string) => void;
  onSelectCatalogUnit: (unitName: string) => void;
  onConfirm: () => void;
  onClose: () => void;
  onOpenCatalogue: () => void;
}

function RowStatusSummary({ row }: { row: MarketplaceOfferImportRowDto }) {
  if (row.publishedOfferVersionId) {
    return <p className="mt-2 max-w-52 break-all whitespace-normal text-xs text-ink-soft">Versi {row.publishedOfferVersionId}</p>;
  }

  if (row.status === 'MAPPING_REVIEW_REQUIRED') {
    return (
      <div className="mt-2 max-w-[32rem] space-y-1 whitespace-normal text-xs leading-relaxed text-warn-ink">
        <p>{mappingReviewText(row)}</p>
        {row.mappingReviewReason === 'PACKAGE_CHANGED' && row.previousPackage && row.values && (
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1 pt-1 tabular-nums">
            <div>
              <dt className="font-semibold">Isi pada file</dt>
              <dd>{row.values.packageLabel} · {formatNumberId(row.values.unitsPerPack)} {row.previousPackage.baseUnit}</dd>
            </div>
            <div>
              <dt className="font-semibold">Padanan terakhir</dt>
              <dd>{row.previousPackage.packageLabel} · {formatNumberId(row.previousPackage.unitsPerPack)} {row.previousPackage.baseUnit}</dd>
            </div>
          </dl>
        )}
      </div>
    );
  }

  if (row.status === 'READY_TO_PUBLISH' && row.mapping) {
    return (
      <p className="mt-2 max-w-[32rem] whitespace-normal text-xs leading-relaxed text-ink-soft">
        {row.mapping.medicineName} ({row.mapping.medicineSku}) · {row.mapping.catalogUnitName} berisi {formatNumberId(row.mapping.multiplierToBase)} {row.mapping.baseUnit} · revisi {formatNumberId(row.mapping.confirmedMappingRevision)}
      </p>
    );
  }

  return null;
}

function MappingEditor({
  row,
  search,
  searchResults,
  hasSearched,
  isSearching,
  searchError,
  selectedMedicineId,
  selectedMedicine,
  isLoadingMedicine,
  medicineDetailError,
  selectedCatalogUnitName,
  isConfirming,
  confirmError,
  onSearch,
  onSearchQueryChange,
  onSelectMedicine,
  onSelectCatalogUnit,
  onConfirm,
  onClose,
  onOpenCatalogue,
}: MappingEditorProps) {
  if (!row.values) return null;

  const requiredPackSize = row.values.unitsPerPack;
  const matchingConversions = selectedMedicine?.uomConversions.filter(
    (unit) => unit.multiplierToBase === requiredPackSize,
  ) ?? [];
  const selectedConversion = selectedMedicine?.uomConversions.find(
    (unit) => normalizeUnitName(unit.unitName) === normalizeUnitName(selectedCatalogUnitName) && unit.multiplierToBase === requiredPackSize,
  );
  const baseUnitPrice = selectedMedicine?.uomConversions.find(
    (unit) => unit.multiplierToBase === 1,
  )?.sellingPriceRegular;
  const supplierPricePerBaseUnit = row.values.pricePerPack / requiredPackSize;
  const priceDifference = baseUnitPrice === undefined ? null : baseUnitPrice - supplierPricePerBaseUnit;
  const medicineLabel = `obat aktif untuk baris ${formatNumberId(row.sourceLine)} SKU ${row.values.supplierSku}`;

  return (
    <section aria-label={`Pemetaan baris ${formatNumberId(row.sourceLine)}`} className="space-y-4 border-t border-line bg-sunken/40 px-4 py-4 sm:px-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-ink">Pemetaan baris {formatNumberId(row.sourceLine)}</h3>
          <p className="mt-1 max-w-[72ch] break-words text-sm text-ink-soft">
            {row.values.productName} · SKU PBF {row.values.supplierSku} · {row.values.packageLabel} berisi {formatNumberId(requiredPackSize)} unit
          </p>
        </div>
        <button type="button" onClick={onClose} className="min-h-9 rounded-control border border-line-input bg-surface px-3 text-sm font-semibold text-ink hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action">
          Tutup pemetaan
        </button>
      </div>

      <form onSubmit={(event) => { event.preventDefault(); onSearch(search); }} className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
        <label className="flex min-w-0 flex-col gap-1.5 text-sm font-medium text-ink">
          Cari obat aktif
          <input
            aria-label={`Cari ${medicineLabel}`}
            value={search}
            onChange={(event) => onSearchQueryChange(event.target.value)}
            placeholder="Nama obat atau SKU RHS"
            className="min-h-11 w-full rounded-control border border-line-input bg-surface px-3 text-sm text-ink placeholder:text-ink-muted focus:border-action focus:outline-none focus-visible:ring-2 focus-visible:ring-action"
          />
        </label>
        <button type="submit" disabled={isSearching} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-control border border-line-input bg-surface px-4 text-sm font-semibold text-ink hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action disabled:cursor-wait disabled:text-ink-muted">
          {isSearching ? <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" /> : <Search aria-hidden="true" className="h-4 w-4" />}
          {isSearching ? 'Mencari obat...' : 'Cari obat aktif'}
        </button>
      </form>

      {searchError && <p role="alert" className="text-sm text-danger-ink">{searchError}</p>}
      {hasSearched && !searchError && !isSearching && searchResults.length === 0 && (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <p role="status" className="text-ink-soft">
            Obat aktif tidak ditemukan untuk pencarian ini. Ubah nama atau SKU, lalu cari kembali.
          </p>
          <button type="button" onClick={onOpenCatalogue} className="min-h-9 rounded-control border border-line-input bg-surface px-3 font-semibold text-ink hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action">
            Buka Katalog Obat
          </button>
        </div>
      )}
      {searchResults.length > 0 && (
        <label className="flex max-w-3xl flex-col gap-1.5 text-sm font-medium text-ink">
          Pilih obat RHS
          <select
            value={selectedMedicineId}
            onChange={(event) => onSelectMedicine(event.target.value)}
            className="min-h-11 w-full rounded-control border border-line-input bg-surface px-3 text-sm text-ink focus:border-action focus:outline-none focus-visible:ring-2 focus-visible:ring-action"
          >
            <option value="">Pilih obat aktif</option>
            {searchResults.map((medicine) => (
              <option key={medicine.id} value={medicine.id}>
                {medicine.name} · {medicine.sku} · {medicine.baseUnit}
              </option>
            ))}
          </select>
        </label>
      )}

      {isLoadingMedicine && (
        <p role="status" className="flex items-center gap-2 text-sm text-ink-soft">
          <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" /> Memuat konversi katalog...
        </p>
      )}
      {medicineDetailError && (
        <div role="alert" className="space-y-2 text-sm text-danger-ink">
          <p>{medicineDetailError}</p>
          {selectedMedicineId && (
            <button type="button" onClick={() => onSelectMedicine(selectedMedicineId)} className="min-h-9 rounded-control border border-danger px-3 font-semibold hover:bg-danger-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action">
              Muat ulang detail obat
            </button>
          )}
        </div>
      )}

      {selectedMedicine && !isLoadingMedicine && (
        <div className="space-y-4 border-t border-line pt-4">
          <div>
            <p className="font-semibold text-ink">{selectedMedicine.name} · {selectedMedicine.sku}</p>
            <p className="mt-1 text-sm text-ink-soft">Isi pada file: {formatNumberId(requiredPackSize)} {selectedMedicine.baseUnit} per {row.values.packageLabel}.</p>
          </div>

          <label className="flex max-w-3xl flex-col gap-1.5 text-sm font-medium text-ink">
            Konversi katalog
            <select
              value={selectedCatalogUnitName}
              onChange={(event) => onSelectCatalogUnit(event.target.value)}
              className="min-h-11 w-full rounded-control border border-line-input bg-surface px-3 text-sm text-ink focus:border-action focus:outline-none focus-visible:ring-2 focus-visible:ring-action"
            >
              <option value="">Pilih konversi {formatNumberId(requiredPackSize)} {selectedMedicine.baseUnit}</option>
              {selectedMedicine.uomConversions.map((unit, index) => (
                <option
                  key={`${unit.unitName}-${index}`}
                  value={unit.unitName}
                  disabled={unit.multiplierToBase !== requiredPackSize}
                >
                  {unit.unitName} · {formatNumberId(unit.multiplierToBase)} {selectedMedicine.baseUnit}{unit.multiplierToBase === requiredPackSize ? '' : ' · isi berbeda'}
                </option>
              ))}
            </select>
          </label>

          {matchingConversions.length === 0 ? (
            <div className="space-y-3 text-sm text-warn-ink">
              <p>
                Katalog {selectedMedicine.name} belum memiliki konversi {formatNumberId(requiredPackSize)} {selectedMedicine.baseUnit}. Konversi yang berbeda tidak dapat dikonfirmasi untuk baris ini.
              </p>
              <p className="max-w-[72ch] text-ink-soft">
                Tambahkan konversi yang sesuai di Katalog Obat. Setelah itu, gunakan tombol Kembali pada browser untuk membuka impor dan baris {formatNumberId(row.sourceLine)} ini lagi.
              </p>
              <button type="button" onClick={onOpenCatalogue} className="min-h-10 rounded-control border border-line-input bg-surface px-3.5 text-sm font-semibold text-ink hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action">
                Buka Katalog Obat
              </button>
            </div>
          ) : (
            <p className="text-sm text-ink-soft">
              Konfirmasi hanya tersedia untuk faktor {formatNumberId(requiredPackSize)} {selectedMedicine.baseUnit}, sama dengan isi pada file PBF.
            </p>
          )}

          <div className="max-w-3xl border-t border-line pt-4">
            <h4 className="text-sm font-semibold text-ink">Perbandingan harga per satuan dasar</h4>
            <dl className="mt-2 grid gap-3 sm:grid-cols-2">
              <div>
                <dt className="text-xs font-medium text-ink-muted">Harga PBF per {selectedMedicine.baseUnit}</dt>
                <dd className="mt-1 font-semibold tabular-nums text-ink">{formatRupiahCost(supplierPricePerBaseUnit)}</dd>
                <dd className="text-xs text-ink-soft">{formatRupiah(row.values.pricePerPack)} ÷ {formatNumberId(requiredPackSize)} unit per kemasan</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-ink-muted">Harga jual reguler RHS per {selectedMedicine.baseUnit}</dt>
                <dd className="mt-1 font-semibold tabular-nums text-ink">
                  {baseUnitPrice === undefined ? 'Belum tersedia di katalog' : formatRupiah(baseUnitPrice)}
                </dd>
                {priceDifference !== null && (
                  <dd className="text-xs text-ink-soft">
                    {priceDifference === 0
                      ? 'Sama dengan harga PBF per satuan dasar.'
                      : `${formatRupiahCost(Math.abs(priceDifference))} ${priceDifference > 0 ? 'di atas' : 'di bawah'} harga PBF per satuan dasar.`}
                  </dd>
                )}
              </div>
            </dl>
          </div>
        </div>
      )}

      {confirmError && <p role="alert" className="text-sm text-danger-ink">{confirmError}</p>}
      <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
        <button
          type="button"
          onClick={onConfirm}
          disabled={!selectedConversion || isLoadingMedicine || isConfirming}
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-control bg-action px-4 py-2 text-sm font-semibold text-nav-ink hover:bg-action-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:bg-sunken disabled:text-ink-muted"
        >
          {isConfirming && <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" />}
          {isConfirming ? 'Menyimpan padanan...' : `Konfirmasi padanan baris ${formatNumberId(row.sourceLine)}`}
        </button>
        <p className="text-xs text-ink-soft">Pilihan obat dan konversi belum tersimpan sampai Anda mengonfirmasi.</p>
      </div>
    </section>
  );
}

interface PreviewRowProps {
  row: MarketplaceOfferImportRowDto;
  isMappingOpen: boolean;
  onOpenMapping: () => void;
  mappingEditor: React.ReactNode;
}

function PreviewRow({ row, isMappingOpen, onOpenMapping, mappingEditor }: PreviewRowProps) {
  return (
    <>
      <tr className="align-top">
        <td className="whitespace-nowrap px-3 py-3">
          <span className={`inline-flex rounded-full border px-2.5 py-1 text-xs font-semibold ${statusClass(row.status)}`}>
            {row.publishedOfferVersionId ? 'Sudah terbit' : statusText(row.status)}
          </span>
          <RowStatusSummary row={row} />
          {rowNeedsMapping(row) && (
            <button
              type="button"
              aria-expanded={isMappingOpen}
              onClick={onOpenMapping}
              className="mt-3 min-h-9 rounded-control border border-line-input bg-surface px-3 text-left text-xs font-semibold text-ink hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
            >
              {isMappingOpen ? 'Tutup pemetaan' : row.status === 'MAPPING_REVIEW_REQUIRED' ? 'Tinjau padanan' : 'Pilih padanan'}
            </button>
          )}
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
        <td className="min-w-56 px-3 py-3">
          {row.mapping ? (
            <span className="text-xs text-ink-soft">{row.mapping.medicineName} · {row.mapping.catalogUnitName}</span>
          ) : row.values ? (
            <span className="text-xs text-ink-muted">Padanan belum dikonfirmasi</span>
          ) : <span className="text-xs text-ink-muted">Tidak tersedia untuk baris invalid</span>}
        </td>
      </tr>
      {isMappingOpen && (
        <tr>
          <td colSpan={14} className="p-0">{mappingEditor}</td>
        </tr>
      )}
    </>
  );
}

interface CompactPreviewRowProps {
  row: MarketplaceOfferImportRowDto;
  isMappingOpen: boolean;
  onOpenMapping: () => void;
  mappingEditor: React.ReactNode;
}

function CompactPreviewRow({ row, isMappingOpen, onOpenMapping, mappingEditor }: CompactPreviewRowProps) {
  return (
    <article className="space-y-3 px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={`inline-flex rounded-full border px-2.5 py-1 text-xs font-semibold ${statusClass(row.status)}`}>
          {row.publishedOfferVersionId ? 'Sudah terbit' : statusText(row.status)}
        </span>
        <span className="text-xs tabular-nums text-ink-muted">Baris {formatNumberId(row.sourceLine)}</span>
      </div>
      <p className="break-words text-sm font-semibold text-ink">{rowCellText(row, 'product_name')}</p>
      <RowStatusSummary row={row} />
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
      {rowNeedsMapping(row) && !isMappingOpen && (
        <div className="space-y-3 border-t border-line pt-3">
          <button
            type="button"
            aria-expanded={isMappingOpen}
            onClick={onOpenMapping}
            className="min-h-10 w-full rounded-control border border-line-input bg-surface px-3 text-sm font-semibold text-ink hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
          >
            {row.status === 'MAPPING_REVIEW_REQUIRED' ? 'Tinjau dan pilih padanan' : 'Pilih obat dan kemasan'}
          </button>
        </div>
      )}
      {isMappingOpen && mappingEditor}
      {row.mapping && row.status === 'READY_TO_PUBLISH' && (
        <p className="border-t border-line pt-3 text-sm text-ink-soft">
          Padanan: {row.mapping.medicineName} ({row.mapping.medicineSku}) · {row.mapping.catalogUnitName} berisi {formatNumberId(row.mapping.multiplierToBase)} {row.mapping.baseUnit}.
        </p>
      )}
    </article>
  );
}

const publicationDecisionLabels: Record<MarketplacePublicationDecision, string> = {
  NEW: 'Baru',
  UPDATE: 'Menjadi harga terkini',
  HISTORY_ONLY: 'Riwayat saja',
  UNCHANGED: 'Tidak berubah',
  BLOCKED: 'Belum siap',
  ALREADY_PUBLISHED: 'Sudah terbit',
};

function publicationCanBeSelected(row: MarketplacePublicationReviewRowDto): boolean {
  return row.decision === 'NEW' || row.decision === 'UPDATE' || row.decision === 'HISTORY_ONLY';
}

function publicationIssueMessages(error: unknown): string[] {
  if (!(error instanceof ApiError) || !error.details || typeof error.details !== 'object') return [];
  const { issues } = error.details as { issues?: unknown };
  if (!Array.isArray(issues)) return [];
  return issues.flatMap((issue) =>
    issue && typeof issue.message === 'string' ? [issue.message] : [],
  );
}

function PublicationReview({ importId, onPublished }: { importId: string; onPublished: () => void }) {
  const [worstCase] = useWorstCaseMode();
  const [review, setReview] = useState<MarketplacePublicationReviewDto | null>(null);
  const [selectedRows, setSelectedRows] = useState<Set<string>>(() => new Set());
  const [reviewError, setReviewError] = useState('');
  const [publishError, setPublishError] = useState<{ message: string; issues: string[] } | null>(null);
  const [loading, setLoading] = useState(!worstCase);
  const [publishing, setPublishing] = useState(false);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState<{
    idempotencyKey: string;
    request: PublishMarketplaceOfferImportRequestDto;
    fingerprint: string;
  } | null>(null);
  const pageSize = 25;

  useEffect(() => {
    if (worstCase) {
      setReview(null);
      setLoading(false);
      setReviewError('');
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setReviewError('');
    void marketplaceApi.publicationReview(importId, controller.signal)
      .then((nextReview) => {
        if (controller.signal.aborted) return;
        setReview(nextReview);
        setSelectedRows(new Set(nextReview.rows.filter(publicationCanBeSelected).map((row) => row.rowId)));
        setPage(1);
        setAttempt(null);
        setPublishError(null);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setReview(null);
          setReviewError(error instanceof Error
            ? error.message
            : 'Review publikasi gagal dimuat karena respons server tidak diterima. Periksa koneksi lalu muat ulang review.');
        }
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [importId, refreshVersion, worstCase]);

  const unpublishedRows = review?.rows.filter((row) => row.decision !== 'ALREADY_PUBLISHED') ?? [];
  const publishableRows = unpublishedRows.filter(publicationCanBeSelected);
  const pageCount = Math.max(1, Math.ceil((review?.rows.length ?? 0) / pageSize));
  const visibleRows = review?.rows.slice((page - 1) * pageSize, page * pageSize) ?? [];
  const selectedCount = publishableRows.filter((row) => selectedRows.has(row.rowId)).length;
  const excludedCount = unpublishedRows.length - selectedCount;

  function toggleRow(rowId: string, checked: boolean) {
    setSelectedRows((current) => {
      const next = new Set(current);
      if (checked) next.add(rowId);
      else next.delete(rowId);
      return next;
    });
    setAttempt(null);
    setPublishError(null);
  }

  async function publishSelected() {
    if (!review || publishing || worstCase) return;
    const publishRowIds = publishableRows.filter((row) => selectedRows.has(row.rowId)).map((row) => row.rowId);
    if (publishRowIds.length === 0) {
      setPublishError({
        message: 'Publikasi belum dikirim karena belum ada baris yang dipilih untuk terbit. Pilih setidaknya satu baris yang siap terbit.',
        issues: [],
      });
      return;
    }
    const publishedIds = new Set(publishRowIds);
    const requestBody: PublishMarketplaceOfferImportRequestDto = {
      reviewToken: review.reviewToken,
      publishRowIds,
      excludeRowIds: unpublishedRows.filter((row) => !publishedIds.has(row.rowId)).map((row) => row.rowId),
    };
    const fingerprint = JSON.stringify(requestBody);
    const currentAttempt = attempt?.fingerprint === fingerprint
      ? attempt
      : { idempotencyKey: globalThis.crypto.randomUUID(), request: requestBody, fingerprint };
    setAttempt(currentAttempt);
    setPublishing(true);
    setPublishError(null);
    try {
      await marketplaceApi.publishOfferImport(importId, currentAttempt.request, currentAttempt.idempotencyKey);
      setRefreshVersion((value) => value + 1);
      onPublished();
    } catch (error) {
      setPublishError({
        message: error instanceof ApiError
          ? error.message
          : 'Publikasi belum dapat dipastikan karena respons server terputus. Muat ulang review untuk memeriksa hasil sebelum mencoba kembali.',
        issues: publicationIssueMessages(error),
      });
      if (error instanceof ApiError && error.errorCode === 'PUBLICATION_REVIEW_STALE') {
        setRefreshVersion((value) => value + 1);
      }
    } finally {
      setPublishing(false);
    }
  }

  if (worstCase) {
    return (
      <section aria-labelledby="publication-review-heading" className="space-y-3 border-y border-line py-4">
        <h3 id="publication-review-heading" className="text-base font-semibold text-ink">Review publikasi</h3>
        <p className="text-sm text-warn-ink">Data simulasi hanya untuk pemeriksaan tampilan. Buka mode data normal untuk memuat review dan menerbitkan penawaran.</p>
      </section>
    );
  }

  return (
    <section aria-labelledby="publication-review-heading" className="space-y-4 border-y border-line py-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 id="publication-review-heading" className="text-base font-semibold text-ink">Review publikasi</h3>
          <p className="mt-1 max-w-[70ch] text-sm text-ink-soft">Pilih baris untuk terbit. Baris lain akan dikecualikan dan dapat ditinjau kembali setelah padanan diperbaiki.</p>
        </div>
        <button
          type="button"
          onClick={() => setRefreshVersion((value) => value + 1)}
          disabled={loading || publishing}
          className="inline-flex min-h-9 items-center gap-2 rounded-control border border-line-input bg-surface px-3 text-sm font-semibold text-ink hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action disabled:cursor-wait disabled:opacity-60"
        >
          <RefreshCw aria-hidden="true" className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          Muat ulang review
        </button>
      </div>

      {loading && <p role="status" className="py-3 text-sm text-ink-soft">Memeriksa padanan dan versi harga terkini…</p>}
      {reviewError && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 border-y border-danger py-3 text-sm text-danger-ink">
          <p>{reviewError} Periksa akses dan koneksi, lalu muat ulang review.</p>
          <button type="button" className="min-h-9 rounded-control border border-danger px-3 font-semibold hover:bg-danger-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action" onClick={() => setRefreshVersion((value) => value + 1)}>
            Coba muat review lagi
          </button>
        </div>
      )}

      {review && !loading && (
        <>
          <dl className="flex flex-wrap gap-x-6 gap-y-2 border-y border-line py-3 text-sm tabular-nums">
            <div><dt className="inline text-ink-soft">Siap terbit </dt><dd className="inline font-semibold text-ink">{formatNumberId(review.summary.publishableRows)}</dd></div>
            <div><dt className="inline text-ink-soft">Perlu dikecualikan </dt><dd className="inline font-semibold text-ink">{formatNumberId(review.summary.excludeRequiredRows)}</dd></div>
            <div><dt className="inline text-ink-soft">Sudah terbit </dt><dd className="inline font-semibold text-ink">{formatNumberId(review.summary.alreadyPublishedRows)}</dd></div>
          </dl>

          {review.latestPublication && (
            <div role="status" className="space-y-2 rounded-control border border-line-input bg-selected px-4 py-3 text-sm">
              <p className="font-semibold text-ink">Publikasi terakhir tersimpan · {formatDateId(review.latestPublication.publishedAt, { includeTime: true })} WIB</p>
              <ul className="space-y-1 text-ink-soft">
                {review.latestPublication.published.map((item) => (
                  <li key={item.offerVersionId} className="break-all">
                    Baris {formatNumberId(review.rows.find((row) => row.rowId === item.rowId)?.sourceLine ?? 0)} · versi {item.offerVersionId} · {item.effectAtPublication === 'CURRENT' ? 'harga terkini' : 'riwayat saja'}
                  </li>
                ))}
                {review.latestPublication.excludedRowIds.length > 0 && (
                  <li>{formatNumberId(review.latestPublication.excludedRowIds.length)} baris dikecualikan pada publikasi tersebut.</li>
                )}
              </ul>
            </div>
          )}

          {review.rows.length === 0 ? (
            <p className="py-4 text-sm text-ink-soft">Impor ini belum memiliki baris untuk ditinjau.</p>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-line text-xs text-ink-muted">
                      <th scope="col" className="px-2 py-2 font-semibold">Keputusan</th>
                      <th scope="col" className="px-2 py-2 font-semibold">Baris dan SKU PBF</th>
                      <th scope="col" className="px-2 py-2 font-semibold">Harga terkini</th>
                      <th scope="col" className="px-2 py-2 font-semibold">Usulan dari CSV</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {visibleRows.map((row) => (
                      <PublicationReviewRow
                        key={row.rowId}
                        row={row}
                        selected={selectedRows.has(row.rowId)}
                        disabled={publishing || !publicationCanBeSelected(row)}
                        onChange={(checked) => toggleRow(row.rowId, checked)}
                      />
                    ))}
                  </tbody>
                </table>
              </div>

              {pageCount > 1 && (
                <nav aria-label="Halaman review publikasi" className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
                  <p className="text-xs tabular-nums text-ink-soft">Baris {formatNumberId((page - 1) * pageSize + 1)}–{formatNumberId(Math.min(page * pageSize, review.rows.length))} dari {formatNumberId(review.rows.length)}</p>
                  <div className="flex items-center gap-2">
                    <button type="button" className="min-h-9 rounded-control border border-line-input px-3 text-sm font-semibold text-ink hover:bg-hover disabled:opacity-50" disabled={page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>Sebelumnya</button>
                    <span className="text-xs tabular-nums text-ink-soft">{formatNumberId(page)} / {formatNumberId(pageCount)}</span>
                    <button type="button" className="min-h-9 rounded-control border border-line-input px-3 text-sm font-semibold text-ink hover:bg-hover disabled:opacity-50" disabled={page >= pageCount} onClick={() => setPage((value) => Math.min(pageCount, value + 1))}>Berikutnya</button>
                  </div>
                </nav>
              )}

              <div className="flex flex-wrap items-center justify-between gap-4 border-t border-line pt-4">
                <p className="text-sm text-ink-soft">
                  {formatNumberId(selectedCount)} baris akan terbit · {formatNumberId(excludedCount)} baris akan dikecualikan
                </p>
                <button
                  type="button"
                  onClick={() => void publishSelected()}
                  disabled={loading || publishing || selectedCount === 0}
                  className="inline-flex min-h-11 items-center justify-center gap-2 rounded-control bg-action px-4 py-2 text-sm font-semibold text-nav-ink hover:bg-action-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:bg-sunken disabled:text-ink-muted"
                >
                  {publishing && <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" />}
                  {publishing ? 'Menerbitkan penawaran…' : `Terbitkan ${formatNumberId(selectedCount)} penawaran`}
                </button>
              </div>
              {publishError && (
                <div role="alert" className="space-y-2 border-t border-danger pt-3 text-sm text-danger-ink">
                  <p className="font-semibold">{publishError.message}</p>
                  {publishError.issues.length > 0 && (
                    <ul className="list-disc space-y-1 pl-5">
                      {publishError.issues.map((message, index) => <li key={`${index}-${message}`}>{message}</li>)}
                    </ul>
                  )}
                  <p>Periksa baris yang disebutkan. Jika koneksi terputus, muat ulang review untuk memastikan apakah publikasi sudah tersimpan.</p>
                </div>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}

function PublicationReviewRow({ row, selected, disabled, onChange }: {
  row: MarketplacePublicationReviewRowDto;
  selected: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  const decisionClass = row.decision === 'BLOCKED' ? 'text-danger-ink' :
    row.decision === 'HISTORY_ONLY' ? 'text-warn-ink' :
      row.decision === 'ALREADY_PUBLISHED' ? 'text-ink-soft' : 'text-ink';
  const offerFacts = (offer: MarketplacePublicationOfferFactsDto | null) => offer ? (
    <dl className="space-y-1 text-xs tabular-nums">
      <div><dt className="inline text-ink-soft">Harga </dt><dd className="inline font-semibold text-ink">{formatRupiah(offer.pricePerPack)}</dd></div>
      <div><dt className="inline text-ink-soft">Kemasan </dt><dd className="inline text-ink">{formatNumberId(offer.unitsPerPack)} unit / {offer.packageLabel}</dd></div>
      <div><dt className="inline text-ink-soft">Observasi </dt><dd className="inline text-ink">{formatDateId(offer.observedAt, { includeTime: true })}</dd></div>
    </dl>
  ) : <span className="text-xs text-ink-muted">Belum ada versi terbit</span>;

  return (
    <tr className="align-top">
      <td className="min-w-40 px-2 py-3">
        <span className={`font-semibold ${decisionClass}`}>{publicationDecisionLabels[row.decision]}</span>
        {row.reason && <p className="mt-1 max-w-48 text-xs leading-relaxed text-ink-soft">{row.reason === 'INVALID_CSV_ROW' ? 'Data CSV perlu diperbaiki.' : row.reason === 'SUPPLIER_INACTIVE' ? 'PBF berstatus nonaktif.' : row.reason === 'MAPPING_REVIEW_REQUIRED' ? 'Padanan obat atau kemasan perlu diperiksa.' : 'Pilih padanan obat sebelum menerbitkan.'}</p>}
        {publicationCanBeSelected(row) && (
          <label className="mt-2 flex items-start gap-2 text-xs font-medium text-ink">
            <input type="checkbox" checked={selected} disabled={disabled} onChange={(event) => onChange(event.target.checked)} className="mt-0.5 h-4 w-4 accent-action focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action" />
            Terbitkan baris
          </label>
        )}
      </td>
      <td className="max-w-56 break-words px-2 py-3 text-xs">
        <span className="text-ink-soft">Baris {formatNumberId(row.sourceLine)}</span>
        <p className="mt-1 break-all font-semibold text-ink">{row.supplierSku ?? 'SKU tidak tersedia'}</p>
        {row.publishedOfferVersionId && <p className="mt-1 break-all text-ink-soft">Versi {row.publishedOfferVersionId}</p>}
      </td>
      <td className="px-2 py-3">{offerFacts(row.currentOffer)}</td>
      <td className="px-2 py-3">{offerFacts(row.proposedOffer)}</td>
    </tr>
  );
}

export default MarketplaceImportPage;
