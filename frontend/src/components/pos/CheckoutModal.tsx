import { useEffect, useId, useRef, useState } from 'react';
import { Printer, X } from 'lucide-react';
import { toast } from 'sonner';
import type { CheckoutSaleRequestDto, FefoItemPreviewDto, SaleDetailDto } from '@shared/api-contracts';
import { ApiError, salesApi } from '@/lib/api-client';
import { formatDateId, formatNumberId, formatRupiah } from '@/lib/formatters';
import { usePosCartStore } from '@/stores/pos-cart.store';
import { useAuthStore } from '@/stores/auth.store';
import { AccessibleDialog } from '@/components/shared/AccessibleDialog';

interface Attempt { payload: CheckoutSaleRequestDto; quoteKey: string }
function readAttempt(key: string): Attempt | null {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(key) || 'null');
    if (!value || typeof value !== 'object' || !('payload' in value) || !('quoteKey' in value) || typeof value.quoteKey !== 'string') return null;
    const p = value.payload;
    if (!p || typeof p !== 'object' || !('idempotencyKey' in p) || typeof p.idempotencyKey !== 'string' || !('pricingTier' in p) || (p.pricingTier !== 'REGULAR' && p.pricingTier !== 'PARTNER') || !('paymentMethod' in p) || (p.paymentMethod !== 'CASH' && p.paymentMethod !== 'QRIS' && p.paymentMethod !== 'DEBIT') || !('amountPaid' in p) || typeof p.amountPaid !== 'number' || !('expectedTotal' in p) || typeof p.expectedTotal !== 'number' || !('items' in p) || !Array.isArray(p.items)) return null;
    const items: CheckoutSaleRequestDto['items'] = [];
    for (const item of p.items) {
      if (!item || typeof item !== 'object' || typeof item.medicineId !== 'string' || typeof item.uomUnitName !== 'string' || !Number.isInteger(item.qtyInUom) || item.qtyInUom < 1) return null;
      items.push({ medicineId: item.medicineId, uomUnitName: item.uomUnitName, qtyInUom: item.qtyInUom, expectedMultiplierToBase: typeof item.expectedMultiplierToBase === 'number' ? item.expectedMultiplierToBase : undefined, expectedUnitSellingPrice: typeof item.expectedUnitSellingPrice === 'number' ? item.expectedUnitSellingPrice : undefined });
    }
    return { quoteKey: value.quoteKey, payload: { idempotencyKey: p.idempotencyKey, pricingTier: p.pricingTier, paymentMethod: p.paymentMethod, amountPaid: p.amountPaid, expectedTotal: p.expectedTotal, customerName: 'customerName' in p && typeof p.customerName === 'string' ? p.customerName : undefined, items } };
  } catch { return null; }
}

export function SaleReceipt({ sale, printable = true }: { sale: SaleDetailDto; printable?: boolean }) {
  return (
    <div
      id={printable ? 'printable-thermal-receipt' : undefined}
      className="receipt mx-auto w-full max-w-[302px] border border-line bg-white p-4 font-mono text-xs text-black"
    >
      <h3 className="text-center text-sm font-bold text-black">Raddina Health Service</h3>
      <p className="mt-1 text-center text-black">Bukti transaksi</p>
      <dl className="my-4 space-y-1 border-y border-dashed border-black/40 py-3">
        <div className="flex justify-between gap-2">
          <dt>Struk</dt>
          <dd className="min-w-0 break-all text-right tabular-nums">{sale.receiptNumber}</dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt>Waktu</dt>
          <dd className="tabular-nums">{formatDateId(sale.createdAt, { includeTime: true })}</dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt>Kasir</dt>
          <dd className="min-w-0 break-words text-right">{sale.cashierName}</dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt>Pelanggan</dt>
          <dd className="min-w-0 break-words text-right">{sale.customerName || 'Umum'}</dd>
        </div>
      </dl>
      <div className="space-y-3">
        {sale.items.map((item) => (
          <div key={item.id}>
            <p className="font-bold text-black">{item.medicineName}</p>
            <div className="flex justify-between gap-2">
              <span className="tabular-nums">
                {formatNumberId(item.qtyInUom)} {item.uomUnitName} × {formatRupiah(item.unitSellingPrice)}
              </span>
              <span className="whitespace-nowrap tabular-nums">{formatRupiah(item.subtotal)}</span>
            </div>
            {item.batchAllocations.map((allocation) => (
              <p key={allocation.id} className="mt-1 text-[11px] tabular-nums">
                Lot {allocation.batchNumber} · ED {allocation.expiryDate} ·{' '}
                {formatNumberId(allocation.allocatedBaseQty)} {item.baseUnit}
              </p>
            ))}
          </div>
        ))}
      </div>
      <dl className="mt-4 space-y-2 border-t border-dashed border-black/40 pt-3">
        <div className="flex justify-between font-bold">
          <dt>Total</dt>
          <dd className="tabular-nums">{formatRupiah(sale.totalAmount)}</dd>
        </div>
        <div className="flex justify-between">
          <dt>Bayar ({sale.paymentMethod})</dt>
          <dd className="tabular-nums">{formatRupiah(sale.amountPaid)}</dd>
        </div>
        <div className="flex justify-between">
          <dt>Kembalian</dt>
          <dd className="tabular-nums">{formatRupiah(sale.changeAmount)}</dd>
        </div>
      </dl>
      <p className="mt-5 text-center">Terima kasih.</p>
    </div>
  );
}

export interface CheckoutModalProps {
  isOpen: boolean;
  onClose: () => void;
  totalAmount: number;
  quoteKey: string;
  quoteVerified: boolean;
  verifiedItems: FefoItemPreviewDto[];
  onQuoteRejected: () => void;
}

export function CheckoutModal({
  isOpen,
  onClose,
  totalAmount,
  quoteKey,
  quoteVerified,
  verifiedItems,
  onQuoteRejected,
}: CheckoutModalProps) {
  const titleId = useId();
  const amountId = useId();
  const customerId = useId();
  const userId = useAuthStore((s) => s.user?.id);
  const storageKey = `rhs.checkout.pending.${userId}`;
  const {
    items,
    pricingTier,
    customerName,
    paymentMethod,
    setCustomerName,
    setPaymentMethod,
    clearCart,
  } = usePosCartStore();
  const [attempt, setAttempt] = useState<Attempt | null>(() => readAttempt(storageKey));
  const [recoveryOpen, setRecoveryOpen] = useState(Boolean(attempt));
  const [amountInput, setAmountInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [sale, setSale] = useState<SaleDetailDto | null>(null);
  const [error, setError] = useState('');

  const open = isOpen || recoveryOpen;
  const close = () => {
    if (submittingRef.current) return;
    setRecoveryOpen(false);
    onClose();
  };

  useEffect(() => {
    if (isOpen) {
      setSale(null);
      setError('');
    }
  }, [isOpen]);

  useEffect(() => {
    if (isOpen && !attempt && !sale) setAmountInput(String(totalAmount));
  }, [isOpen, attempt, totalAmount, sale]);

  const amountPaid = Number(amountInput);
  const validPayment = Number.isSafeInteger(amountPaid) && amountPaid >= totalAmount;

  const execute = async () => {
    if (
      submittingRef.current ||
      (!attempt && (!quoteVerified || !items.length || (paymentMethod === 'CASH' && !validPayment)))
    ) {
      return;
    }

    const currentAttempt = attempt ?? {
      quoteKey,
      payload: {
        idempotencyKey: crypto.randomUUID(),
        expectedTotal: totalAmount,
        pricingTier,
        customerName: customerName.trim() || undefined,
        paymentMethod,
        amountPaid: paymentMethod === 'CASH' ? amountPaid : totalAmount,
        items: items.map(({ medicineId, uomUnitName, qtyInUom }) => {
          const verified = verifiedItems.find(
            (item) => item.medicineId === medicineId && item.uomUnitName === uomUnitName,
          );
          return {
            medicineId,
            uomUnitName,
            qtyInUom,
            expectedMultiplierToBase: verified?.multiplierToBase,
            expectedUnitSellingPrice: verified?.unitSellingPrice,
          };
        }),
      },
    };

    setAttempt(currentAttempt);
    sessionStorage.setItem(storageKey, JSON.stringify(currentAttempt));
    submittingRef.current = true;
    setSubmitting(true);
    setError('');

    try {
      const result = await salesApi.checkout(currentAttempt.payload);
      setSale(result);
      setAttempt(null);
      sessionStorage.removeItem(storageKey);
      if (currentAttempt.quoteKey === quoteKey) clearCart();
      toast.success(`Pembayaran tercatat. Struk ${result.receiptNumber}.`);
    } catch (failure: unknown) {
      const definitiveRejection =
        failure instanceof ApiError && [400, 403, 409, 422].includes(failure.statusCode);
      if (definitiveRejection) {
        setAttempt(null);
        sessionStorage.removeItem(storageKey);
      }
      if (failure instanceof ApiError && [409, 422].includes(failure.statusCode)) {
        onQuoteRejected();
        toast.error(
          `Pembayaran belum dicatat. ${failure.message} Harga dan stok sedang diverifikasi ulang.`,
        );
      }
      setError(
        `${failure instanceof Error ? failure.message : 'Respons server belum diterima.'} ${
          definitiveRejection
            ? 'Periksa keranjang dan verifikasi ulang harga atau stok.'
            : 'Status pembayaran belum pasti. Gunakan Periksa pembayaran untuk mengulang permintaan yang sama tanpa mencatat pembayaran kedua.'
        }`,
      );
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    const handle = (event: KeyboardEvent) => {
      if (event.key === 'F8') {
        event.preventDefault();
        if (!sale) void execute();
      }
    };
    window.addEventListener('keydown', handle);
    return () => window.removeEventListener('keydown', handle);
  });

  const payableTotal = attempt?.payload.expectedTotal ?? totalAmount;

  return (
    <>
      {attempt && !open && (
        <button
          type="button"
          onClick={() => setRecoveryOpen(true)}
          className="min-h-11 rounded-control border border-warn-line bg-cream px-4 py-2.5 text-sm font-semibold text-warn-ink hover:bg-peach"
        >
          Periksa pembayaran yang belum dikonfirmasi
        </button>
      )}

      <AccessibleDialog
        open={open}
        onClose={close}
        labelledBy={titleId}
        closeDisabled={submitting}
        className="w-[560px] rounded-panel bg-surface p-0 text-ink"
      >
        <header className="flex items-center justify-between gap-3 border-b border-line p-5">
          <div>
            <h2 id={titleId} className="text-lg font-semibold text-ink">
              {sale
                ? 'Pembayaran tercatat'
                : attempt
                  ? 'Periksa status pembayaran'
                  : 'Pembayaran kasir'}
            </h2>
            <p className="mt-1 text-sm text-ink-soft">
              {sale
                ? `Struk ${sale.receiptNumber}`
                : 'Pastikan jumlah diterima sebelum mencatat pembayaran.'}
            </p>
          </div>
          <button
            type="button"
            aria-label="Tutup pembayaran"
            disabled={submitting}
            onClick={close}
            className="flex h-11 w-11 items-center justify-center rounded-control text-ink-soft hover:bg-hover hover:text-ink disabled:opacity-40"
          >
            <X className="h-5 w-5" />
          </button>
        </header>

        {sale ? (
          <>
            <div className="max-h-[65vh] overflow-y-auto bg-canvas p-4">
              <SaleReceipt sale={sale} printable={open} />
            </div>
            <footer className="flex flex-wrap justify-end gap-3 border-t border-line bg-sunken p-4 sm:p-5">
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex min-h-11 items-center gap-2 rounded-control border border-line-input bg-surface px-4 py-2 text-sm font-semibold text-ink hover:bg-hover"
              >
                <Printer className="h-4 w-4" />
                <span>Cetak struk</span>
              </button>
              <button
                type="button"
                onClick={close}
                className="min-h-11 rounded-control bg-action px-4 py-2 text-sm font-semibold text-nav-ink hover:bg-action-hover"
              >
                Transaksi baru
              </button>
            </footer>
          </>
        ) : (
          <>
            <div className="max-h-[65vh] space-y-5 overflow-y-auto p-5">
              <div className="rounded-control bg-sunken p-4">
                <p className="text-xs font-medium text-ink-soft">Total terverifikasi</p>
                <p className="mt-1 text-3xl font-bold tabular-nums text-ink">
                  {formatRupiah(payableTotal)}
                </p>
              </div>

              {error && (
                <p
                  role="alert"
                  className="rounded-control border border-danger bg-danger-soft p-3 text-sm leading-relaxed text-danger-ink"
                >
                  {error}
                </p>
              )}

              {attempt ? (
                <p className="text-sm leading-relaxed text-ink-soft">
                  Permintaan pembayaran tersimpan dengan nomor unik. Memeriksa kembali permintaan ini akan menampilkan struk yang sama jika transaksi sudah tercatat.
                </p>
              ) : (
                <>
                  <fieldset disabled={submitting} className="space-y-2">
                    <legend className="mb-2 text-sm font-semibold text-ink">
                      Metode pembayaran
                    </legend>
                    <div className="flex flex-wrap gap-2.5">
                      {(['CASH', 'QRIS', 'DEBIT'] as const).map((method) => (
                        <label
                          key={method}
                          className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-control border px-3.5 py-2 text-sm font-medium ${
                            paymentMethod === method
                              ? 'border-action bg-selected text-ink'
                              : 'border-line-input bg-surface text-ink hover:bg-hover'
                          }`}
                        >
                          <input
                            type="radio"
                            name={titleId}
                            checked={paymentMethod === method}
                            onChange={() => setPaymentMethod(method)}
                          />
                          {method === 'CASH' ? 'Tunai' : method === 'DEBIT' ? 'Kartu debit' : method}
                        </label>
                      ))}
                    </div>
                  </fieldset>

                  <div>
                    <label htmlFor={customerId} className="mb-1.5 block text-sm font-semibold text-ink">
                      Nama pelanggan (opsional)
                    </label>
                    <input
                      id={customerId}
                      maxLength={120}
                      value={customerName}
                      disabled={submitting}
                      onChange={(event) => setCustomerName(event.target.value)}
                      placeholder="Umum"
                      className="h-11 w-full rounded-control border border-line-input bg-surface px-3 text-sm text-ink placeholder:text-ink-muted focus:border-action focus:outline-none"
                    />
                  </div>

                  {paymentMethod === 'CASH' && (
                    <div>
                      <label htmlFor={amountId} className="mb-1.5 block text-sm font-semibold text-ink">
                        Uang diterima (rupiah)
                      </label>
                      <input
                        id={amountId}
                        type="number"
                        min={totalAmount}
                        step="1"
                        inputMode="numeric"
                        value={amountInput}
                        disabled={submitting}
                        onChange={(event) => setAmountInput(event.target.value)}
                        className="h-12 w-full rounded-control border border-line-input bg-surface px-3 text-right text-lg font-semibold tabular-nums text-ink focus:border-action focus:outline-none"
                      />
                      <div className="mt-2 flex flex-wrap gap-2">
                        {Array.from(new Set([totalAmount, 50000, 100000, 200000]))
                          .filter((amount) => amount >= totalAmount)
                          .map((amount) => (
                            <button
                              key={amount}
                              disabled={submitting}
                              type="button"
                              onClick={() => setAmountInput(String(amount))}
                              className="min-h-10 rounded-control border border-line bg-sunken px-3 py-1.5 text-xs font-semibold tabular-nums text-ink hover:bg-hover"
                            >
                              {amount === totalAmount ? 'Uang pas' : formatRupiah(amount)}
                            </button>
                          ))}
                      </div>
                      <div className="mt-3 flex items-center justify-between border-t border-line pt-3 text-sm">
                        <span className="text-ink-soft">Kembalian</span>
                        <strong className="text-base tabular-nums text-ink">
                          {formatRupiah(Math.max(0, amountPaid - totalAmount))}
                        </strong>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>

            <footer className="flex flex-wrap justify-end gap-3 border-t border-line bg-sunken p-4 sm:p-5">
              <button
                type="button"
                disabled={submitting}
                onClick={close}
                className="min-h-11 rounded-control border border-line-input bg-surface px-4 py-2.5 text-sm font-semibold text-ink hover:bg-hover"
              >
                {attempt ? 'Periksa nanti' : 'Kembali ke keranjang'}
              </button>
              <button
                type="button"
                disabled={
                  submitting ||
                  (!attempt && (!quoteVerified || (paymentMethod === 'CASH' && !validPayment)))
                }
                onClick={() => void execute()}
                className="pos-instant min-h-11 rounded-control bg-action px-4 py-2.5 text-sm font-semibold text-nav-ink hover:bg-action-hover disabled:opacity-40"
              >
                {submitting
                  ? 'Memeriksa pembayaran...'
                  : attempt
                    ? 'Periksa pembayaran'
                    : 'Catat pembayaran (F8)'}
              </button>
            </footer>
          </>
        )}
      </AccessibleDialog>
    </>
  );
}

export default CheckoutModal;
