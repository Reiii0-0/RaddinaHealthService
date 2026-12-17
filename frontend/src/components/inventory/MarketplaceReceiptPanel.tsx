import { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import type {
  CreateMarketplaceReceiptRequestDto,
  CreateMarketplaceReceiptResponseDto,
  MarketplacePurchaseOrderReceiptContextDto,
} from '@shared/api-contracts';
import { ApiError, invoicesApi } from '@/lib/api-client';
import { addJakartaDaysIso, formatDateId, formatNumberId, formatRupiah, getJakartaTodayIso } from '@/lib/formatters';

interface ReceiptDraftLine {
  rowId: string;
  purchaseOrderItemId: string;
  batchNumber: string;
  expiryDate: string;
  qtyInUom: string;
  purchasePricePerUom: string;
}

interface MarketplaceReceiptPanelProps {
  purchaseOrderId: string;
  onClose: () => void;
  onSaved: () => void;
}

interface PendingReceiptAttempt {
  idempotencyKey: string;
  payload: CreateMarketplaceReceiptRequestDto;
}

function pendingReceiptStorageKey(purchaseOrderId: string): string {
  return `rhs:marketplace-receipt:${purchaseOrderId.toLowerCase()}`;
}

function readPendingReceiptAttempt(purchaseOrderId: string): PendingReceiptAttempt | null {
  if (typeof window === 'undefined') return null;
  const storageKey = pendingReceiptStorageKey(purchaseOrderId);
  try {
    const raw = window.sessionStorage.getItem(storageKey);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<PendingReceiptAttempt>;
    const payload = value.payload;
    const validPayload = Boolean(
      payload && typeof payload.invoiceNumber === 'string' &&
      typeof payload.invoiceDate === 'string' && typeof payload.dueDate === 'string' &&
      Array.isArray(payload.items) && payload.items.length > 0 && payload.items.every((item) =>
        typeof item.purchaseOrderItemId === 'string' && typeof item.batchNumber === 'string' &&
        typeof item.expiryDate === 'string' && Number.isSafeInteger(item.qtyInUom) &&
        Number.isSafeInteger(item.purchasePricePerUom),
      ),
    );
    if (typeof value.idempotencyKey === 'string' && /^[!-~]{1,128}$/u.test(value.idempotencyKey) && validPayload) {
      return { idempotencyKey: value.idempotencyKey, payload: payload as CreateMarketplaceReceiptRequestDto };
    }
    window.sessionStorage.removeItem(storageKey);
  } catch {
    return null;
  }
  return null;
}

function savePendingReceiptAttempt(purchaseOrderId: string, attempt: PendingReceiptAttempt): void {
  window.sessionStorage.setItem(pendingReceiptStorageKey(purchaseOrderId), JSON.stringify(attempt));
}

function clearPendingReceiptAttempt(purchaseOrderId: string, expectedIdempotencyKey?: string): void {
  try {
    const storageKey = pendingReceiptStorageKey(purchaseOrderId);
    if (expectedIdempotencyKey) {
      const raw = window.sessionStorage.getItem(storageKey);
      if (!raw) return;
      const current = JSON.parse(raw) as Partial<PendingReceiptAttempt>;
      if (current.idempotencyKey !== expectedIdempotencyKey) return;
    }
    window.sessionStorage.removeItem(storageKey);
  } catch {
    return;
  }
}

function isMarketplaceReceiptResponse(
  value: unknown,
  context: MarketplacePurchaseOrderReceiptContextDto,
  attempt: PendingReceiptAttempt,
): value is CreateMarketplaceReceiptResponseDto {
  if (!value || typeof value !== 'object') return false;
  const result = value as Partial<CreateMarketplaceReceiptResponseDto>;
  const invoice = result.invoice;
  const purchaseOrderProgress = result.progressAtPosting?.purchaseOrder;
  const requestProgress = result.progressAtPosting?.request;
  if (typeof result.replayed !== 'boolean' || !invoice ||
    typeof invoice.id !== 'string' || typeof invoice.invoiceNumber !== 'string' ||
    typeof invoice.purchaseOrderId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(invoice.id) ||
    invoice.invoiceNumber !== attempt.payload.invoiceNumber.trim() ||
    invoice.purchaseOrderId.toLowerCase() !== context.purchaseOrderId.toLowerCase() ||
    !Number.isSafeInteger(invoice.totalAmount) || invoice.totalAmount < 0 || !Array.isArray(invoice.items)) return false;

  const expectedLines = new Map<string, { qtyInUom: number; purchasePricePerUom: number }>();
  const receivedBaseByOrderItem = new Map<string, number>();
  for (const item of attempt.payload.items) {
    const key = `${item.purchaseOrderItemId.toLowerCase()}\u0000${item.batchNumber.trim()}`;
    const current = expectedLines.get(key);
    expectedLines.set(key, {
      qtyInUom: (current?.qtyInUom ?? 0) + item.qtyInUom,
      purchasePricePerUom: item.purchasePricePerUom,
    });
    const orderItemId = item.purchaseOrderItemId.toLowerCase();
    const contextItem = context.items.find((contextLine) => contextLine.purchaseOrderItemId.toLowerCase() === orderItemId);
    if (!contextItem) return false;
    receivedBaseByOrderItem.set(orderItemId,
      (receivedBaseByOrderItem.get(orderItemId) ?? 0) + item.qtyInUom * contextItem.multiplierToBase);
  }
  const contextItemsById = new Map(context.items.map((item) => [
    item.purchaseOrderItemId.toLowerCase(), item,
  ]));
  if (invoice.items.length !== expectedLines.size) return false;
  const actualLines = new Set<string>();
  let calculatedTotal = 0;
  for (const item of invoice.items) {
    if (!item || typeof item.purchaseOrderItemId !== 'string' || typeof item.batchNumber !== 'string') return false;
    const lineKey = `${item.purchaseOrderItemId.toLowerCase()}\u0000${item.batchNumber}`;
    const expected = expectedLines.get(lineKey);
    if (!expected || actualLines.has(lineKey) || item.qtyInUom !== expected.qtyInUom ||
      item.purchasePricePerUom !== expected.purchasePricePerUom ||
      !Number.isSafeInteger(item.qtyInUom) || item.qtyInUom < 1 ||
      !Number.isSafeInteger(item.multiplierToBase) || item.multiplierToBase < 1 ||
      item.multiplierToBase !== contextItemsById.get(item.purchaseOrderItemId.toLowerCase())?.multiplierToBase ||
      !Number.isSafeInteger(item.purchasePricePerUom) || item.purchasePricePerUom < 0 ||
      item.receivedBaseQty !== item.qtyInUom * item.multiplierToBase) return false;
    actualLines.add(lineKey);
    calculatedTotal += item.qtyInUom * item.purchasePricePerUom;
  }
  if (calculatedTotal !== invoice.totalAmount || !Number.isSafeInteger(calculatedTotal)) return false;

  const contextItemIds = new Set(contextItemsById.keys());
  if (!purchaseOrderProgress || typeof purchaseOrderProgress.purchaseOrderId !== 'string' ||
    typeof purchaseOrderProgress.receiptStatus !== 'string' ||
    purchaseOrderProgress.purchaseOrderId.toLowerCase() !== context.purchaseOrderId.toLowerCase() ||
    !['NOT_RECEIVED', 'PARTIALLY_RECEIVED', 'COMPLETE'].includes(purchaseOrderProgress.receiptStatus) ||
    !Array.isArray(purchaseOrderProgress.items) || purchaseOrderProgress.items.length !== contextItemIds.size ||
    !requestProgress || requestProgress.requestId !== context.requestId ||
    !Array.isArray(requestProgress.requirements) || requestProgress.requirements.length === 0) return false;
  const progressItemIds = new Set<string>();
  let anyReceived = false;
  let allReceived = true;
  for (const item of purchaseOrderProgress.items) {
    if (!item || typeof item.purchaseOrderItemId !== 'string') return false;
    const itemId = item.purchaseOrderItemId.toLowerCase();
    if (!contextItemIds.has(itemId) || progressItemIds.has(itemId) ||
      !Number.isSafeInteger(item.orderedBaseQty) || !Number.isSafeInteger(item.receivedBaseQty) ||
      !Number.isSafeInteger(item.remainingBaseQty) || item.orderedBaseQty < 1 ||
      item.orderedBaseQty !== contextItemsById.get(itemId)?.orderedBaseQty ||
      item.receivedBaseQty < 0 || item.remainingBaseQty < 0 ||
      item.receivedBaseQty + item.remainingBaseQty !== item.orderedBaseQty) return false;
    if (item.receivedBaseQty < (receivedBaseByOrderItem.get(itemId) ?? 0)) return false;
    anyReceived ||= item.receivedBaseQty > 0;
    allReceived &&= item.remainingBaseQty === 0;
    progressItemIds.add(itemId);
  }
  const expectedReceiptStatus = allReceived ? 'COMPLETE' : anyReceived ? 'PARTIALLY_RECEIVED' : 'NOT_RECEIVED';
  if (purchaseOrderProgress.receiptStatus !== expectedReceiptStatus) return false;

  const receivedBaseByMedicine = new Map<string, number>();
  for (const [orderItemId, receivedBaseQty] of receivedBaseByOrderItem) {
    const medicineId = contextItemsById.get(orderItemId)?.medicineId.toLowerCase();
    if (!medicineId) return false;
    receivedBaseByMedicine.set(medicineId, (receivedBaseByMedicine.get(medicineId) ?? 0) + receivedBaseQty);
  }
  const requirementIds = new Set<string>();
  return requestProgress.requirements.every((requirement) => {
    if (!requirement || typeof requirement.medicineId !== 'string' || typeof requirement.baseUnit !== 'string') return false;
    const medicineId = requirement.medicineId.toLowerCase();
    if (requirementIds.has(medicineId) ||
      !Number.isSafeInteger(requirement.requestedBaseQty) || requirement.requestedBaseQty < 1 ||
      !Number.isSafeInteger(requirement.orderedBaseQty) || requirement.orderedBaseQty < 0 ||
      !Number.isSafeInteger(requirement.notOrderedBaseQty) || requirement.notOrderedBaseQty < 0 ||
      !Number.isSafeInteger(requirement.receivedBaseQty) || requirement.receivedBaseQty < 0 ||
      !Number.isSafeInteger(requirement.awaitingReceiptBaseQty) || requirement.awaitingReceiptBaseQty < 0 ||
      requirement.requestedBaseQty !== requirement.orderedBaseQty + requirement.notOrderedBaseQty ||
      requirement.orderedBaseQty !== requirement.receivedBaseQty + requirement.awaitingReceiptBaseQty ||
      requirement.receivedBaseQty < (receivedBaseByMedicine.get(medicineId) ?? 0)) return false;
    requirementIds.add(medicineId);
    return true;
  });
}

const SAFE_RECEIPT_REJECTIONS = new Set([
  'BAD_REQUEST',
  'INVOICE_NUMBER_ALREADY_USED',
  'NOT_FOUND',
  'RECEIPT_BATCH_CONFLICT',
  'RECEIPT_CATALOG_CHANGED',
  'RECEIPT_EXCEEDS_REMAINING',
  'RECEIPT_ITEM_NOT_IN_ORDER',
  'RECEIPT_NOT_MARKETPLACE_ORDER',
  'RECEIPT_SUPPLIER_MISMATCH',
]);

function newRowId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function createDraftLines(context: MarketplacePurchaseOrderReceiptContextDto): ReceiptDraftLine[] {
  return context.items.map((item) => ({
    rowId: newRowId(),
    purchaseOrderItemId: item.purchaseOrderItemId,
    batchNumber: '',
    expiryDate: '',
    qtyInUom: '',
    purchasePricePerUom: String(item.orderedPricePerUom),
  }));
}

export function MarketplaceReceiptPanel({
  purchaseOrderId,
  onClose,
  onSaved,
}: MarketplaceReceiptPanelProps) {
  const [context, setContext] = useState<MarketplacePurchaseOrderReceiptContextDto | null>(null);
  const [recoveryAttempt, setRecoveryAttempt] = useState<PendingReceiptAttempt | null>(
    () => readPendingReceiptAttempt(purchaseOrderId),
  );
  const [draftLines, setDraftLines] = useState<ReceiptDraftLine[]>([]);
  const [invoiceNumber, setInvoiceNumber] = useState(() => recoveryAttempt?.payload.invoiceNumber ?? '');
  const [invoiceDate, setInvoiceDate] = useState(() => recoveryAttempt?.payload.invoiceDate ?? getJakartaTodayIso());
  const [dueDate, setDueDate] = useState(() => recoveryAttempt?.payload.dueDate ?? addJakartaDaysIso(30));
  const [notes, setNotes] = useState(() => recoveryAttempt?.payload.notes ?? '');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [submitError, setSubmitError] = useState('');
  const [needsFreshDraft, setNeedsFreshDraft] = useState(false);
  const [saved, setSaved] = useState<CreateMarketplaceReceiptResponseDto | null>(null);
  const idempotencyRef = useRef<string | null>(recoveryAttempt?.idempotencyKey ?? null);

  const loadContext = async (initialize: boolean) => {
    setLoading(true);
    setLoadError('');
    try {
      const fresh = await invoicesApi.marketplaceReceiptContext(purchaseOrderId);
      setContext(fresh);
      if (initialize) {
        const pending = readPendingReceiptAttempt(purchaseOrderId);
        if (pending) {
          setRecoveryAttempt(pending);
          idempotencyRef.current = pending.idempotencyKey;
          setInvoiceNumber(pending.payload.invoiceNumber);
          setInvoiceDate(pending.payload.invoiceDate);
          setDueDate(pending.payload.dueDate);
          setNotes(pending.payload.notes ?? '');
          setDraftLines(pending.payload.items.map((item) => ({
            rowId: newRowId(),
            purchaseOrderItemId: item.purchaseOrderItemId,
            batchNumber: item.batchNumber,
            expiryDate: item.expiryDate,
            qtyInUom: String(item.qtyInUom),
            purchasePricePerUom: String(item.purchasePricePerUom),
          })));
        } else {
          setRecoveryAttempt(null);
          idempotencyRef.current = null;
          setDraftLines(createDraftLines(fresh));
          setInvoiceNumber('');
          setInvoiceDate(getJakartaTodayIso());
          setDueDate(addJakartaDaysIso(30));
          setNotes('');
          setSubmitError('');
          setNeedsFreshDraft(false);
          setSaved(null);
        }
      }
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Konteks SP gagal dimuat. Periksa koneksi lalu coba lagi.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadContext(true);
  }, [purchaseOrderId]);

  const itemById = useMemo(
    () => new Map(context?.items.map((item) => [item.purchaseOrderItemId, item]) ?? []),
    [context],
  );
  const filledLines = draftLines.filter((line) => line.qtyInUom.trim() !== '');
  const estimatedTotal = filledLines.reduce(
    (sum, line) => sum + Number(line.qtyInUom || 0) * Number(line.purchasePricePerUom || 0),
    0,
  );
  const estimatedItems = [...new Set(filledLines.map((line) => line.purchaseOrderItemId))]
    .flatMap((purchaseOrderItemId) => {
      const orderItem = itemById.get(purchaseOrderItemId);
      if (!orderItem) return [];
      const qtyInUom = filledLines
        .filter((line) => line.purchaseOrderItemId === purchaseOrderItemId)
        .reduce((sum, line) => sum + Number(line.qtyInUom || 0), 0);
      return [{ orderItem, qtyInUom, baseQty: qtyInUom * orderItem.multiplierToBase }];
    });

  const updateLine = (rowId: string, updates: Partial<ReceiptDraftLine>) => {
    setDraftLines((current) => current.map((line) => line.rowId === rowId ? { ...line, ...updates } : line));
  };

  const addBatchLine = (source: ReceiptDraftLine) => {
    setDraftLines((current) => {
      const line = current.find((item) => item.rowId === source.rowId);
      if (!line) return current;
      const index = current.findIndex((item) => item.rowId === source.rowId);
      const next = {
        ...line,
        rowId: newRowId(),
        batchNumber: '',
        expiryDate: '',
        qtyInUom: '',
      };
      return [...current.slice(0, index + 1), next, ...current.slice(index + 1)];
    });
  };

  const startNextReceipt = async () => {
    clearPendingReceiptAttempt(purchaseOrderId, recoveryAttempt?.idempotencyKey);
    setSaved(null);
    setRecoveryAttempt(null);
    setInvoiceNumber('');
    setInvoiceDate(getJakartaTodayIso());
    setDueDate(addJakartaDaysIso(30));
    setNotes('');
    setSubmitError('');
    setNeedsFreshDraft(false);
    idempotencyRef.current = null;
    await loadContext(true);
  };

  const submitReceipt = async (event?: React.FormEvent<HTMLFormElement>) => {
    event?.preventDefault();
    if (!context || submitting || saved) return;
    setSubmitError('');
    setNeedsFreshDraft(false);
    if (recoveryAttempt) {
      await postReceiptAttempt(recoveryAttempt);
      return;
    }
    const errors: string[] = [];
    if (!invoiceNumber.trim()) errors.push('Isi nomor faktur PBF.');
    if (!invoiceDate || !dueDate || dueDate < invoiceDate) errors.push('Tanggal jatuh tempo harus sama atau sesudah tanggal faktur.');
    if (filledLines.length === 0) errors.push('Isi jumlah untuk minimal satu batch yang datang.');
    const totalsByOrderItem = new Map<string, number>();
    for (const line of draftLines) {
      const rawQty = line.qtyInUom.trim();
      if (!rawQty) continue;
      const orderItem = itemById.get(line.purchaseOrderItemId);
      const qty = Number(rawQty);
      const rawPrice = line.purchasePricePerUom.trim();
      const price = Number(rawPrice);
      if (!orderItem?.receivable) errors.push(`${orderItem?.medicineName ?? 'Obat'} tidak bisa diterima dari SP ini.`);
      if (!Number.isSafeInteger(qty) || qty < 1) errors.push(`Jumlah ${orderItem?.medicineName ?? 'baris batch'} harus berupa bilangan bulat minimal 1.`);
      if (!rawPrice || !Number.isSafeInteger(price) || price < 0) errors.push(`Harga ${orderItem?.medicineName ?? 'baris batch'} harus diisi dengan Rupiah bulat minimal Rp0.`);
      if (!line.batchNumber.trim()) errors.push(`Isi nomor batch untuk ${orderItem?.medicineName ?? 'obat'}.`);
      if (!line.expiryDate) errors.push(`Isi tanggal ED untuk ${orderItem?.medicineName ?? 'obat'}.`);
      totalsByOrderItem.set(line.purchaseOrderItemId, (totalsByOrderItem.get(line.purchaseOrderItemId) ?? 0) + qty);
    }
    for (const [orderItemId, requestedQty] of totalsByOrderItem) {
      const orderItem = itemById.get(orderItemId);
      if (orderItem && requestedQty > orderItem.remainingQtyInUom) {
        errors.push(`${orderItem.medicineName}: faktur berisi ${formatNumberId(requestedQty)} ${orderItem.uomUnitName}, sisa SP ${formatNumberId(orderItem.remainingQtyInUom)} ${orderItem.uomUnitName}. Segarkan sisa SP lalu koreksi jumlah.`);
      }
    }
    if (errors.length > 0) {
      setSubmitError(errors.join(' '));
      return;
    }
    const payload: CreateMarketplaceReceiptRequestDto = {
      invoiceNumber: invoiceNumber.trim(),
      invoiceDate,
      dueDate,
      notes: notes.trim() || undefined,
      items: filledLines.map((line) => ({
        purchaseOrderItemId: line.purchaseOrderItemId,
        batchNumber: line.batchNumber.trim(),
        expiryDate: line.expiryDate,
        qtyInUom: Number(line.qtyInUom),
        purchasePricePerUom: Number(line.purchasePricePerUom),
      })),
    };
    const attempt = { idempotencyKey: idempotencyRef.current ?? newRowId(), payload };
    try {
      savePendingReceiptAttempt(purchaseOrderId, attempt);
    } catch {
      setSubmitError('Faktur belum dikirim karena penyimpanan sesi menolak 1 kunci retry. Aktifkan penyimpanan sesi lalu kirim ulang faktur.');
      return;
    }
    idempotencyRef.current = attempt.idempotencyKey;
    setRecoveryAttempt(attempt);
    await postReceiptAttempt(attempt);
  };

  const postReceiptAttempt = async (attempt: PendingReceiptAttempt) => {
    const receiptContext = context;
    if (!receiptContext) {
      setSubmitError('Faktur belum dikirim karena konteks SP belum termuat. Segarkan SP untuk memuat sisa jumlah, lalu kirim faktur yang sama.');
      return;
    }
    setSubmitting(true);
    try {
      const result = await invoicesApi.createMarketplaceReceipt(
        purchaseOrderId,
        attempt.idempotencyKey,
        attempt.payload,
      );
      if (!isMarketplaceReceiptResponse(result, receiptContext, attempt)) {
        throw new Error('Jawaban penerimaan tidak cocok dengan data transaksi (HTTP 2xx berisi ID faktur, SP, baris, atau progres yang berbeda). Status penyimpanan belum dapat dipastikan; kunci retry dan isi faktur tetap tersimpan. Kirim ulang isi yang sama untuk memeriksa hasil tanpa menambah stok dua kali.');
      }
      clearPendingReceiptAttempt(purchaseOrderId, attempt.idempotencyKey);
      idempotencyRef.current = null;
      setRecoveryAttempt(null);
      setSaved(result);
      onSaved();
      await loadContext(false);
      toast.success(result.replayed
        ? `Faktur ${result.invoice.invoiceNumber} sudah tersimpan. Stok tidak ditambah ulang.`
        : `Faktur ${result.invoice.invoiceNumber} tersimpan. Stok bertambah ${formatNumberId(result.invoice.items.reduce((sum, item) => sum + item.receivedBaseQty, 0))} satuan dasar.`,
      { id: `marketplace-receipt-${purchaseOrderId}` });
    } catch (error) {
      if (error instanceof ApiError && SAFE_RECEIPT_REJECTIONS.has(error.errorCode)) {
        clearPendingReceiptAttempt(purchaseOrderId, attempt.idempotencyKey);
        idempotencyRef.current = null;
        setRecoveryAttempt(null);
      } else if (error instanceof ApiError && error.errorCode === 'IDEMPOTENCY_KEY_CONFLICT') {
        setNeedsFreshDraft(true);
        void loadContext(false);
      }
      setSubmitError(error instanceof Error
        ? error.message
        : 'Faktur gagal disimpan. Kunci retry dan isi faktur tetap tersedia; kirim ulang untuk memeriksa hasil tanpa menambah stok dua kali.');
    } finally {
      setSubmitting(false);
    }
  };

  const contextStatus = context?.receiptStatus === 'COMPLETE'
    ? 'SP lengkap'
    : context?.receiptStatus === 'PARTIALLY_RECEIVED'
      ? 'Penerimaan sebagian'
      : 'Belum diterima';

  return (
    <section className="space-y-5 border-y border-line py-5" aria-labelledby="marketplace-receipt-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="marketplace-receipt-title" className="text-lg font-semibold text-ink">
            {context ? `Terima faktur dari ${context.spNumber}` : 'Terima faktur dari SP marketplace'}
          </h2>
          <p className="mt-1 text-sm text-ink-soft">
            Faktur ini terhubung ke satu SP. Harga faktur dapat mengikuti nilai aktual pada dokumen PBF.
          </p>
        </div>
        <button type="button" onClick={onClose} className="inline-flex min-h-9 items-center gap-1.5 rounded-control border border-line-input px-3 text-sm font-semibold text-ink hover:bg-hover">
          <X className="h-4 w-4" /> Kembali ke faktur masuk
        </button>
      </div>

      {loading && (
        <div role="status" className="space-y-3 py-5">
          <div className="h-4 w-52 animate-pulse rounded bg-selected" />
          <div className="h-14 animate-pulse rounded bg-selected" />
          <span className="sr-only">Memuat konteks SP dan sisa barang</span>
        </div>
      )}
      {loadError && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-danger bg-danger-soft p-4 text-sm text-danger-ink">
          <p>{loadError}</p>
          <button type="button" onClick={() => void loadContext(true)} className="min-h-9 rounded-control border border-danger px-3 font-semibold">Muat ulang konteks SP</button>
        </div>
      )}

      {context && !loading && (
        <>
          <section className="space-y-3" aria-label="Ringkasan sisa SP">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
              <p className="font-semibold text-ink">{context.supplier.name} · {contextStatus}</p>
              <p className="text-sm tabular-nums text-ink-soft">{context.receipts.length} faktur tercatat</p>
            </div>
            <ul className="divide-y divide-line">
              {context.items.map((item) => (
                <li key={item.purchaseOrderItemId} className="flex flex-wrap justify-between gap-2 py-3 text-sm">
                  <span className="font-medium text-ink">{item.medicineName} <span className="text-ink-muted">({item.medicineSku})</span></span>
                  <span className="tabular-nums text-ink-soft">
                    {formatNumberId(item.receivedQtyInUom)} diterima dari {formatNumberId(item.orderedQtyInUom)} {item.uomUnitName} · sisa {formatNumberId(item.remainingQtyInUom)} {item.uomUnitName}
                  </span>
                  {item.blockedReason && context.receiptStatus !== 'COMPLETE' && <span className="basis-full text-xs text-danger-ink">{item.blockedReason}</span>}
                </li>
              ))}
            </ul>
          </section>

          {context.receipts.length > 0 && (
            <section className="space-y-2" aria-label="Riwayat faktur SP">
              <h3 className="text-sm font-semibold text-ink">Riwayat faktur SP</h3>
              <ul className="divide-y divide-line border-y border-line">
                {context.receipts.map((receipt) => (
                  <li key={receipt.invoiceId} className="flex flex-wrap justify-between gap-2 py-2 text-sm">
                    <span className="font-medium text-ink">{receipt.invoiceNumber} · {formatDateId(receipt.invoiceDate)}</span>
                    <span className="tabular-nums text-ink-soft">{formatRupiah(receipt.totalAmount)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {saved ? (
            <section className="space-y-4 rounded-control border border-line bg-selected p-4" aria-live="polite">
              <div className="flex items-start gap-3">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-action" />
                <div>
                  <h3 className="font-semibold text-ink">Faktur {saved.invoice.invoiceNumber} tersimpan</h3>
                  <p className="mt-1 text-sm text-ink-soft">
                    Saat disimpan: {saved.progressAtPosting.purchaseOrder.items.map((progress) => {
                      const orderItem = itemById.get(progress.purchaseOrderItemId);
                      const multiplier = orderItem?.multiplierToBase ?? 1;
                      return `${orderItem?.medicineName ?? 'Obat'} tersisa ${formatNumberId(progress.remainingBaseQty / multiplier)} ${orderItem?.uomUnitName ?? 'kemasan'}`;
                    }).join(' · ')}.
                    {saved.replayed ? ' Pengulangan ini mengembalikan faktur yang sama tanpa menambah stok.' : ' Stok, faktur, kartu stok, dan progres SP tersimpan dalam satu transaksi.'}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-3">
                {context.receiptStatus !== 'COMPLETE' && (
                  <button type="button" onClick={() => void startNextReceipt()} className="min-h-10 rounded-control border border-line-input bg-surface px-4 text-sm font-semibold text-ink hover:bg-hover">
                    Terima kiriman berikutnya
                  </button>
                )}
                <button type="button" onClick={onClose} className="min-h-10 rounded-control bg-action px-4 text-sm font-semibold text-nav-ink hover:bg-action-hover">
                  Kembali ke faktur masuk
                </button>
              </div>
            </section>
          ) : recoveryAttempt ? (
            <section className="space-y-4 border-y border-line py-4" aria-live="polite">
              <div>
                <h3 className="font-semibold text-ink">
                  {needsFreshDraft ? 'Kunci retry sudah terikat pada faktur lain' : 'Hasil penerimaan belum terkonfirmasi'}
                </h3>
                <p className="mt-1 text-sm text-ink-soft">
                  Faktur {recoveryAttempt.payload.invoiceNumber} tersimpan di sesi tab ini. Kirim ulang dengan kunci dan isi yang sama untuk memeriksa hasil tanpa menambah stok dua kali.
                </p>
                {submitError && <p role="alert" className="mt-2 text-sm text-danger-ink">{submitError}</p>}
              </div>
              <ul className="divide-y divide-line border-y border-line text-sm">
                {recoveryAttempt.payload.items.map((item, index) => {
                  const orderItem = itemById.get(item.purchaseOrderItemId);
                  return (
                    <li key={`${item.purchaseOrderItemId}-${item.batchNumber}-${index}`} className="flex flex-wrap justify-between gap-2 py-2">
                      <span className="font-medium text-ink">{orderItem?.medicineName ?? 'Obat pada SP'} · batch {item.batchNumber}</span>
                      <span className="tabular-nums text-ink-soft">
                        {formatNumberId(item.qtyInUom)} {orderItem?.uomUnitName ?? 'kemasan'} · {formatRupiah(item.purchasePricePerUom)} per kemasan
                      </span>
                    </li>
                  );
                })}
              </ul>
              <div className="flex justify-end gap-2">
                {needsFreshDraft ? (
                  <button type="button" onClick={() => void startNextReceipt()} className="min-h-10 rounded-control border border-line-input bg-surface px-4 text-sm font-semibold text-ink hover:bg-hover">
                    Segarkan sisa SP dan mulai faktur baru
                  </button>
                ) : (
                  <button type="button" onClick={() => void submitReceipt()} disabled={submitting} className="inline-flex min-h-10 items-center gap-2 rounded-control bg-action px-4 text-sm font-semibold text-nav-ink hover:bg-action-hover disabled:opacity-50">
                    {submitting && <RefreshCw className="h-4 w-4 animate-spin" />}
                    {submitting ? 'Memeriksa faktur tersimpan…' : 'Kirim ulang faktur yang sama'}
                  </button>
                )}
              </div>
            </section>
          ) : context.receiptStatus === 'COMPLETE' ? (
            <p role="status" className="rounded-control border border-line bg-selected p-4 text-sm text-ink">
              Semua jumlah pada SP ini sudah diterima. Riwayat faktur di atas tetap tersedia untuk ditinjau.
            </p>
          ) : (
            <form onSubmit={submitReceipt} className="space-y-5" noValidate>
              {submitError && (
                <div role="alert" className="space-y-2 rounded-control border border-danger bg-danger-soft p-4 text-sm text-danger-ink">
                  <p>{submitError}</p>
                  {needsFreshDraft ? (
                    <button type="button" onClick={() => void startNextReceipt()} className="min-h-9 font-semibold underline underline-offset-2">
                      Segarkan sisa SP dan mulai faktur baru
                    </button>
                  ) : submitError.includes('sisa') && (
                    <button type="button" onClick={() => void loadContext(false)} className="min-h-9 font-semibold underline underline-offset-2">
                      Muat ulang sisa SP tanpa menghapus isian
                    </button>
                  )}
                </div>
              )}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <label className="text-xs font-medium text-ink-soft sm:col-span-2">
                  Pemasok PBF
                  <input value={context.supplier.name} readOnly className="mt-1 h-10 w-full rounded-control border border-line-input bg-selected px-3 text-sm text-ink" />
                </label>
                <label className="text-xs font-medium text-ink-soft sm:col-span-2">
                  Nomor faktur resmi
                  <input value={invoiceNumber} onChange={(event) => setInvoiceNumber(event.target.value)} maxLength={100} required className="mt-1 h-10 w-full rounded-control border border-line-input bg-surface px-3 text-sm text-ink focus:border-action focus:outline-none" />
                </label>
                <label className="text-xs font-medium text-ink-soft">
                  Tanggal faktur
                  <input type="date" value={invoiceDate} onChange={(event) => setInvoiceDate(event.target.value)} required className="mt-1 h-10 w-full rounded-control border border-line-input bg-surface px-3 text-sm tabular-nums text-ink focus:border-action focus:outline-none" />
                </label>
                <label className="text-xs font-medium text-ink-soft">
                  Jatuh tempo
                  <input type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} required className="mt-1 h-10 w-full rounded-control border border-line-input bg-surface px-3 text-sm tabular-nums text-ink focus:border-action focus:outline-none" />
                </label>
                <label className="text-xs font-medium text-ink-soft sm:col-span-2">
                  Catatan faktur (opsional)
                  <input value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={1000} className="mt-1 h-10 w-full rounded-control border border-line-input bg-surface px-3 text-sm text-ink focus:border-action focus:outline-none" />
                </label>
              </div>

              <section className="space-y-3" aria-labelledby="receipt-lines-title">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2">
                  <h3 id="receipt-lines-title" className="text-sm font-semibold text-ink">Batch yang datang</h3>
                  <p className="text-xs text-ink-soft">Jumlah yang belum diisi tidak akan diterima.</p>
                </div>
                {draftLines.map((line, index) => {
                  const orderItem = itemById.get(line.purchaseOrderItemId);
                  const remainingByItem = draftLines
                    .filter((candidate) => candidate.purchaseOrderItemId === line.purchaseOrderItemId)
                    .reduce((sum, candidate) => sum + Number(candidate.qtyInUom || 0), 0);
                  const itemRoom = Math.max(0, (orderItem?.remainingQtyInUom ?? 0) - remainingByItem + Number(line.qtyInUom || 0));
                  return (
                    <div key={line.rowId} className="space-y-3 border-b border-line py-3 last:border-b-0">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <p className="text-sm font-semibold text-ink">{orderItem?.medicineName ?? 'Obat tidak tersedia'}</p>
                          <p className="mt-0.5 text-xs text-ink-soft">
                            Sisa {formatNumberId(orderItem?.remainingQtyInUom ?? 0)} {orderItem?.uomUnitName} · {formatNumberId(orderItem?.multiplierToBase ?? 0)} {orderItem?.baseUnit} per {orderItem?.uomUnitName}
                          </p>
                        </div>
                        <div className="flex items-center gap-1">
                          <button type="button" onClick={() => addBatchLine(line)} disabled={!orderItem?.receivable || remainingByItem >= (orderItem?.remainingQtyInUom ?? 0)} className="inline-flex min-h-8 items-center gap-1 rounded-control px-2 text-xs font-semibold text-action hover:bg-hover disabled:opacity-40">
                            <Plus className="h-3.5 w-3.5" /> Tambah batch
                          </button>
                          {draftLines.filter((candidate) => candidate.purchaseOrderItemId === line.purchaseOrderItemId).length > 1 && (
                            <button type="button" onClick={() => setDraftLines((current) => current.filter((candidate) => candidate.rowId !== line.rowId))} className="inline-flex min-h-8 items-center gap-1 rounded-control px-2 text-xs font-medium text-danger-ink hover:bg-danger-soft" aria-label={`Hapus batch ${index + 1}`}>
                              <Trash2 className="h-3.5 w-3.5" /> Hapus batch
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                        <label className="text-xs font-medium text-ink-soft">
                          Nomor batch
                          <input value={line.batchNumber} onChange={(event) => updateLine(line.rowId, { batchNumber: event.target.value })} maxLength={100} className="mt-1 h-9 w-full rounded-control border border-line-input bg-surface px-2.5 text-sm text-ink focus:border-action focus:outline-none" />
                        </label>
                        <label className="text-xs font-medium text-ink-soft">
                          Tanggal ED
                          <input type="date" value={line.expiryDate} onChange={(event) => updateLine(line.rowId, { expiryDate: event.target.value })} className="mt-1 h-9 w-full rounded-control border border-line-input bg-surface px-2.5 text-sm tabular-nums text-ink focus:border-action focus:outline-none" />
                        </label>
                        <label className="text-xs font-medium text-ink-soft">
                          Jumlah aktual ({orderItem?.uomUnitName})
                          <input type="number" min={0} max={itemRoom} step={1} inputMode="numeric" value={line.qtyInUom} onChange={(event) => updateLine(line.rowId, { qtyInUom: event.target.value })} className="mt-1 h-9 w-full rounded-control border border-line-input bg-surface px-2.5 text-sm tabular-nums text-ink focus:border-action focus:outline-none" />
                        </label>
                        <label className="text-xs font-medium text-ink-soft">
                          Harga faktur per kemasan
                          <input type="number" min={0} step={1} inputMode="numeric" value={line.purchasePricePerUom} onChange={(event) => updateLine(line.rowId, { purchasePricePerUom: event.target.value })} className="mt-1 h-9 w-full rounded-control border border-line-input bg-surface px-2.5 text-sm tabular-nums text-ink focus:border-action focus:outline-none" />
                        </label>
                      </div>
                    </div>
                  );
                })}
              </section>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
                <p className="text-sm text-ink-soft">
                  {estimatedItems.length > 0
                    ? estimatedItems.map(({ orderItem, qtyInUom, baseQty }) => `${formatNumberId(qtyInUom)} ${orderItem.uomUnitName} ${orderItem.medicineName} (${formatNumberId(baseQty)} ${orderItem.baseUnit})`).join(' · ')
                    : 'Isi jumlah barang yang datang'}
                  {' · '}{formatRupiah(estimatedTotal)}
                </p>
                <button type="submit" disabled={submitting || filledLines.length === 0 || !context.items.some((item) => item.receivable)} className="inline-flex min-h-11 items-center gap-2 rounded-control bg-action px-5 text-sm font-semibold text-nav-ink hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-50">
                  {submitting ? <RefreshCw className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                  {submitting ? 'Menyimpan faktur…' : 'Simpan faktur masuk'}
                </button>
              </div>
            </form>
          )}
        </>
      )}
    </section>
  );
}
