import { useId, useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, GitCompareArrows, Plus, Search } from 'lucide-react';
import type { MarketplaceReferenceSnapshotRowDto, SupplierDto } from '@shared/api-contracts';
import { Pagination } from '@/components/shared/Pagination';
import { marketplaceApi, suppliersApi } from '@/lib/api-client';
import { formatDateId, formatNumberId, formatRupiah } from '@/lib/formatters';
import { OrderLoadState, follow } from './OrderCatalog';
import { control, linkStyle, parseQuantity, primary, secondary, useOrderRead, type OrderSelection, type ReferenceDraftLine } from './order-workspace';
import './OrderReferenceSnapshot.css';

type CatalogNavigation = Record<string, string | undefined>;

function pageNumber(value: string | null) {
  return value && /^[1-9][0-9]{0,8}$/u.test(value) ? Number(value) : 1;
}

const supplierDirectory = { view: 'pbf', refSupplier: undefined, refQ: undefined, refPage: undefined };
const allProducts = { view: 'barang', refSupplier: undefined, refQ: undefined, refPage: undefined };
const backFromCompare = { refCompare: undefined, refComparePage: undefined };
const activeOffers = { view: 'penawaran', supplierId: undefined, activePbf: undefined, q: undefined, page: undefined };

function recorded(value: string) {
  return value.trim() && value.trim() !== '-';
}

function supplierNameKey(name: string) {
  return name.trim().replace(/\s+/gu, ' ').toLocaleLowerCase('id');
}

function SupplierContact({ supplier }: { supplier: SupplierDto | undefined }) {
  const email = supplier?.email.trim();
  const phone = supplier?.phone.trim();
  const dialNumber = phone?.replace(/[\s().-]/gu, '');
  if (!email && !phone) return <p className="text-sm text-ink-soft">Kontak PBF belum tercatat di apotek ini.</p>;

  return <div className="space-y-1 text-sm [overflow-wrap:anywhere]">
    {email && <p>Email <a className={linkStyle} href={`mailto:${encodeURIComponent(email)}`}>{email}</a></p>}
    {phone && <p>Telepon {dialNumber && /^\+?\d+$/u.test(dialNumber)
      ? <a className={linkStyle} href={`tel:${dialNumber}`}>{phone}</a> : phone}</p>}
  </div>;
}

const medicinePlaceholder = '/images/order-medicine-placeholder.webp';

export function OrderReferenceSnapshot({
  scope, params, directory, picked, selections, href, onChange, onPick,
}: {
  scope: string;
  params: URLSearchParams;
  directory: boolean;
  picked: ReferenceDraftLine[];
  selections: OrderSelection[];
  href: (values: CatalogNavigation) => string;
  onChange: (values: CatalogNavigation) => void;
  onPick: (row: MarketplaceReferenceSnapshotRowDto, quantity: number) => void;
}) {
  const supplier = (params.get('refSupplier') ?? '').slice(0, 255);
  const product = (params.get('refCompare') ?? '').slice(0, 512).trim();
  const directoryOnly = directory && !supplier && !product;
  const query = (params.get(directoryOnly ? 'refPbfQ' : 'refQ') ?? '').slice(0, 255).trim();
  const pageKey = product ? 'refComparePage' : 'refPage';
  const page = pageNumber(params.get(pageKey));
  const limitParam = params.get('refLimit');
  const limit = limitParam === '10' ? 10 : limitParam === '50' ? 50 : 25;
  const dataQuery = directoryOnly ? '' : query;
  const catalog = useOrderRead(
    JSON.stringify([scope, 'reference-snapshot', directoryOnly, product, product ? '' : dataQuery, product ? '' : supplier, page, limit]),
    (signal) => marketplaceApi.listReferenceSnapshot(product
      ? { productName: product, page, limit }
      : { q: dataQuery || undefined, supplierName: supplier || undefined, page: directoryOnly ? 1 : page, limit: directoryOnly ? 10 : limit }, signal),
  );
  const contacts = useOrderRead(
    JSON.stringify([scope, 'supplier-contacts', directory]),
    (signal) => directory ? suppliersApi.list(undefined, signal) : Promise.resolve([]),
  );

  function contactFor(name: string) {
    const matches = contacts.data?.filter((entry) => entry.isActive && supplierNameKey(entry.name) === supplierNameKey(name));
    return matches?.length === 1 ? matches[0] : undefined;
  }

  const pickedQuantities = new Map(picked.map((row) => [row.sourceRowId, row.quantityPacks]));
  const offerQuantities = new Map(selections.map((item) => [item.offerVersionId, item.quantityPacks]));
  const suppliers = catalog.data?.suppliers.filter(({ name }) => name.toLocaleLowerCase('id').includes(query.toLocaleLowerCase('id'))) ?? [];
  const heading = product || supplier || (directoryOnly ? 'Direktori PBF' : 'Katalog produk');
  const search = directoryOnly ? 'Cari nama PBF' : supplier ? 'Cari produk di PBF ini' : 'Cari produk atau PBF';

  return <section aria-labelledby="pbf-market-title" className="pbf-market space-y-4">
    {(supplier || product) && <a className={linkStyle} href={href(product ? backFromCompare : supplierDirectory)}
      onClick={(event) => follow(event, () => onChange(product ? backFromCompare : supplierDirectory))}>
      <ArrowLeft size={16} aria-hidden="true" />
      {product ? 'Kembali ke katalog' : 'Kembali ke daftar PBF'}
    </a>}

    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 max-w-full">
        <h2 id="pbf-market-title" className="text-xl font-semibold [overflow-wrap:anywhere]">{heading}</h2>
        <p className="mt-1 text-sm text-ink-soft">{product ? 'Bandingkan harga dan kemasan untuk nama produk yang sama.'
          : directoryOnly ? 'Pilih PBF untuk melihat barang yang tercatat di katalognya.'
          : 'Pilih barang dan PBF untuk disimpan ke draf.'}</p>
      </div>
      {catalog.data && <p className="text-sm tabular-nums text-ink-soft" role="status">
        {directoryOnly ? `${formatNumberId(suppliers.length)} PBF` : `${formatNumberId(catalog.data.meta.totalItems)} pilihan produk`}
      </p>}
    </header>

    {directory && <OrderLoadState {...contacts} label="kontak PBF" />}
    {directory && supplier && !product && contacts.data && <SupplierContact supplier={contactFor(supplier)} />}

    {!product && <div className="flex flex-wrap items-center gap-3">
      <CatalogSearch key={`${directoryOnly}:${supplier}:${query}`} initial={query} label={search} onSearch={(value) =>
        onChange({ [directoryOnly ? 'refPbfQ' : 'refQ']: value || undefined, refPage: undefined })
      } />
      {supplier && <a href={href(allProducts)} className={linkStyle} onClick={(event) => follow(event, () => onChange(allProducts))}>
        Cari di semua PBF
      </a>}
    </div>}

    {catalog.data && <p className="border-y border-line py-2.5 text-sm text-ink-soft">
      Katalog referensi {formatDateId(catalog.data.capturedAt)}.
      {catalog.data.suppliers.some((item) => item.demo) && ' Pilih PBF berlabel Demo untuk mencoba alur surat pesanan.'}
    </p>}

    <OrderLoadState {...catalog} label={directoryOnly ? 'daftar PBF' : 'produk PBF'} />
    {catalog.data && !catalog.data.suppliers.length &&
      <a href={href(activeOffers)} className={secondary} onClick={(event) => follow(event, () => onChange(activeOffers))}>
        Buka penawaran aktif <ArrowRight size={16} aria-hidden="true" />
      </a>}
    {catalog.data && (directoryOnly ? (
      suppliers.length ? <ul className="pbf-market__suppliers">
        {suppliers.map(({ name, rowCount, demo }) => {
          const next = { ...supplierDirectory, refSupplier: name };
          return <li key={name} className="pbf-market__supplier min-w-0">
            <a href={href(next)} onClick={(event) => follow(event, () => onChange(next))} className="block rounded-control hover:underline">
              <strong className="[overflow-wrap:anywhere]">{name}</strong>
              <span className="block text-sm tabular-nums text-ink-soft">{formatNumberId(rowCount)} produk{demo ? ' · Demo' : ' tercatat'}</span>
              <span className="mt-2 inline-flex items-center gap-2 text-sm font-semibold text-action">Lihat katalog <ArrowRight size={16} aria-hidden="true" /></span>
            </a>
            {contacts.data && <SupplierContact supplier={contactFor(name)} />}
          </li>;
        })}
      </ul> : <p role="status" className="py-4 text-sm text-ink-soft">{query ? 'Nama PBF tidak ditemukan. Coba kata pencarian lain.' : 'Belum ada katalog referensi untuk apotek ini.'}</p>
    ) : catalog.data.items.length ? <>
      <ul className={product ? 'pbf-market__comparison' : 'pbf-market__products'}>
        {catalog.data.items.map((row) => {
          const offer = row.activeOffer?.offer;
          const selected = offer ? offerQuantities.get(offer.offerVersionId) : pickedQuantities.get(row.sourceRowId);
          const compare = { refCompare: row.productNameRaw, refComparePage: undefined };
          const shop = { ...supplierDirectory, ...backFromCompare, refSupplier: row.supplierNameRaw };
          const shopLink = <a className="font-medium text-action hover:underline [overflow-wrap:anywhere]"
            href={href(shop)} onClick={(event) => follow(event, () => onChange(shop))}>{row.supplierNameRaw}</a>;
          return <li key={row.sourceRowId} className="pbf-market__product">
            {!product && <img className="pbf-market__photo" src={medicinePlaceholder} alt="" loading="lazy" width={448} height={448} />}
            <div className="pbf-market__details">
              <h3 className="font-semibold leading-snug [overflow-wrap:anywhere]">{product ? shopLink : row.productNameRaw}</h3>
              {!product && <p className="text-sm">{shopLink}</p>}
              <p className="mt-1 flex flex-wrap items-baseline gap-x-2 font-semibold tabular-nums">
                <span>{offer ? formatRupiah(offer.pricePerPack) : recorded(row.offerPriceRaw) ? row.offerPriceRaw : 'Harga belum tercatat'}</span>
                {recorded(row.referencePriceRaw) && row.referencePriceRaw !== row.offerPriceRaw &&
                  <del className="text-xs font-normal text-ink-soft">{row.referencePriceRaw}</del>}
              </p>
              <p className="text-sm text-ink-soft [overflow-wrap:anywhere]">{offer && row.activeOffer
                ? `${formatNumberId(offer.unitsPerPack)} ${row.activeOffer.baseUnit} / ${offer.packageLabel}`
                : recorded(row.packageDisplayRaw) ? row.packageDisplayRaw : 'Kemasan belum tercatat'}
                {recorded(row.discountRaw) && <> · Diskon {row.discountRaw}</>}
              </p>
              {offer?.availablePacks != null ? <p className="text-xs text-ink-soft">Stok simulasi {formatNumberId(offer.availablePacks)} kemasan</p>
                : recorded(row.availabilityRaw) && <p className="text-xs text-ink-soft">Status saat dicatat: {row.availabilityRaw}</p>}
              {row.demo && <p className="text-xs font-semibold text-action">Penawaran demo</p>}
              <div className="pbf-market__actions">
                <CatalogQuantity row={row} selected={selected} onPick={onPick} />
                {!product && <a href={href(compare)} className={linkStyle} onClick={(event) => follow(event, () => onChange(compare))}>
                  <GitCompareArrows size={15} aria-hidden="true" /> Bandingkan PBF
                </a>}
              </div>
            </div>
          </li>;
        })}
      </ul>
      {product && catalog.data.meta.totalItems === 1 && <p className="text-sm text-ink-soft">Nama produk ini hanya ditemukan pada satu pilihan di katalog referensi.</p>}
      <Pagination meta={catalog.data.meta} busy={catalog.loading} onPage={(value) => onChange({ [pageKey]: String(value) })}
        onLimit={(value) => onChange({ refLimit: String(value), [pageKey]: undefined })} />
    </> : <p role="status" className="py-4 text-sm text-ink-soft">
      {product || query || supplier ? 'Belum ada produk yang cocok. Ubah pencarian atau pilih PBF lain.' : 'Belum ada katalog referensi untuk apotek ini.'}
    </p>)}
  </section>;
}

function CatalogSearch({ initial, label, onSearch }: { initial: string; label: string; onSearch: (value: string) => void }) {
  const [text, setText] = useState(initial);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSearch(text.trim());
  }

  return <form className="flex w-full max-w-xl gap-2" onSubmit={submit}>
    <label htmlFor="pbf-market-search" className="sr-only">{label}</label>
    <input id="pbf-market-search" maxLength={255} value={text} onChange={(event) => setText(event.target.value)}
      type="search" placeholder={label} className={`${control} flex-1`} />
    <button className={secondary} type="submit"><Search size={16} aria-hidden="true" /> Cari</button>
  </form>;
}

function CatalogQuantity({ row, selected, onPick }: {
  row: MarketplaceReferenceSnapshotRowDto;
  selected?: number;
  onPick: (row: MarketplaceReferenceSnapshotRowDto, quantity: number) => void;
}) {
  const id = useId();
  const offer = row.activeOffer?.offer;
  const minimum = offer?.minOrderPacks ?? 1;
  const limit = offer ? Math.floor(2147483647 / offer.unitsPerPack) : 2147483647;
  const maximum = Math.min(offer?.availablePacks ?? limit, limit);
  const [value, setValue] = useState(String(selected ?? minimum));
  const quantity = parseQuantity(value);
  const unavailable = row.demo && !offer?.selectable;
  const invalid = quantity === null || quantity < minimum || quantity > maximum;

  return <form className="grid w-full gap-2" onSubmit={(event) => {
    event.preventDefault();
    if (!invalid && !unavailable && quantity !== null) onPick(row, quantity);
  }}>
    {unavailable ? <p className="text-sm text-ink-soft">Penawaran demo belum tersedia. Pilih barang lain.</p> : <>
      <label htmlFor={id} className="flex flex-wrap items-center gap-2 text-sm">
        Jumlah kemasan
        <input id={id} type="number" inputMode="numeric" min={minimum} max={maximum} required
          className={`${control} w-20`} value={value} onChange={(event) => setValue(event.target.value)}
          aria-describedby={invalid ? `${id}-limit` : undefined} />
      </label>
      {invalid && <p id={`${id}-limit`} className="text-xs text-danger-ink">Masukkan jumlah bulat antara {minimum} dan {formatNumberId(maximum)} kemasan.</p>}
      <button type="submit" className={selected ? secondary : primary} disabled={invalid || (selected === quantity)}
        aria-label={`${selected === quantity ? 'Di keranjang' : selected ? 'Simpan jumlah' : 'Tambah ke keranjang'} ${row.productNameRaw} dari ${row.supplierNameRaw}`}>
        <Plus size={15} aria-hidden="true" />
        {selected === quantity ? `${formatNumberId(selected)} di keranjang` : selected ? 'Simpan jumlah' : 'Tambah ke keranjang'}
      </button>
    </>}
  </form>;
}
