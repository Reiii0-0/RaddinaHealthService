import { useState, type FormEvent } from 'react';
import type { DefektaItemDto } from '@shared/api-contracts';
import { procurementApi } from '@/lib/api-client';
import { formatDateId, formatNumberId, formatRupiahCost } from '@/lib/formatters';
import { OrderLoadState } from './OrderCatalog';
import { control, orderScope, parseQuantity, primary, useOrderRead, type OrderLine } from './order-workspace';

export function OrderDefekta({ lines, onStart }: { lines: OrderLine[]; onStart: (lines: OrderLine[], first: string) => void }) {
  const defekta = useOrderRead(`${orderScope()}-defekta`, (signal) => procurementApi.getDefekta(signal));
  return <section aria-labelledby="order-defekta-title" aria-busy={defekta.loading} className="space-y-4">
    <header>
      <h2 id="order-defekta-title" className="text-lg font-semibold">Buku Defekta</h2>
      <p className="mt-1 text-sm text-ink-soft">Pilih obat yang perlu dipesan dan periksa jumlah saran. Harga dari faktur lama hanya untuk rujukan.</p>
    </header>
    <OrderLoadState {...defekta} label="kebutuhan Defekta" />
    {defekta.data && (defekta.data.length
      ? <DefektaForm items={defekta.data} lines={lines} onStart={onStart} />
      : <p className="rounded-panel border border-line bg-surface p-4 text-sm text-ink-soft">Tidak ada kebutuhan dari Buku Defekta saat ini.</p>)}
  </section>;
}

function DefektaForm({ items, lines, onStart }: { items: DefektaItemDto[]; lines: OrderLine[]; onStart: (lines: OrderLine[], first: string) => void }) {
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const count = Object.keys(chosen).length;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next: OrderLine[] = [];
    for (const item of items) {
      if (!(item.medicineId in chosen)) continue;
      const qty = parseQuantity(chosen[item.medicineId]);
      if (!qty) {
        setError(`Jumlah ${item.name} belum valid. Isi sedikitnya 1 ${item.baseUnit} dalam bilangan bulat.`);
        return;
      }
      const current = lines.find((line) => line.medicineId === item.medicineId);
      next.push({
        medicineId: item.medicineId,
        medicineName: item.name,
        baseUnit: item.baseUnit,
        origin: 'DEFEKTA',
        requestedBaseQty: qty,
        selections: current?.selections ?? [],
        selectedOffers: current?.selectedOffers,
      });
    }
    if (next[0]) onStart(next, next[0].medicineId);
  }

  return <form onSubmit={submit} className="space-y-3">
    <ul className="divide-y divide-line rounded-panel border border-line bg-surface">
      {items.map((item) => {
        const checked = item.medicineId in chosen;
        const existing = lines.find((line) => line.medicineId === item.medicineId);
        return <li key={item.medicineId} className="grid gap-3 p-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)]">
          <label className="flex min-h-11 min-w-0 items-start gap-3 text-sm">
            <input type="checkbox" checked={checked} className="mt-1 size-5 shrink-0 accent-action"
              onChange={(event) => {
                setError('');
                const active = event.currentTarget.checked;
                setChosen((previous) => {
                  const next = { ...previous };
                  if (active) next[item.medicineId] = String(existing?.requestedBaseQty ?? item.recommendedOrderQty);
                  else delete next[item.medicineId];
                  return next;
                });
              }} />
            <span className="min-w-0"><span className="block font-semibold [overflow-wrap:anywhere]">{item.name}</span><span className="text-xs text-ink-soft">{item.sku} · Kelas {item.paretoClass}{existing ? ' · Ada di draf' : ''}</span></span>
          </label>
          <div className="text-sm text-ink-soft">
            <p>Stok aktif {formatNumberId(item.currentActiveStock)} {item.baseUnit}</p>
            <p>Titik pesan ulang {formatNumberId(item.reorderPointRop)} {item.baseUnit}</p>
            {item.recommendedSupplier && <p className="mt-1 text-xs [overflow-wrap:anywhere]">
              Faktur {item.recommendedSupplier.supplierName} · {formatRupiahCost(item.recommendedSupplier.lowestCostPerBaseUnit)}/{item.baseUnit} · {formatDateId(item.recommendedSupplier.lastInvoiceDate)}
            </p>}
          </div>
          {checked ? <label className="grid content-start gap-1 text-sm">
            Kebutuhan {item.name} ({item.baseUnit})
            <input className={`${control} w-full tabular-nums`} inputMode="numeric" maxLength={10} value={chosen[item.medicineId]} onChange={(event) => {
              const value = event.currentTarget.value;
              setChosen((previous) => ({ ...previous, [item.medicineId]: value }));
              setError('');
            }} />
            <span className="text-xs text-ink-soft">Saran {formatNumberId(item.recommendedOrderQty)} {item.baseUnit}</span>
          </label> : <p className="text-sm text-ink-soft">Saran {formatNumberId(item.recommendedOrderQty)} {item.baseUnit}</p>}
        </li>;
      })}
    </ul>
    {error && <p role="alert" className="text-sm text-danger-ink">{error}</p>}
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p role="status" className="text-sm text-ink-soft">{formatNumberId(count)} obat dipilih</p>
      <button type="submit" className={primary} disabled={!count}>Bandingkan penawaran</button>
    </div>
  </form>;
}
