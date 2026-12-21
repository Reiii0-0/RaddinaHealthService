import { useEffect, useRef, useState } from 'react';
import { ChevronDown, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import type { FefoItemPreviewDto } from '@shared/api-contracts';
import { medicinesApi, salesApi } from '@/lib/api-client';
import { formatNumberId, formatRupiah } from '@/lib/formatters';
import { useWorstCaseMode } from '@/lib/worst-case-fixtures';
import { usePosCartStore } from '@/stores/pos-cart.store';
import { CartTable } from '@/components/pos/CartTable';
import { CheckoutModal } from '@/components/pos/CheckoutModal';
import { ConfirmModal } from '@/components/shared/ConfirmModal';
import { RecentSales } from '@/components/pos/RecentSales';
import { PosSearchCommand } from '@/components/pos/PosSearchCommand';
import '@/components/pos/PosWorkspace.css';

type Quote =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; key: string; items: FefoItemPreviewDto[] };

export function PosCashierPage() {
  const {
    items,
    selectedIndex,
    pricingTier,
    setPricingTier,
    togglePricingTier,
    setSelectedIndex,
    cycleItemUom,
    replaceItemWithSubstitute,
  } = usePosCartStore();
  const [isWorstCase] = useWorstCaseMode();
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const [quote, setQuote] = useState<Quote>({ kind: 'loading' });
  const [retry, setRetry] = useState(0);
  const [showSummaryDetails, setShowSummaryDetails] = useState(false);
  const [substitution, setSubstitution] = useState<{
    targetId: string;
    medicine: Awaited<ReturnType<typeof medicinesApi.detail>>;
  } | null>(null);

  const quoteKey = JSON.stringify({
    pricingTier,
    items: items.map(({ medicineId, uomUnitName, qtyInUom }) => ({
      medicineId,
      uomUnitName,
      qtyInUom,
    })),
  });
  const verified = quote.kind === 'ready' && quote.key === quoteKey;
  const previews = verified ? quote.items : [];

  // Satu sumber kebenaran gerbang pembayaran untuk tombol, pintasan F8, dan dialog checkout
  const canPay =
    !isWorstCase &&
    items.length > 0 &&
    verified &&
    previews.length === items.length &&
    previews.every((p) => p.isSufficient && p.shortageBaseQty === 0);

  const totalAmount = previews.reduce((sum, item) => sum + item.subtotal, 0);
  const localEstimate = items.reduce(
    (sum, item) =>
      sum +
      (pricingTier === 'PARTNER' ? item.sellingPricePartner : item.sellingPriceRegular) *
        item.qtyInUom,
    0,
  );
  const totalBaseQty = verified
    ? previews.reduce((sum, item) => sum + item.requiredBaseQty, 0)
    : items.reduce((sum, item) => sum + item.qtyInUom * item.multiplierToBase, 0);

  const shortageItems = previews.filter((item) => !item.isSufficient);
  const quoteChangedFromCatalog =
    verified &&
    (localEstimate !== totalAmount ||
      items.some(
        (item) =>
          previews.find(
            (preview) =>
              preview.medicineId === item.medicineId &&
              preview.uomUnitName === item.uomUnitName,
          )?.multiplierToBase !== item.multiplierToBase,
      ));

  const inlineStatusText =
    isWorstCase
      ? 'Mode pratinjau data ekstrem hanya baca. Kembali ke data normal untuk mencatat pembayaran.'
      : items.length === 0
        ? ''
        : canPay
          ? 'Total dan stok terverifikasi. Stok diperiksa lagi saat pembayaran disimpan.'
          : quote.kind === 'error'
            ? 'Verifikasi harga gagal. Pilih Verifikasi ulang untuk melanjutkan.'
            : !verified
              ? 'Memeriksa harga dan alokasi stok ke server...'
              : previews.length !== items.length
                ? 'Rincian server belum lengkap. Pilih Verifikasi ulang untuk melanjutkan.'
                : 'Stok kurang. Kurangi jumlah atau tinjau obat pengganti.';

  useEffect(() => {
    let cancelled = false;
    if (!items.length) {
      setQuote({ kind: 'ready', key: quoteKey, items: [] });
      return;
    }
    setQuote({ kind: 'loading' });
    salesApi
      .previewFefo({
        pricingTier,
        items: items.map(({ medicineId, uomUnitName, qtyInUom }) => ({
          medicineId,
          uomUnitName,
          qtyInUom,
        })),
      })
      .then((result) => {
        if (!cancelled) {
          setQuote({
            kind: 'ready',
            key: quoteKey,
            items: Array.isArray(result) ? result : result.items,
          });
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setQuote({
            kind: 'error',
            message: error instanceof Error ? error.message : 'Server tidak dapat dihubungi.',
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [quoteKey, retry]);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return;
      const target = event.target as HTMLElement | null;
      const isTextControl =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        target?.isContentEditable;

      if (event.defaultPrevented) return;
      if (event.key === 'F2') {
        event.preventDefault();
        togglePricingTier();
        return;
      }
      if (event.key === 'F4') {
        event.preventDefault();
        if (items.length) cycleItemUom(selectedIndex);
        return;
      }
      if (event.key === 'F8') {
        event.preventDefault();
        if (canPay) {
          setIsCheckoutOpen(true);
        } else {
          toast.error(inlineStatusText || 'Keranjang masih kosong. Tambahkan obat sebelum membayar.');
        }
        return;
      }
      if (!isTextControl && items.length > 0 && event.key === 'ArrowDown') {
        event.preventDefault();
        setSelectedIndex((selectedIndex + 1) % items.length);
        return;
      }
      if (!isTextControl && items.length > 0 && event.key === 'ArrowUp') {
        event.preventDefault();
        setSelectedIndex((selectedIndex - 1 + items.length) % items.length);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [
    canPay,
    items.length,
    selectedIndex,
    cycleItemUom,
    togglePricingTier,
    setSelectedIndex,
    inlineStatusText,
  ]);

  const substitute = async (medicineId: string, substituteId: string) => {
    try {
      const medicine = await medicinesApi.detail(substituteId);
      setSubstitution({ targetId: medicineId, medicine });
    } catch (error: unknown) {
      toast.error(
        `Penggantian obat gagal. ${
          error instanceof Error ? error.message : 'Server tidak dapat dihubungi.'
        } Coba lagi.`,
      );
    }
  };

  return (
    <div className="rhs-pos">
      <header className="rhs-page-heading rhs-pos-heading flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight text-ink md:text-[2rem]">Kasir</h1>
        <RecentSales />
      </header>

      <div className="rhs-pos-grid">
        <section className="min-w-0 space-y-4" aria-label="Pencarian, keranjang, dan stok">
          <PosSearchCommand inputRef={searchInputRef} />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-sm font-semibold text-ink-soft" aria-hidden="true">
                Skema harga
              </span>
              <fieldset className="inline-flex gap-1 rounded-control border border-line bg-sunken p-1">
                <legend className="sr-only">Skema harga</legend>
                {(['REGULAR', 'PARTNER'] as const).map((tier) => (
                  <button
                    type="button"
                    key={tier}
                    aria-pressed={pricingTier === tier}
                    onClick={() => setPricingTier(tier)}
                    className={`pos-instant min-h-10 rounded-control px-3.5 py-1.5 text-sm font-semibold ${
                      pricingTier === tier
                        ? 'bg-selected text-action'
                        : 'text-ink-soft hover:bg-hover hover:text-ink'
                    }`}
                  >
                    {tier === 'REGULAR' ? 'Reguler' : 'Mitra'}
                  </button>
                ))}
              </fieldset>
            </div>
          </div>

          <CartTable
            verifiedItems={previews}
            quotePending={!verified && quote.kind !== 'error'}
            onReviewSubstitute={substitute}
          />

          {items.length > 0 && (quote.kind === 'error' || (verified && previews.length !== items.length)) && (
            <div
              role="alert"
              className="space-y-2 rounded-control border border-danger bg-danger-soft p-3.5 text-sm text-danger-ink"
            >
              <p>
                Verifikasi stok gagal. {quote.kind === 'error' ? quote.message : 'Rincian dari server belum lengkap.'} Pilih Verifikasi ulang untuk melanjutkan.
              </p>
              <button
                type="button"
                onClick={() => setRetry((value) => value + 1)}
                className="inline-flex min-h-10 items-center gap-2 font-semibold underline underline-offset-4"
              >
                <RefreshCw className="h-4 w-4" />
                <span>Verifikasi ulang</span>
              </button>
            </div>
          )}

        </section>

        <aside className="rhs-pos-summary pos-payment" aria-labelledby="pos-summary-heading">
          <h2 id="pos-summary-heading" className="rhs-pos-summary-heading">Ringkasan transaksi</h2>
          <div className="rhs-pos-total">
            <p className="text-sm">
              {items.length === 0 ? 'Total' : canPay ? 'Total terverifikasi' : 'Estimasi total'}
            </p>
            <p className="rhs-pos-total-amount">
              {formatRupiah(canPay ? totalAmount : localEstimate)}
            </p>
          </div>

          <button
            type="button"
            disabled={!canPay}
            onClick={() => setIsCheckoutOpen(true)}
            aria-keyshortcuts="F8"
            className="rhs-pos-pay pos-instant"
          >
            Lanjut bayar
          </button>

          {inlineStatusText && (
            <p
              role="status"
              className={`rhs-pos-pay-status text-sm ${quote.kind === 'error' || shortageItems.length > 0 ? 'font-semibold' : ''}`}
            >
              {inlineStatusText}
            </p>
          )}

          <button
            type="button"
            aria-expanded={showSummaryDetails}
            aria-controls="pos-summary-details"
            onClick={() => setShowSummaryDetails((visible) => !visible)}
            className="rhs-pos-details-toggle pos-instant"
          >
            <ChevronDown className={`h-4 w-4 ${showSummaryDetails ? 'rotate-180' : ''}`} aria-hidden="true" />
            {showSummaryDetails ? 'Tutup rincian' : 'Rincian transaksi'}
          </button>

          <div id="pos-summary-details" className="rhs-pos-summary-details" data-expanded={showSummaryDetails}>
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between gap-3">
                <dt>Baris obat</dt>
                <dd className="font-semibold tabular-nums">{formatNumberId(items.length)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt>Jumlah satuan dasar</dt>
                <dd className="font-semibold tabular-nums">{formatNumberId(totalBaseQty)}</dd>
              </div>
            </dl>
            {quoteChangedFromCatalog && (
              <p role="status" className="mt-3 text-sm">
                Harga atau konversi satuan berubah. Periksa rincian terbaru sebelum melanjutkan.
              </p>
            )}
          </div>
        </aside>
      </div>

      <ConfirmModal
        isOpen={Boolean(substitution)}
        title="Tinjau penggantian obat"
        description={
          substitution
            ? `Ganti ${
                items.find((item) => item.medicineId === substitution.targetId)?.name ||
                'obat terpilih'
              } dengan ${
                substitution.medicine.name
              }? Jumlah satuan dasar dipertahankan bila satuannya sesuai. Periksa dosis, bentuk sediaan, kekuatan, dan harga bersama apoteker sebelum melanjutkan.`
            : ''
        }
        confirmLabel="Ganti dan periksa jumlah"
        cancelLabel="Pertahankan obat awal"
        variant="primary"
        onCancel={() => setSubstitution(null)}
        onConfirm={() => {
          if (!substitution) return;
          try {
            replaceItemWithSubstitute(substitution.targetId, substitution.medicine);
            setSubstitution(null);
            toast.info('Obat diganti. Periksa jumlah satuan dan harga sebelum pembayaran.');
          } catch (error: unknown) {
            toast.error(
              `Penggantian dibatalkan. ${
                error instanceof Error ? error.message : 'Satuan obat tidak sesuai.'
              } Atur obat dan jumlah secara terpisah.`,
            );
          }
        }}
      />

      <CheckoutModal
        isOpen={isCheckoutOpen}
        onClose={() => setIsCheckoutOpen(false)}
        totalAmount={totalAmount}
        quoteKey={quoteKey}
        quoteVerified={canPay}
        verifiedItems={previews}
        onQuoteRejected={() => {
          setIsCheckoutOpen(false);
          setQuote({ kind: 'loading' });
          setRetry((value) => value + 1);
        }}
      />
    </div>
  );
}

export default PosCashierPage;
