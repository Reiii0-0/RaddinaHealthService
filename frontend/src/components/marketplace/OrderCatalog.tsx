import { useId, useState, type MouseEvent } from 'react';
import { ArrowLeft, Check, Search, SlidersHorizontal } from 'lucide-react';
import type { MarketplaceSupplierDirectoryItemDto } from '@shared/api-contracts';
import { AccessibleDialog } from '@/components/shared/AccessibleDialog';
import { Pagination } from '@/components/shared/Pagination';
import { marketplaceApi } from '@/lib/api-client';
import { formatDateId, formatNumberId, formatRupiah, formatRupiahCost } from '@/lib/formatters';
import './OrderCatalog.css';
import { control, linkStyle, orderError, orderScope, primary, secondary, useOrderRead, uuidPattern } from './order-workspace';

type Filter = 'ALL' | 'SELECTABLE' | 'BLOCKED';
type Sort = 'name' | 'updated';
type Change = (values: Record<string, string | undefined>, trigger?: string) => void;

function pageNumber(value: string | null) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : 1;
}

function pageLimit(value: string | null): 10 | 25 | 50 {
  return value === '10' ? 10 : value === '50' ? 50 : 25;
}

export function OrderLoadState({ loading, error, retry, label }: {
  loading: boolean;
  error?: unknown;
  retry: () => void;
  label: string;
}) {
  if (loading) return <div role="status" className="space-y-3 rounded-panel border border-line bg-surface p-4">
    <p className="text-sm text-ink-soft">Memuat {label}…</p>
    <div aria-hidden="true" className="h-3 w-2/3 rounded-control bg-sunken" />
    <div aria-hidden="true" className="h-3 w-1/2 rounded-control bg-sunken" />
  </div>;
  if (error) return <div className="space-y-2 rounded-panel border border-line bg-surface p-4">
    <p role="alert" className="text-sm text-danger-ink">{orderError(error, `Gagal memuat ${label} karena server tidak merespons. Periksa koneksi lalu muat ulang.`)}</p>
    <button type="button" className={secondary} onClick={retry}>Muat ulang {label}</button>
  </div>;
  return null;
}

const blockedText: Record<string, string> = {
  OFFER_EXPIRED: 'Harga kedaluwarsa',
  SUPPLIER_INACTIVE: 'PBF nonaktif',
  MEDICINE_NOT_ACTIVE: 'Obat nonaktif',
  MAPPING_CHANGED: 'Padanan obat berubah',
  OUT_OF_STOCK: 'Stok nol',
  MIN_ORDER_EXCEEDS_AVAILABILITY: 'Stok di bawah minimum beli',
};

export function offerBlockedText(reason: string | null) {
  return reason ? blockedText[reason] ?? 'Penawaran belum bisa dipilih' : 'Penawaran belum bisa dipilih';
}

function SupplierCard({ item, selected, href, onPick }: {
  item: MarketplaceSupplierDirectoryItemDto;
  selected?: boolean;
  href?: string;
  onPick: () => void;
}) {
  const [logoFailed, setLogoFailed] = useState(false);
  const initials = item.supplierName.trim().split(/\s+/u).slice(0, 2).map((word) => Array.from(word)[0]).join('').toUpperCase();
  const content = <>
    <div className="flex min-w-0 items-start gap-3">
      <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center overflow-hidden rounded-control bg-sunken text-xs font-bold text-action">
        {item.logoUrl && !logoFailed
          ? <img className="size-9 object-contain" src={item.logoUrl} alt="" onError={() => setLogoFailed(true)} />
          : initials}
      </span>
      <span className="min-w-0 flex-1">
        <strong className="block [overflow-wrap:anywhere]">{item.supplierName}</strong>
        {item.location && <span className="block text-xs text-ink-soft">{item.location}</span>}
      </span>
      {selected && <Check size={17} aria-hidden="true" className="shrink-0 text-action" />}
    </div>
    <div className="mt-3 text-sm tabular-nums text-ink-soft">
      {formatNumberId(item.selectableOfferCount)} dari {formatNumberId(item.offerCount)} bisa dipilih
    </div>
    <div className="mt-1 text-xs text-ink-soft">
      {selected ? <strong className="text-action">Terpilih</strong>
        : item.blockedReason ? offerBlockedText(item.blockedReason)
          : item.latestObservedAt ? `Diamati ${formatDateId(item.latestObservedAt, { includeTime: true })} WIB` : null}
    </div>
  </>;
  const classes = `block h-full w-full min-w-0 rounded-panel border p-4 text-left text-ink ${selected ? 'border-action bg-selected' : 'border-line bg-surface hover:bg-hover'}`;
  if (href) return <a id={`pbf-${item.supplierId}`} href={href} onClick={(event) => follow(event, onPick)} className={classes}>{content}</a>;
  return <button id={`pbf-${item.supplierId}`} type="button" className={classes} aria-pressed={Boolean(selected)} onClick={onPick}>{content}</button>;
}

export function follow(event: MouseEvent<HTMLAnchorElement>, action: () => void) {
  if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  action();
}

function SearchForm({ initial, label, placeholder, onSearch }: {
  initial: string;
  label: string;
  placeholder: string;
  onSearch: (value: string) => void;
}) {
  const id = useId();
  const [value, setValue] = useState(initial);
  return <form className="min-w-0 flex-1" role="search" onSubmit={(event) => { event.preventDefault(); onSearch(value.trim()); }}>
    <label htmlFor={id} className="mb-1 block text-sm font-medium text-ink">{label}</label>
    <div className="flex min-w-0 gap-2">
      <input id={id} className={`${control} w-full text-base sm:text-sm`} type="search" value={value} maxLength={120} placeholder={placeholder} onChange={(event) => setValue(event.currentTarget.value)} />
      <button className={primary} type="submit"><Search size={16} aria-hidden="true" /> Cari</button>
    </div>
  </form>;
}

function OrderFilters({ availability, sort, onChange, label = 'Filter katalog' }: {
  availability: Filter;
  sort: Sort;
  onChange: Change;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const filterCount = Number(availability !== 'ALL') + Number(sort !== 'name');
  const fields = <div className="grid gap-3 sm:grid-cols-2">
    <label className="grid gap-1 text-sm font-medium text-ink">Ketersediaan
      <select className={`${control} w-full`} value={availability} onChange={(event) => onChange({ availability: event.currentTarget.value, page: undefined, pbfPage: undefined })}>
        <option value="ALL">Semua</option>
        <option value="SELECTABLE">Bisa dipilih</option>
        <option value="BLOCKED">Tidak bisa dipilih</option>
      </select>
    </label>
    <label className="grid gap-1 text-sm font-medium text-ink">Urutkan
      <select className={`${control} w-full`} value={sort} onChange={(event) => onChange({ sort: event.currentTarget.value, page: undefined, pbfPage: undefined })}>
        <option value="name">Nama A–Z</option>
        <option value="updated">Terbaru diamati</option>
      </select>
    </label>
  </div>;
  return <>
    <div className="hidden xl:block">{fields}</div>
    <button type="button" className={`${secondary} xl:hidden`} onClick={() => setOpen(true)}>
      <SlidersHorizontal aria-hidden="true" size={16} /> Filter{filterCount ? ` (${filterCount})` : ''}
    </button>
    {open && <AccessibleDialog open onClose={() => setOpen(false)} labelledBy="order-filter-title"
      className="m-auto max-h-[90dvh] w-[min(100%-2rem,30rem)] rounded-panel border border-line bg-surface p-5 text-ink">
      <h2 id="order-filter-title" className="mb-4 text-lg font-semibold">{label}</h2>
      {fields}
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <button className={secondary} type="button" onClick={() => onChange({ availability: undefined, sort: undefined, page: undefined, pbfPage: undefined })}>Hapus filter</button>
        <button className={primary} type="button" onClick={() => setOpen(false)}>Lihat hasil</button>
      </div>
    </AccessibleDialog>}
  </>;
}

export function OrderCatalog({ params, onChange, href, onCompare }: {
  params: URLSearchParams;
  onChange: Change;
  href: (values: Record<string, string | undefined>) => string;
  onCompare: (medicineId: string, trigger: string) => void;
}) {
  const inDirectory = params.get('view') === 'pbf';
  const candidate = params.get('supplierId') ?? '';
  const supplierId = uuidPattern.test(candidate) ? candidate : undefined;
  const q = params.get('q') ?? '';
  const pbfQ = params.get('pbfQ') ?? (inDirectory && !supplierId ? q : '');
  const directoryOnly = inDirectory && !supplierId;
  const availabilityParam = params.get('availability');
  const availability: Filter = availabilityParam === 'SELECTABLE' || availabilityParam === 'BLOCKED' ? availabilityParam : 'ALL';
  const sort: Sort = params.get('sort') === 'updated' ? 'updated' : 'name';
  const page = pageNumber(params.get(directoryOnly ? 'pbfPage' : 'page'));
  const limit = pageLimit(params.get(directoryOnly ? 'pbfLimit' : 'limit'));
  const scope = orderScope();
  const suppliers = useOrderRead(
    JSON.stringify([scope, 'pbf', inDirectory, directoryOnly, pbfQ, inDirectory ? '' : q, availability, sort, directoryOnly ? page : 1, directoryOnly ? limit : 10]),
    (signal) => marketplaceApi.listSuppliers({
      q: inDirectory ? pbfQ || undefined : undefined,
      productQ: inDirectory ? undefined : q || undefined,
      availability,
      sort,
      page: directoryOnly ? page : 1,
      limit: directoryOnly ? limit : 10,
    }, signal),
  );
  const catalog = useOrderRead(
    JSON.stringify([scope, 'catalog', directoryOnly, supplierId, q, availability, sort, page, limit]),
    (signal) => directoryOnly ? Promise.resolve(null) : marketplaceApi.listCatalog({ supplierId, q: q || undefined, availability, sort, page, limit }, signal),
  );
  const chosenSupplier = suppliers.data?.items.find((supplier) => supplier.supplierId === supplierId);
  const supplierName = chosenSupplier?.supplierName ?? catalog.data?.items.find((item) => item.referenceOffer?.supplierId === supplierId)?.referenceOffer?.supplierName;
  const reset = () => onChange({ q: undefined, availability: undefined, sort: undefined, page: undefined, supplierId: undefined });
  const allSuppliers = { view: 'pbf', supplierId: undefined, page: undefined, q: undefined, availability: undefined, sort: undefined };

  if (directoryOnly) return <div className="space-y-4">
    <div className="flex flex-wrap items-end gap-3">
      <div className="min-w-0 max-w-xl flex-1">
        <SearchForm key={pbfQ} initial={pbfQ} label="Nama PBF" placeholder="Cari distributor" onSearch={(value) => onChange({ pbfQ: value, q: undefined, pbfPage: undefined })} />
      </div>
      <OrderFilters availability={availability} sort={sort} label="Filter direktori PBF" onChange={onChange} />
    </div>
    <section aria-labelledby="order-directory-title" aria-busy={suppliers.loading} className="space-y-3">
      <h2 id="order-directory-title" className="text-lg font-semibold">Direktori PBF</h2>
      <OrderLoadState {...suppliers} label="direktori PBF" />
      {suppliers.data && (suppliers.data.items.length > 0 ? <>
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {suppliers.data.items.map((item) => {
            const change = { view: 'pbf', supplierId: item.supplierId, q: undefined, page: undefined };
            return <li key={item.supplierId}><SupplierCard item={item} href={href(change)} onPick={() => onChange(change, `pbf-${item.supplierId}`)} /></li>;
          })}
        </ul>
        <Pagination meta={suppliers.data.meta} onPage={(value) => onChange({ pbfPage: String(value) })} onLimit={(value) => onChange({ pbfLimit: String(value), pbfPage: undefined })} />
      </> : <EmptyCatalog query={pbfQ} clear={() => onChange({ pbfQ: undefined, q: undefined, availability: undefined, sort: undefined, pbfPage: undefined })} filtered={Boolean(pbfQ || availability !== 'ALL' || sort !== 'name')} />)}
    </section>
  </div>;

  return <div className="space-y-5">
    {inDirectory && <div className="flex flex-wrap items-center gap-x-4">
      <a href={href(allSuppliers)} className={linkStyle} onClick={(event) => follow(event, () => onChange(allSuppliers))}><ArrowLeft size={16} aria-hidden="true" /> Kembali ke daftar PBF</a>
      {supplierName && <h2 className="text-lg font-semibold [overflow-wrap:anywhere]">{supplierName}</h2>}
    </div>}
    <div className="flex flex-wrap items-end gap-3">
      <SearchForm key={q} initial={q} label="Nama atau SKU" placeholder="Cari obat, SKU RHS, atau SKU PBF" onSearch={(value) => onChange({ q: value, page: undefined })} />
      <OrderFilters availability={availability} sort={sort} onChange={onChange} />
    </div>
    {supplierId && <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="rounded-control bg-selected px-3 py-2 font-semibold">{supplierName ?? 'Satu PBF dipilih'}</span>
      <a href={href({ view: 'barang', supplierId: undefined, page: undefined })} className={linkStyle}
        onClick={(event) => follow(event, () => onChange({ view: 'barang', supplierId: undefined, page: undefined }))}>Cari di semua PBF</a>
    </div>}
    {!inDirectory && <section aria-labelledby="order-shortcuts-heading" className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <h2 id="order-shortcuts-heading" className="text-base font-semibold">{q ? 'PBF dengan penawaran yang cocok' : 'PBF di apotek ini'}</h2>
        <a id="pbf-directory-link" href={href(allSuppliers)} className={linkStyle} onClick={(event) => follow(event, () => onChange(allSuppliers, 'pbf-directory-link'))}>Lihat semua PBF</a>
      </div>
      <OrderLoadState {...suppliers} label="pintasan PBF" />
      {suppliers.data && suppliers.data.items.length > 0 && <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {suppliers.data.items.slice(0, 3).map((item, index) => <li key={item.supplierId} className={index === 0 ? '' : index === 1 ? 'hidden md:block' : 'hidden xl:block'}>
          <SupplierCard item={item} selected={supplierId === item.supplierId} onPick={() => onChange({ view: 'pbf', supplierId: supplierId === item.supplierId ? undefined : item.supplierId, q: undefined, page: undefined }, `pbf-${item.supplierId}`)} />
        </li>)}
      </ul>}
    </section>}
    <section aria-label="Hasil katalog barang" aria-busy={catalog.loading} className="space-y-3">
      <OrderLoadState {...catalog} label="katalog barang" />
      {catalog.data && (catalog.data.items.length > 0 ? <>
        <p role="status" className="text-sm tabular-nums text-ink-soft">{formatNumberId(catalog.data.meta.totalItems)} obat ditemukan</p>
        <div className="rounded-panel border border-line bg-surface">
          <div aria-hidden="true" className="order-catalog-columns order-catalog-header rounded-t-panel border-b border-line bg-sunken px-4 py-2.5 text-xs font-semibold text-ink-soft">
            <span>Obat dan SKU</span><span>Kemasan</span><span className="text-right">Harga acuan</span><span className="text-right">Tindakan</span>
          </div>
          <ul className="divide-y divide-line">
            {catalog.data.items.map((item) => {
              const offer = item.referenceOffer;
              const id = `catalog-${item.medicineId}`;
              return <li key={item.medicineId} className="order-catalog-columns grid gap-3 p-4 sm:items-center">
                <div className="min-w-0">
                  <h3 className="font-semibold [overflow-wrap:anywhere]">{item.medicineName}</h3>
                  <p className="text-xs text-ink-soft [overflow-wrap:anywhere]">{item.sku} · {formatNumberId(item.offerCount)} penawaran</p>
                </div>
                <div className="min-w-0 text-sm text-ink-soft">
                  <span className="mb-1 block text-xs font-medium text-ink-muted xl:hidden">Kemasan acuan</span>
                  {offer ? <><p>{formatNumberId(offer.unitsPerPack)} {item.baseUnit} / {offer.packageLabel}</p>{supplierId && <p className="text-xs [overflow-wrap:anywhere]">SKU PBF {offer.supplierSku}</p>}</> : 'Kemasan belum tersedia'}
                </div>
                <div className="order-catalog-price min-w-0 text-sm tabular-nums">
                  <span className="mb-1 block text-xs font-medium text-ink-muted xl:hidden">Harga acuan</span>
                  {offer?.selectable ? <><p className="font-semibold">{formatRupiah(offer.pricePerPack)} / {offer.packageLabel}</p><p className="text-xs text-ink-soft">{formatRupiahCost(offer.pricePerBaseUnit)} / {item.baseUnit}</p></>
                    : <p className="text-warn-ink">{offerBlockedText(offer?.blockedReason ?? null)}</p>}
                </div>
                <div className="order-catalog-action">
                  <a href={href({ medicineId: item.medicineId })} id={id} className={secondary} onClick={(event) => follow(event, () => onCompare(item.medicineId, id))}>
                    {!offer?.selectable ? 'Lihat rincian' : supplierId ? 'Atur jumlah' : `Bandingkan ${formatNumberId(item.supplierCount)} PBF`}
                  </a>
                </div>
              </li>;
            })}
          </ul>
          <Pagination meta={catalog.data.meta} onPage={(value) => onChange({ page: String(value) })} onLimit={(value) => onChange({ limit: String(value), page: undefined })} />
        </div>
      </> : <EmptyCatalog query={q} supplierName={supplierName} clear={reset} filtered={Boolean(q || supplierId || availability !== 'ALL')} />)}
    </section>
  </div>;
}

function EmptyCatalog({ query, supplierName, filtered, clear }: { query: string; supplierName?: string; filtered: boolean; clear: () => void }) {
  return <div className="space-y-2 rounded-panel border border-line bg-surface p-4">
    <p role="status" className="text-sm text-ink-soft">{filtered
      ? `Tidak ada hasil${query ? ` untuk “${query}”` : ''}${supplierName ? ` di ${supplierName}` : ''}.`
      : 'Belum ada penawaran PBF di apotek ini.'}</p>
    {filtered
      ? <button className={secondary} type="button" onClick={clear}>Hapus filter</button>
      : <a href="/marketplace-imports" className={linkStyle}>Impor penawaran PBF</a>}
  </div>;
}
