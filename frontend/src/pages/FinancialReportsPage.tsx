import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, CalendarDays, RefreshCw } from 'lucide-react';
import type { CreateExpenseRequestDto, ExpenseCategory, FinancialReportDto, PaymentMethod } from '@shared/api-contracts';
import { analyticsApi, expensesApi } from '@/lib/api-client';
import { formatDateId, formatNumberId, formatRupiah } from '@/lib/formatters';
import { AccessibleDialog } from '@/components/shared/AccessibleDialog';

const expenseCategoryLabels: Record<ExpenseCategory, string> = {
  RENT: 'Sewa', UTILITIES: 'Listrik dan air', SALARY: 'Gaji', SUPPLIES: 'Perlengkapan',
  TRANSPORT: 'Transportasi', MAINTENANCE: 'Perawatan', TAX: 'Pajak', OTHER: 'Lainnya',
};

function ExpenseEntryDialog({ onSaved }: { onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  const [expenseDate, setExpenseDate] = useState(jakartaToday());
  const [category, setCategory] = useState<ExpenseCategory>('SUPPLIES');
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('CASH');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      const dto: CreateExpenseRequestDto = {
        expenseDate, category, description: description.trim(), amount: Number(amount), paymentMethod,
      };
      await expensesApi.create(dto);
      setOpen(false);
      setDescription('');
      setAmount('');
      onSaved();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Pengeluaran belum tersimpan. Periksa data lalu coba lagi.');
    } finally {
      setSaving(false);
    }
  };

  return <>
    <button type="button" onClick={() => setOpen(true)} className="inline-flex min-h-10 items-center gap-2 rounded-control bg-action px-4 text-sm font-semibold text-nav-ink hover:bg-action-hover">Catat pengeluaran</button>
    <AccessibleDialog open={open} onClose={() => !saving && setOpen(false)} closeDisabled={saving} labelledBy="expense-entry-title" className="w-full max-w-lg rounded-panel bg-surface p-0 text-ink">
      <header className="border-b border-line px-5 py-4"><h2 id="expense-entry-title" className="text-lg font-semibold">Catat pengeluaran</h2><p className="mt-1 text-sm text-ink-soft">Masukkan biaya operasional apotek yang sudah dibayar.</p></header>
      <form onSubmit={submit} className="space-y-4 p-5">
        {error && <p role="alert" className="rounded-control border border-danger bg-danger-soft p-3 text-sm text-danger-ink">{error}</p>}
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="grid gap-1.5 text-sm font-medium">Tanggal<input required type="date" max={jakartaToday()} value={expenseDate} onChange={(event) => setExpenseDate(event.target.value)} className="h-10 rounded-control border border-line-input bg-surface px-3 font-normal" /></label>
          <label className="grid gap-1.5 text-sm font-medium">Kategori<select value={category} onChange={(event) => setCategory(event.target.value as ExpenseCategory)} className="h-10 rounded-control border border-line-input bg-surface px-3 font-normal">{Object.entries(expenseCategoryLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        </div>
        <label className="grid gap-1.5 text-sm font-medium">Keterangan<input required maxLength={255} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Contoh: tagihan listrik bulan ini" className="h-10 rounded-control border border-line-input bg-surface px-3 font-normal placeholder:text-ink-muted" /></label>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="grid gap-1.5 text-sm font-medium">Jumlah (Rp)<input required type="number" min="1" step="1" value={amount} onChange={(event) => setAmount(event.target.value)} className="h-10 rounded-control border border-line-input bg-surface px-3 text-right font-mono font-normal" /></label>
          <label className="grid gap-1.5 text-sm font-medium">Cara bayar<select value={paymentMethod} onChange={(event) => setPaymentMethod(event.target.value as PaymentMethod)} className="h-10 rounded-control border border-line-input bg-surface px-3 font-normal"><option value="CASH">Tunai</option><option value="QRIS">QRIS</option><option value="DEBIT">Debit</option></select></label>
        </div>
        <footer className="flex justify-end gap-2 border-t border-line pt-4"><button type="button" onClick={() => setOpen(false)} disabled={saving} className="min-h-10 rounded-control border border-line-input px-4 text-sm font-semibold hover:bg-hover">Batal</button><button type="submit" disabled={saving || !description.trim() || !Number(amount)} className="min-h-10 rounded-control bg-action px-4 text-sm font-semibold text-nav-ink hover:bg-action-hover disabled:opacity-50">{saving ? 'Menyimpan...' : 'Simpan pengeluaran'}</button></footer>
      </form>
    </AccessibleDialog>
  </>;
}

function jakartaToday() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
}

function shiftDate(isoDate: string, days: number) {
  const date = new Date(`${isoDate}T12:00:00+07:00`);
  date.setDate(date.getDate() + days);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(date);
}

const money = (value: number) => formatRupiah(value);

export function FinancialReportsPage() {
  const today = useMemo(jakartaToday, []);
  const [dateFrom, setDateFrom] = useState(() => `${jakartaToday().slice(0, 7)}-01`);
  const [dateTo, setDateTo] = useState(today);
  const [draftFrom, setDraftFrom] = useState(dateFrom);
  const [draftTo, setDraftTo] = useState(dateTo);
  const [loadedReport, setLoadedReport] = useState<FinancialReportDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshCount, setRefreshCount] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    analyticsApi.getFinancialReport({ dateFrom, dateTo })
      .then((data) => { if (active) setLoadedReport(data); })
      .catch((failure: unknown) => {
        if (active) setError(failure instanceof Error ? failure.message : 'Laporan belum dapat dimuat. Coba lagi.');
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [dateFrom, dateTo, refreshCount]);

  const applyRange = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (draftFrom > draftTo) {
      setError('Tanggal awal harus sebelum atau sama dengan tanggal akhir.');
      return;
    }
    if (draftFrom === dateFrom && draftTo === dateTo) {
      if (error) setRefreshCount((value) => value + 1);
      return;
    }
    setError('');
    setDateFrom(draftFrom);
    setDateTo(draftTo);
  };

  const quickRange = (days: number) => {
    const from = shiftDate(today, -(days - 1));
    setDraftFrom(from);
    setDraftTo(today);
    setDateFrom(from);
    setDateTo(today);
  };

  const report = loadedReport?.period.dateFrom === dateFrom && loadedReport.period.dateTo === dateTo
    ? loadedReport
    : null;
  const summary = report?.summary;
  const sectionHeading = 'text-lg font-semibold text-ink';

  return (
    <div className="space-y-6">
      <header className="rhs-page-heading">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Laporan keuangan</h1>
          <p className="mt-1 max-w-[72ch] text-sm leading-6 text-ink-soft">Ringkasan penjualan, HPP, laba kotor, pembelian, dan faktur pemasok berdasarkan catatan apotek.</p>
        </div>
        <div className="flex items-center gap-2"><ExpenseEntryDialog onSaved={() => setRefreshCount((value) => value + 1)} /><button type="button" onClick={() => setRefreshCount((value) => value + 1)} className="inline-flex h-10 w-10 items-center justify-center rounded-control border border-line-input bg-surface text-ink hover:bg-hover" aria-label="Muat ulang laporan"><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /></button></div>
      </header>

      <section aria-label="Filter periode" className="rhs-filter-bar justify-between">
        <form onSubmit={applyRange} className="flex flex-wrap items-end gap-3">
          <label className="grid gap-1.5 text-xs font-medium text-ink-soft">
            Dari tanggal
            <input type="date" value={draftFrom} max={draftTo} onChange={(event) => setDraftFrom(event.target.value)} className="h-10 rounded-control border border-line-input bg-surface px-3 text-sm text-ink focus:border-action focus:outline-none focus:ring-2 focus:ring-action/20" />
          </label>
          <label className="grid gap-1.5 text-xs font-medium text-ink-soft">
            Sampai tanggal
            <input type="date" value={draftTo} min={draftFrom} max={today} onChange={(event) => setDraftTo(event.target.value)} className="h-10 rounded-control border border-line-input bg-surface px-3 text-sm text-ink focus:border-action focus:outline-none focus:ring-2 focus:ring-action/20" />
          </label>
          <button type="submit" disabled={!draftFrom || !draftTo} className="inline-flex h-10 items-center gap-2 rounded-control bg-action px-4 text-sm font-semibold text-nav-ink hover:bg-action-hover disabled:opacity-50"><CalendarDays className="h-4 w-4" />Terapkan</button>
        </form>
        <div className="flex flex-wrap gap-2" aria-label="Pilih periode cepat">
          <button type="button" onClick={() => quickRange(7)} className="min-h-10 rounded-control border border-line-input px-3 text-sm font-medium text-ink hover:bg-hover">7 hari</button>
          <button type="button" onClick={() => quickRange(30)} className="min-h-10 rounded-control border border-line-input px-3 text-sm font-medium text-ink hover:bg-hover">30 hari</button>
          <button type="button" onClick={() => { const from = `${today.slice(0, 7)}-01`; setDraftFrom(from); setDraftTo(today); setDateFrom(from); setDateTo(today); }} className="min-h-10 rounded-control border border-line-input px-3 text-sm font-medium text-ink hover:bg-hover">Bulan ini</button>
        </div>
      </section>

      <p className="text-xs text-ink-soft">Periode {dateFrom ? formatDateId(dateFrom) : 'belum dipilih'} sampai {dateTo ? formatDateId(dateTo) : 'belum dipilih'} · zona waktu Jakarta</p>

      {error && (
        <div role="alert" className="flex items-start gap-3 rounded-panel border border-danger bg-danger-soft p-4 text-sm text-danger-ink">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="min-w-0 flex-1">
            <p>{error}</p>
            {report && <p className="mt-1">Angka yang tampil berasal dari pemuatan terakhir untuk periode ini.</p>}
            <button type="button" onClick={() => setRefreshCount((value) => value + 1)} className="mt-2 font-semibold underline underline-offset-2">Coba muat ulang</button>
          </div>
        </div>
      )}

      {loading && !report ? <p role="status" className="py-10 text-center text-sm text-ink-soft">Memuat laporan...</p> : null}
      {loading && report && <p role="status" className="text-sm text-ink-soft">Memuat ulang laporan. Angka yang tampil berasal dari pemuatan terakhir.</p>}
      {!loading && !report && !error && <p className="py-10 text-center text-sm text-ink-soft">Belum ada data untuk periode ini.</p>}

      {summary && (
        <>
          <section aria-label="Ringkasan laporan" className="rhs-financial-summary">
            <div className="rhs-financial-lead"><p className="text-sm text-ink-soft">Omzet penjualan</p><p className="mt-1 tabular-nums text-xl font-semibold text-ink">{money(summary.revenue)}</p><p className="mt-1 text-xs text-ink-muted">{formatNumberId(summary.transactionCount)} transaksi</p></div>
            <div className="rhs-financial-lead"><p className="text-sm text-ink-soft">Laba kotor</p><p className="mt-1 tabular-nums text-xl font-semibold text-action">{money(summary.grossProfit)}</p><p className="mt-1 text-xs text-ink-muted">Margin kotor {formatNumberId(summary.grossMarginPercent)}%</p></div>
            <div><p className="text-sm text-ink-soft">Harga pokok penjualan</p><p className="mt-1 tabular-nums text-xl font-semibold text-ink">{money(summary.costOfGoodsSold)}</p><p className="mt-1 text-xs text-ink-muted">Berdasarkan biaya batch saat terjual</p></div>
            <div><p className="text-sm text-ink-soft">Rata-rata transaksi</p><p className="mt-1 tabular-nums text-xl font-semibold text-ink">{money(summary.averageTransactionValue)}</p><p className="mt-1 text-xs text-ink-muted">Pembelian faktur: {money(summary.purchaseTotal)}</p></div>
            <div><p className="text-sm text-ink-soft">Hasil setelah biaya tercatat</p><p className="mt-1 tabular-nums text-xl font-semibold text-ink">{money(summary.operatingResultAfterRecordedExpenses)}</p><p className="mt-1 text-xs text-ink-muted">Pengeluaran: {money(summary.expenseTotal)}</p></div>
          </section>

          <p className="rounded-control bg-sunken px-4 py-3 text-sm leading-6 text-ink-soft">Hasil setelah biaya hanya memakai pengeluaran yang dicatat di sini. Catat semua biaya operasional agar angka ini mencerminkan kegiatan apotek. Retur dan pembayaran faktur belum memiliki tanggal transaksi tersendiri.</p>

          <section className="space-y-4">
            <h2 className={sectionHeading}>Penjualan per hari</h2>
            <div className="rhs-table-scroll rounded-control border border-line bg-surface px-3" role="region" aria-label="Penjualan per hari" tabIndex={0}>
              <table className="rhs-data-table w-full min-w-[660px] text-sm">
                <thead className="text-left text-xs text-ink-soft"><tr className="border-b border-line"><th className="py-3 pr-4 font-medium">Tanggal</th><th className="py-3 px-4 text-right font-medium">Transaksi</th><th className="py-3 px-4 text-right font-medium">Omzet</th><th className="py-3 px-4 text-right font-medium">HPP</th><th className="py-3 pl-4 text-right font-medium">Laba kotor</th></tr></thead>
                <tbody className="divide-y divide-line">{report?.dailyTrend.map((row) => <tr key={row.date}><td className="py-3 pr-4 text-ink">{formatDateId(row.date)}</td><td className="px-4 py-3 text-right tabular-nums">{formatNumberId(row.transactions)}</td><td className="px-4 py-3 text-right tabular-nums">{money(row.revenue)}</td><td className="px-4 py-3 text-right tabular-nums">{money(row.costOfGoodsSold)}</td><td className="py-3 pl-4 text-right tabular-nums font-medium">{money(row.grossProfit)}</td></tr>)}</tbody>
              </table>
              {report?.dailyTrend.length === 0 && <p className="py-6 text-sm text-ink-soft">Belum ada transaksi penjualan pada periode ini.</p>}
            </div>
          </section>

          <div className="grid grid-cols-1 gap-8 xl:grid-cols-2">
            <section className="space-y-4">
              <h2 className={sectionHeading}>Metode pembayaran</h2>
              <div className="rhs-table-scroll rounded-control border border-line bg-surface px-3" role="region" aria-label="Metode pembayaran" tabIndex={0}><table className="rhs-data-table w-full min-w-[360px] text-sm"><thead className="text-left text-xs text-ink-soft"><tr className="border-b border-line"><th className="py-3 pr-4 font-medium">Metode</th><th className="px-4 py-3 text-right font-medium">Transaksi</th><th className="py-3 pl-4 text-right font-medium">Nilai</th></tr></thead><tbody className="divide-y divide-line">{report?.paymentBreakdown.map((row) => <tr key={row.method}><td className="py-3 pr-4">{{ CASH: 'Tunai', QRIS: 'QRIS', DEBIT: 'Debit' }[row.method]}</td><td className="px-4 py-3 text-right tabular-nums">{formatNumberId(row.transactions)}</td><td className="py-3 pl-4 text-right tabular-nums">{money(row.revenue)}</td></tr>)}</tbody></table>{report?.paymentBreakdown.length === 0 && <p className="py-6 text-sm text-ink-soft">Belum ada pembayaran tercatat.</p>}</div>
            </section>
            <section className="space-y-4">
              <h2 className={sectionHeading}>Obat dengan omzet tertinggi</h2>
              <div className="rhs-table-scroll rounded-control border border-line bg-surface px-3" role="region" aria-label="Obat dengan omzet tertinggi" tabIndex={0}><table className="rhs-data-table w-full min-w-[520px] text-sm"><thead className="text-left text-xs text-ink-soft"><tr className="border-b border-line"><th className="py-3 pr-4 font-medium">Obat</th><th className="px-4 py-3 text-right font-medium">Jumlah</th><th className="py-3 pl-4 text-right font-medium">Omzet</th></tr></thead><tbody className="divide-y divide-line">{report?.topProducts.map((row) => <tr key={row.medicineId}><td className="py-3 pr-4"><span className="block font-medium">{row.medicineName}</span><span className="text-xs text-ink-muted">{row.sku}</span></td><td className="px-4 py-3 text-right tabular-nums">{formatNumberId(row.quantityBase)}</td><td className="py-3 pl-4 text-right tabular-nums">{money(row.revenue)}</td></tr>)}</tbody></table>{report?.topProducts.length === 0 && <p className="py-6 text-sm text-ink-soft">Belum ada obat terjual pada periode ini.</p>}</div>
            </section>
          </div>

          <section className="space-y-4">
            <h2 className={sectionHeading}>Pembelian dari pemasok</h2>
            <div className="flex flex-wrap gap-x-8 gap-y-2 text-sm">
              <p className="text-ink-soft">Total faktur pada periode <strong className="tabular-nums text-ink">{money(summary.purchaseTotal)}</strong></p>
              <p className="text-ink-soft">Utang belum lunas saat ini <strong className="tabular-nums text-ink">{money(summary.unpaidInvoiceTotal)}</strong> ({formatNumberId(summary.unpaidInvoiceCount)} faktur)</p>
              <p className="text-ink-soft">Lewat jatuh tempo sebelum {formatDateId(dateTo)} <strong className="tabular-nums text-danger-ink">{money(summary.overdueInvoiceTotal)}</strong> ({formatNumberId(summary.overdueInvoiceCount)} faktur)</p>
            </div>
            <div className="rhs-table-scroll rounded-control border border-line bg-surface px-3" role="region" aria-label="Pembelian dari pemasok" tabIndex={0}><table className="rhs-data-table w-full min-w-[480px] text-sm"><thead className="text-left text-xs text-ink-soft"><tr className="border-b border-line"><th className="py-3 pr-4 font-medium">Tanggal faktur</th><th className="px-4 py-3 text-right font-medium">Jumlah</th><th className="py-3 pl-4 text-right font-medium">Nilai pembelian</th></tr></thead><tbody className="divide-y divide-line">{report?.purchasesByDay.map((row) => <tr key={row.date}><td className="py-3 pr-4">{formatDateId(row.date)}</td><td className="px-4 py-3 text-right tabular-nums">{formatNumberId(row.count)}</td><td className="py-3 pl-4 text-right tabular-nums">{money(row.total)}</td></tr>)}</tbody></table>{report?.purchasesByDay.length === 0 && <p className="py-6 text-sm text-ink-soft">Tidak ada faktur yang diterbitkan pada periode ini.</p>}</div>
          </section>

          <section className="space-y-4">
            <h2 className={sectionHeading}>Pengeluaran operasional</h2>
            <div className="rhs-table-scroll rounded-control border border-line bg-surface px-3" role="region" aria-label="Pengeluaran operasional" tabIndex={0}><table className="rhs-data-table w-full min-w-[620px] text-sm"><thead className="text-left text-xs text-ink-soft"><tr className="border-b border-line"><th className="py-3 pr-4 font-medium">Tanggal</th><th className="px-4 py-3 font-medium">Kategori</th><th className="px-4 py-3 font-medium">Keterangan</th><th className="px-4 py-3 font-medium">Cara bayar</th><th className="py-3 pl-4 text-right font-medium">Jumlah</th></tr></thead><tbody className="divide-y divide-line">{report?.expenses.map((row) => <tr key={row.id}><td className="py-3 pr-4">{formatDateId(row.expenseDate)}</td><td className="px-4 py-3">{expenseCategoryLabels[row.category]}</td><td className="px-4 py-3">{row.description}</td><td className="px-4 py-3">{{ CASH: 'Tunai', QRIS: 'QRIS', DEBIT: 'Debit' }[row.paymentMethod]}</td><td className="py-3 pl-4 text-right tabular-nums">{money(row.amount)}</td></tr>)}</tbody></table>{report?.expenses.length === 0 && <p className="py-6 text-sm text-ink-soft">Belum ada pengeluaran yang dicatat untuk periode ini.</p>}</div>
          </section>

          <section className="space-y-4">
            <h2 className={sectionHeading}>Faktur belum lunas</h2>
            <div className="rhs-table-scroll rounded-control border border-line bg-surface px-3" role="region" aria-label="Faktur belum lunas" tabIndex={0}><table className="rhs-data-table w-full min-w-[700px] text-sm"><thead className="text-left text-xs text-ink-soft"><tr className="border-b border-line"><th className="py-3 pr-4 font-medium">Nomor faktur</th><th className="px-4 py-3 font-medium">Pemasok</th><th className="px-4 py-3 font-medium">Jatuh tempo</th><th className="px-4 py-3 text-right font-medium">Nilai</th><th className="py-3 pl-4 font-medium">Status</th></tr></thead><tbody className="divide-y divide-line">{report?.outstandingInvoices.map((row) => <tr key={row.id}><td className="py-3 pr-4 font-medium">{row.invoiceNumber}</td><td className="px-4 py-3">{row.supplierName}</td><td className="px-4 py-3">{formatDateId(row.dueDate)}</td><td className="px-4 py-3 text-right tabular-nums">{money(row.totalAmount)}</td><td className="py-3 pl-4"><span className="rounded-full border border-warning-line bg-warning-soft px-2.5 py-1 text-xs font-medium text-warning-ink">Belum lunas</span></td></tr>)}</tbody></table>{report?.outstandingInvoices.length === 0 && <p className="py-6 text-sm text-ink-soft">Tidak ada faktur belum lunas.</p>}</div>
          </section>
        </>
      )}
    </div>
  );
}
