import { useEffect, useState, type FormEvent } from 'react';
import { RefreshCw } from 'lucide-react';
import type { OutletOverviewDto } from '@shared/api-contracts';
import { outletsApi } from '@/lib/api-client';
import { formatDateId, formatNumberId, formatRupiah, getJakartaTodayIso } from '@/lib/formatters';

const filterControl = 'min-h-11 min-w-0 max-w-full rounded-control border border-line-input bg-surface px-3 py-2 text-sm';
const tableNumberCell = 'px-4 py-3 text-right tabular-nums whitespace-nowrap';

function initialPeriod() {
  const today = getJakartaTodayIso();
  return { dateFrom: today.slice(0, 7) + '-01', dateTo: today };
}

export function OutletOverviewPage() {
  const [period, setPeriod] = useState(initialPeriod);
  const [draft, setDraft] = useState(initialPeriod);
  const [outlet, setOutlet] = useState('');
  const [reload, setReload] = useState(0);
  const [report, setReport] = useState<OutletOverviewDto | null>(null);
  const [failure, setFailure] = useState('');
  const [validation, setValidation] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const request = new AbortController();
    setLoading(true);
    setFailure('');
    outletsApi.overview({ ...period, outletId: outlet || undefined }, request.signal)
      .then(result => { if (!request.signal.aborted) setReport(result); })
      .catch((error: unknown) => {
        if (!request.signal.aborted) setFailure(error instanceof Error ? error.message : 'Ringkasan apotek gagal dimuat.');
      })
      .finally(() => { if (!request.signal.aborted) setLoading(false); });
    return () => request.abort();
  }, [outlet, period, reload]);

  function applyPeriod(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft.dateFrom || !draft.dateTo || draft.dateFrom > draft.dateTo) {
      setValidation('Tanggal awal harus sama dengan atau sebelum tanggal akhir. Periksa kedua tanggal.');
      return;
    }
    setValidation('');
    setPeriod({ ...draft });
  }

  const visible = report?.filter === (outlet || null) &&
    report.period.dateFrom === period.dateFrom && report.period.dateTo === period.dateTo ? report : null;
  const totals = visible?.totals;
  const hasMultipleOutlets = (report?.outlets.length ?? 0) > 1;
  const maxRevenue = Math.max(1, ...(visible?.rows.map(row => row.totals.revenue) ?? []));
  const scope = outlet
    ? report?.outlets.find(item => item.id === outlet)?.name
    : report?.outlets[0]?.id === null ? report.outlets[0].name : 'Semua apotek';

  return (
    <div className="space-y-6">
      <header className="rhs-page-heading">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Ringkasan apotek</h1>
          <p className="mt-1 text-sm text-ink-soft">Bandingkan penjualan, biaya tercatat, dan kondisi stok per apotek.</p>
        </div>
        <button type="button" aria-label="Muat ulang ringkasan" onClick={() => setReload(value => value + 1)}
          className="inline-flex size-11 items-center justify-center rounded-control border border-line-input bg-surface hover:bg-hover">
          <RefreshCw aria-hidden="true" className="size-4" />
        </button>
      </header>

      <section aria-label="Filter ringkasan" className="rhs-filter-bar gap-4">
        {hasMultipleOutlets && (
          <label className="grid min-w-0 gap-1.5 text-sm font-medium">
            Apotek pada laporan
            <select className={filterControl} value={outlet} onChange={event => setOutlet(event.currentTarget.value)}>
              <option value="">Semua apotek</option>
              {report?.outlets.map(item => item.id && <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
        )}
        <form className="flex flex-wrap items-end gap-3" onSubmit={applyPeriod}>
          <label className="grid gap-1.5 text-sm font-medium">Dari tanggal
            <input id="overview-date-from" name="dateFrom" type="date" required className={filterControl} value={draft.dateFrom}
              onChange={event => setDraft({ ...draft, dateFrom: event.currentTarget.value })} />
          </label>
          <label className="grid gap-1.5 text-sm font-medium">Sampai tanggal
            <input id="overview-date-to" name="dateTo" type="date" required className={filterControl} value={draft.dateTo}
              onChange={event => setDraft({ ...draft, dateTo: event.currentTarget.value })} />
          </label>
          <button type="submit" className="min-h-11 rounded-control bg-action px-4 text-sm font-semibold text-nav-ink hover:bg-action-hover">Terapkan periode</button>
        </form>
      </section>

      <p className="text-sm text-ink-soft">
        {scope && <><strong className="text-ink">{scope}</strong> · </>}
        {formatDateId(period.dateFrom)} sampai {formatDateId(period.dateTo)} WIB
      </p>
      {validation && <p role="alert" className="text-sm text-danger-ink">{validation}</p>}
      {loading && <p role="status" className="text-sm text-ink-soft">
        {visible ? 'Memuat ulang ringkasan. Angka yang terlihat berasal dari pemuatan terakhir.' : 'Memuat ringkasan apotek…'}
      </p>}
      {failure && (
        <div className="rounded-control border border-danger bg-danger-soft p-4 text-sm text-danger-ink">
          <p role="alert">{failure}{visible ? ' Angka yang terlihat berasal dari pemuatan terakhir.' : ''}</p>
          <button onClick={() => setReload(value => value + 1)} type="button" className="mt-2 min-h-11 underline">Coba muat ulang</button>
        </div>
      )}

      {visible && totals && (
        <>
          <dl className="rhs-financial-summary" aria-label="Total ringkasan">
            <div className="rhs-financial-lead"><dt className="text-sm text-ink-soft">Omzet</dt><dd className="mt-1 text-xl font-semibold tabular-nums">{formatRupiah(totals.revenue)}</dd></div>
            <div><dt className="text-sm text-ink-soft">Laba kotor</dt><dd className="mt-1 text-xl font-semibold tabular-nums">{formatRupiah(totals.revenue - totals.costOfGoodsSold)}</dd></div>
            <div><dt className="text-sm text-ink-soft">Pengeluaran tercatat</dt><dd className="mt-1 text-xl font-semibold tabular-nums">{formatRupiah(totals.expenseTotal)}</dd></div>
            <div><dt className="text-sm text-ink-soft">Hasil setelah biaya tercatat</dt><dd className="mt-1 text-xl font-semibold tabular-nums">{formatRupiah(totals.revenue - totals.costOfGoodsSold - totals.expenseTotal)}</dd></div>
          </dl>
          <dl className="grid gap-3 border-y border-line py-4 text-sm sm:grid-cols-2 xl:grid-cols-4">
            <div><dt className="text-ink-soft">Transaksi pada periode</dt><dd className="font-semibold tabular-nums">{formatNumberId(totals.transactionCount)}</dd></div>
            <div><dt className="text-ink-soft">Utang belum lunas saat ini</dt><dd className="font-semibold tabular-nums">{formatRupiah(totals.unpaidInvoiceTotal)} · {formatNumberId(totals.unpaidInvoiceCount)} faktur</dd></div>
            <div><dt className="text-ink-soft">Stok menipis saat ini</dt><dd className="font-semibold tabular-nums">{formatNumberId(totals.lowStockProducts)} produk</dd></div>
            <div><dt className="text-ink-soft">Stok habis saat ini</dt><dd className="font-semibold tabular-nums">{formatNumberId(totals.outOfStockProducts)} produk</dd></div>
          </dl>
          <section aria-labelledby="outlet-breakdown-title" className="space-y-3">
            <h2 id="outlet-breakdown-title" className="text-lg font-semibold">Rincian per apotek</h2>
            {visible.rows.length === 0 ? <p className="text-sm text-ink-soft">Belum ada apotek yang dapat dilaporkan.</p> : (
              <>
                {totals.transactionCount === 0 && <p className="text-sm text-ink-soft">Belum ada transaksi pada periode ini.</p>}
                <div tabIndex={0} role="region" aria-label="Perbandingan apotek" className="rhs-table-scroll rounded-control border border-line bg-surface px-4">
                  <table className="rhs-data-table w-full min-w-[690px] text-sm">
                    <thead className="text-ink-soft"><tr className="border-b border-line">
                      <th scope="col" className="py-3 pr-4 text-left font-medium">Apotek</th>
                      <th scope="col" className="min-w-36 px-4 py-3 text-right font-medium">Omzet</th>
                      <th scope="col" className="px-4 py-3 text-right font-medium">Transaksi</th>
                      <th scope="col" className="px-4 py-3 text-right font-medium">Laba kotor</th>
                      <th scope="col" className="py-3 pl-4 text-right font-medium">Utang saat ini</th>
                    </tr></thead>
                    <tbody className="divide-y divide-line">
                      {visible.rows.map(row => (
                        <tr key={row.id ?? 'legacy'}>
                          <th scope="row" className="py-3 pr-4 text-left font-semibold">{row.name}</th>
                          <td className={tableNumberCell}>
                            {formatRupiah(row.totals.revenue)}
                            {totals.revenue > 0 && visible.rows.length > 1 && (
                              <div aria-hidden="true" className="mt-1 h-1.5 overflow-hidden rounded-full bg-sunken">
                                <div className="h-full rounded-full bg-action" style={{ width: `${row.totals.revenue * 100 / maxRevenue}%` }} />
                              </div>
                            )}
                          </td>
                          <td className={tableNumberCell}>{formatNumberId(row.totals.transactionCount)}</td>
                          <td className={tableNumberCell}>{formatRupiah(row.totals.revenue - row.totals.costOfGoodsSold)}</td>
                          <td className="py-3 pl-4 text-right tabular-nums whitespace-nowrap">{formatRupiah(row.totals.unpaidInvoiceTotal)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}
