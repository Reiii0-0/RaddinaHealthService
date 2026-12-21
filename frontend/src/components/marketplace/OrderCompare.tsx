import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, Minus, Plus } from 'lucide-react';
import type { MarketplaceOfferDto } from '@shared/api-contracts';
import { marketplaceApi, medicinesApi } from '@/lib/api-client';
import { formatDateId, formatNumberId, formatRupiah, formatRupiahCost } from '@/lib/formatters';
import { OrderLoadState, offerBlockedText } from './OrderCatalog';
import { control, linkStyle, orderScope, parseQuantity, primary, secondary, useOrderRead, type OrderLine, type OrderOrigin } from './order-workspace';

function offerQuantityError(offer: MarketplaceOfferDto, raw: string) {
  if (!raw) return '';
  const quantity = parseQuantity(raw);
  if (quantity === null) return 'Jumlah kemasan harus berupa bilangan bulat dari 0 sampai 2.147.483.647.';
  if (!quantity) return '';
  if (quantity < offer.minOrderPacks) return `Pilihan ${formatNumberId(quantity)} di bawah minimum ${formatNumberId(offer.minOrderPacks)} ${offer.packageLabel}. Naikkan jumlah atau pilih PBF lain.`;
  if (offer.availablePacks !== null && quantity > offer.availablePacks) return `Pilihan ${formatNumberId(quantity)} melebihi laporan stok ${formatNumberId(offer.availablePacks)} ${offer.packageLabel}. Kurangi jumlah atau pilih PBF lain.`;
  if (BigInt(quantity) * BigInt(offer.unitsPerPack) > 1_000_000n) return 'Baris ini melebihi 1.000.000 satuan dasar. Kurangi jumlah kemasan.';
  return '';
}

export function OrderCompare({ medicineId, baseline, queue, supplierId, origin, fixedQuantity, excludedSuppliers, onSave, onBack, onSelect, onDirtyChange }: {
  medicineId: string;
  baseline?: OrderLine;
  queue: Array<{ medicineId: string; name: string; baseUnit: string; remaining?: number }>;
  supplierId?: string;
  origin: OrderOrigin;
  fixedQuantity?: number;
  excludedSuppliers: Set<string>;
  onSave: (line: OrderLine) => void;
  onBack: () => void;
  onSelect: (medicineId: string) => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const scope = orderScope();
  const source = useOrderRead(`${scope}-offers-${medicineId}`, (signal) => Promise.all([
    marketplaceApi.listOffers(medicineId, signal),
    medicinesApi.detail(medicineId, signal),
  ]));
  const initialQty = (fixedQuantity ?? baseline?.requestedBaseQty)?.toString() ?? '';
  const initialPacks = Object.fromEntries((baseline?.selections ?? []).map((selection) => [selection.offerVersionId, String(selection.quantityPacks)]));
  const [quantity, setQuantity] = useState(initialQty);
  const [packs, setPacks] = useState<Record<string, string>>(initialPacks);
  const [allSuppliers, setAllSuppliers] = useState(!supplierId || Boolean(baseline?.selections.length));
  const [error, setError] = useState('');
  const dirty = quantity !== initialQty || [...new Set([...Object.keys(packs), ...Object.keys(initialPacks)])].some((id) => (packs[id] || '') !== (initialPacks[id] || ''));
  useEffect(() => {
    onDirtyChange(dirty);
    return () => onDirtyChange(false);
  }, [dirty, onDirtyChange]);

  const data = source.data?.[0];
  const medicine = source.data?.[1];
  const allOffers = data?.offers ?? [];
  const offers = allSuppliers ? allOffers : allOffers.filter((offer) => offer.supplierId === supplierId);
  const eligible = allOffers.filter((offer) => offer.selectable && !excludedSuppliers.has(offer.supplierId));
  const eligibleIds = new Set(eligible.map((offer) => offer.offerVersionId));
  const obsolete = Object.keys(packs).filter((id) => !eligibleIds.has(id) && Boolean(parseQuantity(packs[id])));
  const selected = eligible.flatMap((offer) => {
    const quantityPacks = parseQuantity(packs[offer.offerVersionId]);
    return quantityPacks ? [{ offer, quantityPacks }] : [];
  });
  const requested = parseQuantity(quantity);
  const allocated = selected.reduce((total, { offer, quantityPacks }) => total + BigInt(offer.unitsPerPack) * BigInt(quantityPacks), 0n);
  const subtotal = selected.reduce((total, { offer, quantityPacks }) => total + BigInt(offer.pricePerPack) * BigInt(quantityPacks), 0n);
  const remaining = BigInt(requested ?? 0) - allocated;
  const supplierCount = new Set(selected.map(({ offer }) => offer.supplierId)).size;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!requested) {
      setError(`Kebutuhan belum valid. Isi sedikitnya 1 ${data?.baseUnit ?? 'satuan dasar'} dalam bilangan bulat.`);
      return;
    }
    if (obsolete.length) {
      setError('Pilihan lama sudah tidak berlaku. Hapus pilihan yang berubah lalu pilih harga terbaru.');
      return;
    }
    if (eligible.some((offer) => offerQuantityError(offer, packs[offer.offerVersionId] ?? ''))) {
      setError('Jumlah kemasan belum valid. Periksa petunjuk pada setiap penawaran.');
      return;
    }
    if (remaining < 0n) {
      setError(`Alokasi melebihi kebutuhan sebanyak ${(-remaining).toLocaleString('id-ID')} ${data?.baseUnit}. Kurangi kemasan atau sesuaikan kebutuhan.`);
      return;
    }
    onSave({
      medicineId,
      medicineName: medicine?.name,
      baseUnit: data?.baseUnit,
      origin: baseline?.origin ?? origin,
      requestedBaseQty: requested,
      selections: selected.map(({ offer, quantityPacks }) => ({ offerVersionId: offer.offerVersionId, quantityPacks })),
      selectedOffers: selected.map(({ offer }) => ({
        offerVersionId: offer.offerVersionId,
        supplierId: offer.supplierId,
        supplierName: offer.supplierName,
        packageLabel: offer.packageLabel,
        unitsPerPack: offer.unitsPerPack,
        pricePerPack: offer.pricePerPack,
      })),
    });
  }

  return <section aria-labelledby="order-compare-title" aria-busy={source.loading} className="space-y-4">
    <div>
      <button type="button" className={linkStyle} onClick={onBack}><ArrowLeft size={16} aria-hidden="true" /> Kembali ke hasil</button>
      <h2 id="order-compare-title" tabIndex={-1} className="text-xl font-semibold [overflow-wrap:anywhere]">{medicine?.name ?? 'Bandingkan penawaran'}</h2>
      {medicine && <p className="text-sm text-ink-soft">{medicine.sku} · {data?.baseUnit}</p>}
    </div>
    {queue.length > 1 && <div className="flex flex-wrap gap-2" aria-label="Antrean kebutuhan obat">
      {queue.map((line) => <button key={line.medicineId} type="button" aria-current={line.medicineId === medicineId ? 'true' : undefined}
        className={`${secondary} ${line.medicineId === medicineId ? 'border-action bg-selected' : ''}`} onClick={() => onSelect(line.medicineId)}>
        {line.name}{line.remaining !== undefined ? ` · Sisa ${formatNumberId(line.remaining)} ${line.baseUnit}` : ''}
      </button>)}
    </div>}
    <OrderLoadState {...source} label="penawaran obat" />
    {data && <form onSubmit={submit} className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <label className="grid gap-1 text-sm font-semibold">Kebutuhan ({data.baseUnit})
          <input value={quantity} onChange={(event) => { setQuantity(event.currentTarget.value); setError(''); }}
            readOnly={fixedQuantity !== undefined} inputMode="numeric" maxLength={10} className={`${control} w-44 max-w-full text-base tabular-nums`} />
        </label>
        {!allSuppliers && <button className={secondary} type="button" onClick={() => setAllSuppliers(true)}>Bandingkan PBF lain</button>}
        <button className={linkStyle} type="button" onClick={source.retry}>Muat ulang penawaran</button>
      </div>
      {obsolete.length > 0 && <div className="rounded-control bg-warning-soft p-3 text-sm text-warning-ink">
        <p role="status">{formatNumberId(obsolete.length)} pilihan lama tidak bisa dipakai. Harga, ketersediaan, atau kelayakan PBF telah berubah. Periksa harga terkini sebelum memilih lagi.</p>
        <button type="button" className={secondary + ' mt-2'} onClick={() => {
          setPacks((previous) => Object.fromEntries(Object.entries(previous).filter(([id]) => !obsolete.includes(id))));
          setError('');
        }}>Hapus pilihan yang berubah</button>
      </div>}
      {offers.length === 0 ? <p className="rounded-panel border border-line bg-surface p-4 text-sm text-ink-soft">Tidak ada penawaran untuk obat ini{allSuppliers ? '.' : ' dari PBF terpilih.'}</p> :
        <ul className="divide-y divide-line rounded-panel border border-line bg-surface">
          {offers.map((offer) => <OfferRow key={offer.offerVersionId} offer={offer} baseUnit={data.baseUnit}
            value={packs[offer.offerVersionId] ?? ''} alreadyOrdered={excludedSuppliers.has(offer.supplierId)}
            onChange={(value) => { setPacks((previous) => ({ ...previous, [offer.offerVersionId]: value })); setError(''); }} />)}
        </ul>}
      {error && <p role="alert" className="text-sm text-danger-ink">{error}</p>}
      <div className="order-summary flex flex-wrap items-center justify-between gap-3 rounded-panel border border-line bg-surface p-4">
        <div role="status" className="text-sm tabular-nums">
          {requested ? <p className={remaining < 0n ? 'font-semibold text-danger-ink' : 'font-semibold'}>{remaining < 0n ? 'Kelebihan' : 'Sisa'} {(remaining < 0n ? -remaining : remaining).toLocaleString('id-ID')} {data.baseUnit} · Terpenuhi {allocated.toLocaleString('id-ID')}</p>
            : <p>Isi kebutuhan dalam {data.baseUnit}.</p>}
          <p className="text-ink-soft">{formatNumberId(supplierCount)} PBF · Rp {subtotal.toLocaleString('id-ID')} · Ongkir belum diketahui</p>
        </div>
        <button type="submit" className={`${primary} w-full sm:w-auto`}>{baseline?.selections.length ? 'Perbarui draf' : 'Tambahkan ke draf'}</button>
      </div>
    </form>}
  </section>;
}

function OfferRow({ offer, baseUnit, value, alreadyOrdered, onChange }: {
  offer: MarketplaceOfferDto;
  baseUnit: string;
  value: string;
  alreadyOrdered: boolean;
  onChange: (value: string) => void;
}) {
  const stock = offer.availability === 'UNREPORTED' ? 'Stok belum dilaporkan'
    : offer.availability === 'REPORTED_ZERO' ? 'Stok nol' : `${formatNumberId(offer.availablePacks)} ${offer.packageLabel}`;
  const qty = parseQuantity(value) ?? 0;
  const error = offerQuantityError(offer, value);
  const field = `offer-packs-${offer.offerVersionId}`;
  return <li className="grid items-start gap-x-5 gap-y-3 p-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,2.2fr)_minmax(0,1.05fr)]">
    <div className="min-w-0">
      <h3 className="text-sm font-semibold [overflow-wrap:anywhere]">{offer.supplierName}</h3>
      <p className="mt-1 text-xs text-ink-soft [overflow-wrap:anywhere]">SKU PBF {offer.supplierSku}</p>
      {offer.blockedReason && <p className="mt-1 text-xs font-semibold text-danger-ink">{offerBlockedText(offer.blockedReason)}</p>}
      {alreadyOrdered && <p className="mt-1 text-xs font-semibold text-ink-soft">PBF ini sudah memiliki SP untuk permintaan ini.</p>}
    </div>
    <dl className="grid min-w-0 grid-cols-2 gap-x-4 gap-y-2 text-sm tabular-nums sm:grid-cols-3">
      <div><dt className="text-xs text-ink-soft">Isi kemasan</dt><dd>{formatNumberId(offer.unitsPerPack)} {baseUnit} / {offer.packageLabel}</dd></div>
      <div><dt className="text-xs text-ink-soft">Harga per {offer.packageLabel}</dt><dd className="font-semibold">{formatRupiah(offer.pricePerPack)}</dd><dd className="text-xs text-ink-soft">{formatRupiahCost(offer.pricePerBaseUnit)} / {baseUnit}</dd></div>
      <div><dt className="text-xs text-ink-soft">Minimum beli</dt><dd>{formatNumberId(offer.minOrderPacks)} {offer.packageLabel}</dd></div>
      <div><dt className="text-xs text-ink-soft">Laporan PBF</dt><dd className={offer.availability === 'REPORTED_AVAILABLE' ? '' : 'font-semibold text-warn-ink'}>{stock}</dd></div>
      <div><dt className="text-xs text-ink-soft">Berlaku sampai</dt><dd>{formatDateId(offer.validUntil, { includeTime: true })} WIB</dd><dd className="text-xs text-ink-soft">Diamati {formatDateId(offer.observedAt, { includeTime: true })} WIB</dd></div>
      <div><dt className="text-xs text-ink-soft">Estimasi kirim</dt><dd>{offer.estimatedDeliveryDays === null ? 'Belum dilaporkan' : `${formatNumberId(offer.estimatedDeliveryDays)} hari`}</dd></div>
    </dl>
    {offer.selectable && !alreadyOrdered ? <div className="min-w-0">
      <label htmlFor={field} className="text-sm font-semibold">Jumlah {offer.packageLabel}<span className="sr-only"> untuk {offer.supplierName}, SKU {offer.supplierSku}</span></label>
      <div className="mt-1 flex max-w-52 gap-1">
        <button className={`${secondary} w-11 shrink-0 px-0`} type="button" disabled={qty === 0} aria-label={`Kurangi jumlah ${offer.packageLabel} untuk ${offer.supplierName}`} onClick={() => onChange(String(qty <= offer.minOrderPacks ? 0 : qty - 1))}><Minus size={14} aria-hidden="true" /></button>
        <input id={field} inputMode="numeric" maxLength={10} value={value} placeholder="0" aria-invalid={Boolean(error)} aria-describedby={error ? `${field}-error` : undefined}
          className={`${control} w-full px-1 text-center text-base tabular-nums`} onChange={(event) => onChange(event.currentTarget.value)} />
        <button className={`${secondary} w-11 shrink-0 px-0`} type="button" disabled={offer.availablePacks !== null && qty >= offer.availablePacks} aria-label={`Tambah jumlah ${offer.packageLabel} untuk ${offer.supplierName}`} onClick={() => onChange(String(Math.max(offer.minOrderPacks, qty + 1)))}><Plus size={14} aria-hidden="true" /></button>
      </div>
      {error && <p id={`${field}-error`} className="mt-1 text-xs text-danger-ink">{error}</p>}
      {qty > 0 && <p className="mt-1 text-xs tabular-nums text-ink-soft">{(BigInt(qty) * BigInt(offer.unitsPerPack)).toLocaleString('id-ID')} {baseUnit} · Rp {(BigInt(qty) * BigInt(offer.pricePerPack)).toLocaleString('id-ID')}</p>}
    </div> : <p className="text-sm text-ink-soft">Tidak dapat dipilih</p>}
  </li>;
}
