import { useEffect, useState } from 'react';
import { Printer, ReceiptText, X } from 'lucide-react';
import type { SaleDetailDto } from '@shared/api-contracts';
import { salesApi } from '@/lib/api-client';
import { formatDateId, formatRupiah } from '@/lib/formatters';
import { AccessibleDialog } from '@/components/shared/AccessibleDialog';
import { printSaleDocument, SaleInvoice, SaleReceipt } from '@/components/pos/CheckoutModal';

export function RecentSales() {
  const [open, setOpen] = useState(false);
  const [sales, setSales] = useState<Awaited<ReturnType<typeof salesApi.list>>['items']>([]);
  const [receipt, setReceipt] = useState<SaleDetailDto | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setReceipt(null);
    setLoading(true);
    setError('');
    salesApi
      .list({ limit: 20 })
      .then((result) => {
        if (!cancelled) setSales(result.items);
      })
      .catch((failure: unknown) => {
        if (!cancelled) {
          setError(
            `Riwayat pembayaran gagal dimuat. ${
              failure instanceof Error ? failure.message : 'Server tidak dapat dihubungi.'
            } Muat ulang riwayat untuk mencoba lagi.`,
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, retry]);

  const view = async (id: string) => {
    setLoading(true);
    setError('');
    try {
      setReceipt(await salesApi.detail(id));
    } catch (failure: unknown) {
      setError(
        `Struk gagal dimuat. ${
          failure instanceof Error ? failure.message : 'Server tidak dapat dihubungi.'
        } Pilih struk lagi untuk mencoba ulang.`,
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-control border border-line-input bg-surface px-3 py-2 text-sm font-semibold text-ink hover:bg-hover"
      >
        <ReceiptText className="h-4 w-4 shrink-0 text-action" strokeWidth={1.75} />
        <span>Riwayat struk</span>
      </button>

      <AccessibleDialog
        open={open}
        onClose={() => setOpen(false)}
        labelledBy="sales-history-title"
        className={`${receipt ? 'w-[min(960px,calc(100vw-2rem))]' : 'w-[640px]'} rounded-panel bg-surface p-0 text-ink`}
      >
        <header className="flex items-center justify-between gap-3 border-b border-line p-5">
          <div>
            <h2 id="sales-history-title" className="text-lg font-semibold text-ink">
              {receipt ? receipt.receiptNumber : 'Riwayat struk'}
            </h2>
            <p className="mt-1 text-sm text-ink-soft">
              {receipt
                ? 'Periksa rincian obat, lot, dan pembayaran.'
                : 'Periksa transaksi tercatat dan buka faktur penjualan.'}
            </p>
          </div>
          <button
            type="button"
            aria-label="Tutup riwayat struk"
            onClick={() => setOpen(false)}
            className="flex h-11 w-11 items-center justify-center rounded-control text-ink-soft hover:bg-hover hover:text-ink"
          >
            <X className="h-5 w-5" />
          </button>
        </header>

        <div className="rhs-pos-receipt-content max-h-[65vh] overflow-y-auto bg-canvas p-5">
          {error && (
            <p role="alert" className="mb-4 rounded-control border border-danger bg-danger-soft p-3 text-sm text-danger-ink">
              {error}
            </p>
          )}
          {loading ? (
            <p role="status" className="py-10 text-center text-sm text-ink-soft">
              Memuat pembayaran...
            </p>
          ) : receipt ? (
            <>
              <SaleInvoice sale={receipt} printable={open} />
              <SaleReceipt sale={receipt} printable={open} />
            </>
          ) : (
            <ul className="divide-y divide-line rounded-panel border border-line bg-surface">
              {sales.map((sale) => (
                <li key={sale.id}>
                  <button
                    type="button"
                    onClick={() => void view(sale.id)}
                    className="flex min-h-14 w-full flex-wrap items-center justify-between gap-3 px-4 py-3 text-left hover:bg-hover"
                  >
                    <span>
                      <span className="block text-sm font-semibold text-ink [font-variant-numeric:tabular-nums] [overflow-wrap:anywhere]">
                        {sale.receiptNumber}
                      </span>
                      <span className="mt-0.5 block text-xs text-ink-soft">
                        {formatDateId(sale.createdAt, { includeTime: true })} · {sale.cashierName}
                      </span>
                    </span>
                    <span className="text-sm font-semibold tabular-nums text-ink">
                      {formatRupiah(sale.totalAmount)}
                    </span>
                  </button>
                </li>
              ))}
              {!sales.length && !error && (
                <li className="py-10 text-center text-sm text-ink-soft">
                  Belum ada pembayaran yang tercatat.
                </li>
              )}
            </ul>
          )}
        </div>

        <footer className="flex flex-wrap justify-end gap-3 border-t border-line bg-sunken p-4 sm:p-5">
          <button
            type="button"
            onClick={() => {
              setReceipt(null);
              setRetry((value) => value + 1);
            }}
            className="min-h-11 rounded-control border border-line-input bg-surface px-4 py-2 text-sm font-semibold text-ink hover:bg-hover"
          >
            {receipt ? 'Kembali ke riwayat' : 'Muat ulang riwayat'}
          </button>
          {receipt && (
            <>
              <button
                type="button"
                onClick={() => printSaleDocument('thermal')}
                className="inline-flex min-h-11 items-center gap-2 rounded-control border border-line-input bg-surface px-4 py-2 text-sm font-semibold text-ink hover:bg-hover"
              >
                <Printer className="h-4 w-4" />
                <span>Cetak struk 80 mm</span>
              </button>
              <button
                type="button"
                onClick={() => printSaleDocument('invoice')}
                className="inline-flex min-h-11 items-center gap-2 rounded-control bg-action px-4 py-2 text-sm font-semibold text-nav-ink hover:bg-action-hover"
              >
                <Printer className="h-4 w-4" />
                <span>Cetak faktur</span>
              </button>
            </>
          )}
        </footer>
      </AccessibleDialog>
    </>
  );
}
