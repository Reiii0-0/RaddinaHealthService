import { useEffect, useRef, useState } from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import type { FefoItemPreviewDto } from '@shared/api-contracts';
import { medicinesApi, salesApi } from '@/lib/api-client';
import { formatNumberId, formatRupiah } from '@/lib/formatters';
import { useWorstCaseMode } from '@/lib/worst-case-fixtures';
import { usePosCartStore } from '@/stores/pos-cart.store';
import { CartTable } from '@/components/pos/CartTable';
import { CheckoutModal } from '@/components/pos/CheckoutModal';
import { FefoBatchStrip } from '@/components/pos/FefoBatchStrip';
import { ConfirmModal } from '@/components/shared/ConfirmModal';
import { RecentSales } from '@/components/pos/RecentSales';
import { PosSearchCommand } from '@/components/pos/PosSearchCommand';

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

  const selectedItem = items[selectedIndex];
  const selectedPreview = previews.find(
    (p) =>
      p.medicineId === selectedItem?.medicineId && p.uomUnitName === selectedItem?.uomUnitName,
  );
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
        ? 'Cari obat di atas untuk memulai transaksi.'
        : canPay
          ? 'Total dan stok terverifikasi. Stok diperiksa lagi saat pembayaran disimpan.'
          : quote.kind === 'error'
            ? 'Verifikasi harga gagal. Pilih Verifikasi ulang untuk melanjutkan.'
            : !verified
              ? 'Memeriksa harga dan alokasi stok ke server...'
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
          toast.error(inlineStatusText);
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
    <div className="space-y-4 pb-44 md:pb-8">
      <header className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight text-ink sm:text-3xl">Kasir</h1>
        <RecentSales />
      </header>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_300px] xl:grid-cols-[minmax(0,1fr)_320px]">
        <section className="min-w-0 space-y-4" aria-label="Pencarian, keranjang, dan stok">
          <PosSearchCommand inputRef={searchInputRef} />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="text-xs font-semibold text-ink-soft sm:text-sm" aria-hidden="true">
                Skema harga
              </span>
              <fieldset className="inline-flex gap-1 rounded-control bg-sunken p-1">
                <legend className="sr-only">Skema harga</legend>
                {(['REGULAR', 'PARTNER'] as const).map((tier) => (
                  <button
                    type="button"
                    key={tier}
                    aria-pressed={pricingTier === tier}
                    onClick={() => setPricingTier(tier)}
                    className={`pos-instant min-h-9 rounded-control px-3.5 py-1.5 text-xs font-semibold sm:min-h-10 sm:px-4 sm:text-sm ${
                      pricingTier === tier
                        ? 'bg-surface text-action'
                        : 'text-ink-soft hover:bg-hover hover:text-ink'
                    }`}
                  >
                    {tier === 'REGULAR' ? 'Reguler' : 'Mitra'}
                  </button>
                ))}
              </fieldset>
            </div>
            <span className="pos-shortcuts hidden font-mono text-xs text-ink-soft md:inline">
              F2 ganti harga
            </span>
          </div>

          <CartTable verifiedItems={previews} />

          {items.length > 0 && quote.kind === 'error' && (
            <div
              role="alert"
              className="space-y-2 rounded-control border border-danger bg-danger-soft p-3.5 text-sm text-danger-ink"
            >
              <p>
                Verifikasi stok gagal. {quote.message} Keranjang tetap tersimpan; coba verifikasi lagi.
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

          {items.length > 0 && (
            <section className="hidden border-t border-line pt-4 sm:block">
              <h2 className="text-sm font-semibold text-ink">Alokasi stok terpilih</h2>
              <p className="mt-1 mb-3 text-xs text-ink-soft">
                Batch dengan kedaluwarsa terdekat dialokasikan terlebih dahulu.
              </p>
              {!verified && quote.kind !== 'error' && (
                <p role="status" className="text-sm text-ink-soft">
                  Memverifikasi harga dan stok ke server...
                </p>
              )}
              {verified && (
                <FefoBatchStrip itemPreview={selectedPreview} baseUnit={selectedItem?.baseUnit} />
              )}
            </section>
          )}

          {shortageItems.map((item) => (
            <section
              key={item.medicineId}
              role="alert"
              className="rounded-control border border-danger bg-danger-soft p-4 text-sm text-danger-ink"
            >
              <h2 className="flex items-center gap-2 font-semibold">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>
                  Stok {item.medicineName} kurang {formatNumberId(item.shortageBaseQty)} satuan dasar
                </span>
              </h2>
              <p className="mt-1.5 leading-relaxed">
                Kurangi jumlah atau tinjau obat dengan zat aktif serupa. Pastikan kesesuaian obat dan jumlah bersama apoteker.
              </p>
              {item.substitutes.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {item.substitutes.map((alternative) => (
                    <button
                      key={alternative.medicineId}
                      type="button"
                      onClick={() => substitute(item.medicineId, alternative.medicineId)}
                      className="min-h-11 rounded-control border border-line-input bg-surface px-3 py-2 text-xs font-semibold text-ink hover:bg-hover"
                    >
                      Tinjau {alternative.name}
                    </button>
                  ))}
                </div>
              )}
            </section>
          ))}
        </section>

        <aside
          aria-label="Ringkasan transaksi"
          className="pos-payment fixed inset-x-0 bottom-0 z-20 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 border-t border-line-input bg-sunken px-4 py-3 text-ink md:static md:block md:rounded-panel md:border md:border-line md:p-5 lg:sticky lg:top-6"
        >
          <h2 className="hidden text-base font-semibold text-ink md:block">Ringkasan transaksi</h2>

          <dl className="mt-4 hidden space-y-2.5 text-sm md:block">
            <div className="flex justify-between gap-3">
              <dt className="text-ink-soft">Baris obat</dt>
              <dd className="font-semibold tabular-nums text-ink">{items.length}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-ink-soft">Jumlah satuan dasar</dt>
              <dd className="font-semibold tabular-nums text-ink">
                {formatNumberId(totalBaseQty)}
              </dd>
            </div>
          </dl>

          <div className="min-w-0 md:mt-4 md:border-t md:border-line-input/50 md:pt-4">
            <p className="text-xs font-medium text-ink-soft sm:text-sm">
              {verified ? 'Total terverifikasi' : 'Estimasi total'}
            </p>
            <p className="break-words text-xl font-bold tabular-nums text-ink md:mt-1 md:text-2xl">
              {formatRupiah(verified ? totalAmount : localEstimate)}
            </p>
          </div>

          <button
            type="button"
            disabled={!canPay}
            onClick={() => setIsCheckoutOpen(true)}
            className="pos-instant flex min-h-12 items-center justify-center gap-2 rounded-control bg-action px-4 text-sm font-semibold text-nav-ink hover:bg-action-hover active:bg-action-press disabled:cursor-not-allowed disabled:opacity-50 md:mt-5 md:w-full"
          >
            <span>Lanjut bayar</span>
            <kbd className="pos-shortcuts hidden rounded bg-white/15 px-1.5 py-0.5 font-mono text-xs text-nav-ink md:inline">
              F8
            </kbd>
          </button>

          {quoteChangedFromCatalog && (
            <p
              role="status"
              className="col-span-2 mt-1 text-xs leading-relaxed text-warn-ink md:mt-3"
            >
              Harga atau konversi satuan server berbeda dari katalog yang dimuat. Rincian dan total pembayaran telah diperbarui.
            </p>
          )}

          <p
            role="status"
            aria-live="polite"
            className={`col-span-2 text-xs leading-relaxed md:mt-3 ${
              quote.kind === 'error' || shortageItems.length > 0
                ? 'font-medium text-danger-ink'
                : 'text-ink-soft'
            }`}
          >
            {inlineStatusText}
          </p>
        </aside>
      </div>

      <footer className="pos-shortcuts hidden flex-wrap gap-x-5 gap-y-2 border-t border-line py-4 text-xs text-ink-soft md:flex">
        <span>F1 Cari obat</span>
        <span>F2 Ganti skema harga</span>
        <span>F4 Ganti satuan terpilih</span>
        <span>F8 Pembayaran</span>
      </footer>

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
