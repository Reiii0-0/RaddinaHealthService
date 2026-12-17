import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, RefreshCw, Search } from 'lucide-react';
import type {
  MarketplaceOfferBlockedReason,
  MarketplaceOfferDto,
  MarketplaceOffersResponseDto,
  MedicineSummaryDto,
  ValidateMarketplaceSelectionResponseDto,
} from '@shared/api-contracts';
import { navigateTo } from '@/components/layout/AppShell';
import { ApiError, marketplaceApi, medicinesApi } from '@/lib/api-client';
import { formatDateId, formatNumberId, formatRupiah, formatRupiahCost } from '@/lib/formatters';
import { useWorstCaseMode } from '@/lib/worst-case-fixtures';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const control = 'min-h-10 rounded-control border border-line-input bg-surface px-3 text-sm text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action disabled:opacity-50';
const secondary = `${control} inline-flex items-center justify-center gap-2 font-semibold hover:bg-hover`;
const primary = 'min-h-10 rounded-control bg-action px-4 text-sm font-semibold text-nav-ink hover:bg-action-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action focus-visible:ring-offset-2 disabled:opacity-50';

const blockedLabels: Record<MarketplaceOfferBlockedReason, string> = {
  OFFER_EXPIRED: 'Kedaluwarsa',
  SUPPLIER_INACTIVE: 'PBF nonaktif',
  MEDICINE_NOT_ACTIVE: 'Obat nonaktif',
  MAPPING_CHANGED: 'Padanan berubah',
  OUT_OF_STOCK: 'Stok nol',
  MIN_ORDER_EXCEEDS_AVAILABILITY: 'Stok di bawah minimum beli',
};

function parseQuantity(value: string | null | undefined): number | null {
  if (!value || !/^\d+$/u.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed <= 2_147_483_647 ? parsed : null;
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof ApiError ? error.message : fallback;
}

function issueMessages(error: unknown): string[] {
  if (!(error instanceof ApiError) || !error.details || typeof error.details !== 'object') return [];
  const { issues } = error.details as { issues?: unknown };
  if (!Array.isArray(issues)) return [];
  return issues.flatMap((issue) =>
    issue && typeof issue.message === 'string' ? [issue.message] : [],
  );
}

const sampleMedicine = {
  id: '55555555-5555-4555-8555-555555555555',
  name: 'Parasetamol 500 mg tablet salut selaput kemasan distribusi wilayah Indonesia Timur',
  sku: 'SIMULASI-PCT-500-REGIONAL',
};

function sampleOffers(medicineId: string): MarketplaceOffersResponseDto {
  const common = {
    packageLabel: 'kotak',
    unitsPerPack: 100,
    minOrderPacks: 10,
    observedAt: '2026-12-16T03:00:00.000Z',
    validUntil: '2026-12-18T16:59:59.000Z',
    selectable: true,
    blockedReason: null,
  };
  return {
    medicineId,
    baseUnit: 'tablet',
    asOf: '2026-12-16T04:35:00.000Z',
    offers: [
      { ...common, offerVersionId: 'sample-a', supplierId: 'a', supplierName: 'PBF A Distribusi Farmasi Regional Kepulauan Nusantara', supplierSku: 'PCT-500-DISTRIBUSI-A-218', pricePerPack: 20_000, pricePerBaseUnit: '200.0000', availablePacks: 60, estimatedDeliveryDays: 1, availability: 'REPORTED_AVAILABLE' },
      { ...common, offerVersionId: 'sample-b', supplierId: 'b', supplierName: 'PBF B Logistik Obat Sumatra dan Kepulauan Riau', supplierSku: 'PCT-500-DEPOT-B-611', pricePerPack: 21_000, pricePerBaseUnit: '210.0000', availablePacks: null, estimatedDeliveryDays: null, availability: 'UNREPORTED' },
      { ...common, offerVersionId: 'sample-c', supplierId: 'c', supplierName: 'PBF C Sentra Persediaan Jawa Barat', supplierSku: 'PCT-500-C-003', pricePerPack: 24_000, pricePerBaseUnit: '240.0000', availablePacks: 0, estimatedDeliveryDays: 14, availability: 'REPORTED_ZERO', selectable: false, blockedReason: 'OUT_OF_STOCK' },
      { ...common, offerVersionId: 'sample-d', supplierId: 'd', supplierName: 'PBF D Mitra Pengadaan Regional', supplierSku: 'PCT-500-D-004', pricePerPack: 18_000, pricePerBaseUnit: '180.0000', availablePacks: 90, estimatedDeliveryDays: 7, availability: 'REPORTED_AVAILABLE', selectable: false, validUntil: '2026-12-16T04:00:00.000Z', blockedReason: 'OFFER_EXPIRED' },
    ],
  };
}

export function MarketplaceOffersPage() {
  const [searchParams, setSearchParams] = useState(() => window.location.search);
  const [worstCase] = useWorstCaseMode();
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState<{ term: string } | null>(null);
  const [results, setResults] = useState<Pick<MedicineSummaryDto, 'id' | 'name' | 'sku'>[] | null>(null);
  const [searchError, setSearchError] = useState('');
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    const sync = () => setSearchParams(window.location.search);
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, []);

  useEffect(() => {
    if (!search || worstCase) return;
    const controller = new AbortController();
    setSearching(true);
    setSearchError('');
    setResults(null);
    void medicinesApi.list({ search: search.term, isActive: 'true', limit: 10 }, controller.signal)
      .then((result) => { if (!controller.signal.aborted) setResults(result.items); })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setSearchError(errorMessage(error, 'Pencarian katalog gagal karena respons server tidak diterima. Periksa koneksi lalu cari kembali.'));
        }
      })
      .finally(() => { if (!controller.signal.aborted) setSearching(false); });
    return () => controller.abort();
  }, [search, worstCase]);

  const params = new URLSearchParams(searchParams);
  const rawMedicineId = params.get('medicineId') ?? '';
  const origin = params.get('origin') === 'DEFEKTA' ? 'DEFEKTA' : 'MARKETPLACE';
  const requested = parseQuantity(params.get('requestedBaseQty'));
  const medicineId = worstCase ? sampleMedicine.id : uuidPattern.test(rawMedicineId) ? rawMedicineId : '';

  function selectMedicine(id: string) {
    setSearch(null);
    setResults(null);
    setSearching(false);
    navigateTo(`/marketplace?${new URLSearchParams({ medicineId: id })}`);
  }

  return (
    <div className="mx-auto w-full max-w-[1440px] space-y-7 pb-8">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Marketplace PBF</h1>
          <p className="mt-2 max-w-[70ch] text-sm leading-relaxed text-ink-soft">
            Bandingkan harga dan isi kemasan, lalu bagi kebutuhan obat di antara penawaran PBF yang tersedia.
          </p>
        </div>
        <button type="button" className={secondary} onClick={() => navigateTo('/marketplace-imports')}>Impor penawaran PBF</button>
      </header>
      {worstCase ? (
        <p className="rounded-control border border-warn-line bg-cream px-4 py-3 text-sm text-warn-ink">
          Data simulasi. Jumlah kemasan bisa diubah untuk melihat ringkasan, sedangkan validasi server tersedia di mode data normal.
        </p>
      ) : (
        <section aria-labelledby="marketplace-search-heading" className="space-y-3">
          {origin === 'DEFEKTA' && (
            <button type="button" className={secondary} onClick={() => navigateTo('/defekta')}>
              <ArrowLeft aria-hidden="true" className="h-4 w-4" />
              Kembali ke Defekta
            </button>
          )}
          <form onSubmit={(event) => { event.preventDefault(); setSearch({ term: query.trim() }); }} className="max-w-xl space-y-2">
            <label id="marketplace-search-heading" htmlFor="marketplace-medicine-query" className="block text-sm font-semibold text-ink">Cari obat dalam katalog RHS</label>
            <div className="flex gap-2">
              <input id="marketplace-medicine-query" type="search" maxLength={120} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Nama atau SKU obat" className={`${control} min-w-0 flex-1`} />
              <button type="submit" className={secondary} disabled={!query.trim() || searching}><Search aria-hidden="true" className="h-4 w-4" /> Cari obat</button>
            </div>
          </form>
          {searching && <p role="status" className="text-sm text-ink-soft">Mencari obat aktif di katalog…</p>}
          {searchError && <p role="alert" className="text-sm text-danger-ink">{searchError}</p>}
          {results?.length === 0 && <p role="status" className="text-sm text-ink-soft">Tidak ada obat aktif yang cocok. Coba nama atau SKU lain.</p>}
          {Boolean(results?.length) && (
            <ul className="max-w-xl divide-y divide-line rounded-control border border-line bg-surface">
              {results?.map((medicine) => (
                <li key={medicine.id}>
                  <button type="button" className="w-full break-words px-3 py-2 text-left text-sm font-semibold text-ink hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-action" onClick={() => selectMedicine(medicine.id)}>
                    {medicine.name}<span className="block text-xs font-normal text-ink-soft">{medicine.sku}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {medicineId ? (
        <OfferWorkspace key={`${medicineId}:${origin}:${requested}:${worstCase}`} medicineId={medicineId} origin={origin} initialQuantity={worstCase ? 10_000 : requested} worstCase={worstCase} />
      ) : (
        <p className="border-t border-line py-5 text-sm text-ink-soft">
          {rawMedicineId ? 'Penawaran belum bisa dibuka karena ID obat tidak valid. Cari dan pilih kembali obat dari katalog.' : 'Pilih obat dari hasil pencarian untuk melihat penawaran yang sudah terbit.'}
        </p>
      )}
    </div>
  );
}

interface OfferWorkspaceProps {
  medicineId: string;
  origin: 'DEFEKTA' | 'MARKETPLACE';
  initialQuantity: number | null;
  worstCase: boolean;
}

function OfferWorkspace({ medicineId, origin, initialQuantity, worstCase }: OfferWorkspaceProps) {
  const [quantity, setQuantity] = useState(initialQuantity?.toString() ?? '');
  const [packs, setPacks] = useState<Record<string, string>>({});
  const [data, setData] = useState<MarketplaceOffersResponseDto | null>(() => worstCase ? sampleOffers(medicineId) : null);
  const [medicine, setMedicine] = useState<Pick<MedicineSummaryDto, 'name' | 'sku'> | null>(() => worstCase ? sampleMedicine : null);
  const [offersError, setOffersError] = useState('');
  const [loadingOffers, setLoadingOffers] = useState(!worstCase);
  const [revision, setRevision] = useState(0);
  const [validating, setValidating] = useState(false);
  const [result, setResult] = useState<ValidateMarketplaceSelectionResponseDto | null>(null);
  const [validationError, setValidationError] = useState<{ message: string; issues: string[] } | null>(null);

  useEffect(() => {
    if (worstCase) return;
    const controller = new AbortController();
    setLoadingOffers(true);
    setOffersError('');
    void Promise.all([
      marketplaceApi.listOffers(medicineId, controller.signal),
      medicinesApi.detail(medicineId, controller.signal),
    ]).then(([offers, detail]) => {
      if (controller.signal.aborted) return;
      setData(offers);
      setMedicine(detail);
      setPacks((previous) => Object.fromEntries(
        offers.offers.filter((offer) => offer.selectable && previous[offer.offerVersionId] !== undefined)
          .map((offer) => [offer.offerVersionId, previous[offer.offerVersionId]]),
      ));
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) {
        setData(null);
        setOffersError(errorMessage(error, 'Penawaran tidak dapat dimuat karena respons server tidak diterima. Periksa koneksi lalu muat ulang penawaran.'));
      }
    }).finally(() => { if (!controller.signal.aborted) setLoadingOffers(false); });
    return () => controller.abort();
  }, [medicineId, revision, worstCase]);

  const offers = data?.offers ?? [];
  const requested = parseQuantity(quantity);
  const listed = offers.flatMap((offer) => {
    const quantityPacks = parseQuantity(packs[offer.offerVersionId]);
    return offer.selectable && quantityPacks ? [{ offer, quantityPacks }] : [];
  });
  const allocated = listed.reduce((total, { offer, quantityPacks }) => total + BigInt(offer.unitsPerPack) * BigInt(quantityPacks), 0n);
  const subtotal = listed.reduce((total, { offer, quantityPacks }) => total + BigInt(offer.pricePerPack) * BigInt(quantityPacks), 0n);
  const remaining = BigInt(requested ?? 0) - allocated;
  const supplierCount = new Set(listed.map(({ offer }) => offer.supplierId)).size;
  const units = data?.baseUnit ?? '';
  const validation = result?.requirements[0];

  function updateSelection() {
    setResult(null);
    setValidationError(null);
  }

  function reloadOffers() {
    if (worstCase) return;
    setResult(null);
    setRevision((previous) => previous + 1);
  }

  async function validate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (worstCase || !data || validating || loadingOffers) return;
    if (!requested || offers.some((offer) => packs[offer.offerVersionId] && parseQuantity(packs[offer.offerVersionId]) === null)) {
      setValidationError({
        message: 'Pilihan belum dapat diperiksa karena jumlahnya tidak valid. Isi kebutuhan dengan bilangan bulat positif dan jumlah kemasan dari 0 sampai 2.147.483.647.',
        issues: [],
      });
      return;
    }
    updateSelection();
    setValidating(true);
    try {
      setResult(await marketplaceApi.validateSelection({
        origin,
        requirements: [{ medicineId, requestedBaseQty: requested }],
        selections: listed.map(({ offer, quantityPacks }) => ({ offerVersionId: offer.offerVersionId, quantityPacks })),
      }));
    } catch (error) {
      setValidationError({
        message: errorMessage(error, 'Pilihan gagal diperiksa karena respons server tidak diterima. Periksa koneksi lalu periksa pilihan lagi.'),
        issues: issueMessages(error),
      });
      if (error instanceof ApiError && error.errorCode === 'SELECTION_STALE') reloadOffers();
    } finally {
      setValidating(false);
    }
  }

  return (
    <section aria-labelledby="marketplace-offers-heading" className="min-w-0 space-y-4 border-t border-line pt-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="marketplace-offers-heading" className="break-words text-lg font-semibold text-ink">{medicine?.name ?? 'Penawaran obat'}</h2>
          {medicine && <p className="mt-1 break-words text-sm text-ink-soft">{medicine.sku}{origin === 'DEFEKTA' ? ' · Kebutuhan dari Defekta' : ''}</p>}
        </div>
        {!worstCase && (
          <button type="button" className={secondary} disabled={loadingOffers || validating} onClick={reloadOffers}>
            <RefreshCw aria-hidden="true" className="h-4 w-4" />
            Muat ulang penawaran
          </button>
        )}
      </div>
      {loadingOffers && <p role="status" className="border-y border-line py-5 text-sm text-ink-soft">Memuat penawaran PBF terkini…</p>}
      {offersError && <p role="alert" className="rounded-control border border-danger bg-danger-soft px-4 py-3 text-sm text-danger-ink">{offersError}</p>}
      {!loadingOffers && data && offers.length === 0 && (
        <p className="border-y border-line py-5 text-sm text-ink-soft">Belum ada penawaran terbit untuk obat ini. Pilih obat lain atau terbitkan penawaran yang sudah dipadankan.</p>
      )}
      {data && offers.length > 0 && (
        <form className="space-y-4" onSubmit={(event) => void validate(event)}>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <label className="text-sm font-semibold text-ink" htmlFor="marketplace-requested-quantity">
              Jumlah kebutuhan ({units})
              <input id="marketplace-requested-quantity" className={`${control} mt-1 block w-40 tabular-nums`} inputMode="numeric" maxLength={10} value={quantity} disabled={loadingOffers || validating} onChange={(event) => { setQuantity(event.target.value); updateSelection(); }} />
            </label>
            <p className="text-xs text-ink-soft">Diperiksa {formatDateId(data.asOf, { includeTime: true })} WIB. Stok mengikuti laporan PBF saat observasi.</p>
          </div>
          <ul className="divide-y divide-line rounded-panel border border-line bg-surface">
            {offers.map((offer) => (
              <OfferRow key={offer.offerVersionId} offer={offer} baseUnit={units} packs={packs[offer.offerVersionId] ?? ''} disabled={loadingOffers || validating} onChange={(value) => {
                setPacks((previous) => ({ ...previous, [offer.offerVersionId]: value }));
                updateSelection();
              }} />
            ))}
          </ul>
          <div className="space-y-3 rounded-panel border border-line bg-sunken px-4 py-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div aria-live="polite" className="space-y-1 tabular-nums">
                <p className="text-sm font-semibold text-ink">
                  {validation ? formatNumberId(validation.allocatedBaseQty) : allocated.toLocaleString('id-ID')}{requested ? ` dari ${formatNumberId(requested)}` : ''} {units} · {formatNumberId(result?.supplierCount ?? supplierCount)} PBF · {result ? formatRupiah(result.subtotal) : `Rp ${subtotal.toLocaleString('id-ID')}`}
                </p>
                {requested !== null && (
                  <p className="text-sm text-ink-soft">
                    {remaining < 0n
                      ? `Kelebihan ${(-remaining).toLocaleString('id-ID')} ${units}. Kurangi jumlah kemasan atau sesuaikan kebutuhan.`
                      : remaining > 0n
                        ? `Sisa ${remaining.toLocaleString('id-ID')} ${units} belum dialokasikan.`
                        : result?.readyForSpReview ? 'Pilihan lengkap dan siap untuk review SP.' : 'Seluruh kebutuhan dialokasikan.'}
                  </p>
                )}
                {result?.warnings.map((warning) => <p key={warning.offerVersionId} className="text-sm text-warn-ink">{warning.message}</p>)}
              </div>
              <button type="submit" className={primary} disabled={worstCase || loadingOffers || validating}>
                {validating ? 'Memeriksa pilihan…' : 'Validasi pilihan penawaran'}
              </button>
            </div>
            {validationError && (
              <div role="alert" className="space-y-1 border-t border-danger pt-3 text-sm text-danger-ink">
                <p className="font-semibold">{validationError.message}</p>
                {validationError.issues.length > 0 && <ul className="list-disc space-y-1 pl-5">{validationError.issues.map((issue, index) => <li key={index}>{issue}</li>)}</ul>}
              </div>
            )}
          </div>
        </form>
      )}
    </section>
  );
}

function OfferRow({ offer, baseUnit, packs, disabled, onChange }: {
  offer: MarketplaceOfferDto;
  baseUnit: string;
  packs: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const stockLabel = offer.availability === 'UNREPORTED'
    ? 'Stok belum dilaporkan'
    : offer.availability === 'REPORTED_ZERO' ? 'Stok nol' : `${formatNumberId(offer.availablePacks)} ${offer.packageLabel}`;
  const blocked = offer.blockedReason && offer.blockedReason !== 'OUT_OF_STOCK' ? blockedLabels[offer.blockedReason] : null;
  const parsedPacks = parseQuantity(packs);
  return (
    <li className="grid items-start gap-x-5 gap-y-3 px-4 py-4 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,2.65fr)_minmax(0,0.85fr)]">
      <div className="min-w-0">
        <h3 className="break-words text-sm font-semibold text-ink">{offer.supplierName}</h3>
        <p className="mt-1 break-all text-xs text-ink-soft">{offer.supplierSku}</p>
        {blocked && <p className="mt-2 text-xs font-semibold text-danger-ink">{blocked}</p>}
      </div>
      <dl className="grid min-w-0 grid-cols-2 gap-x-4 gap-y-2 text-sm tabular-nums sm:grid-cols-3">
        <div><dt className="text-xs text-ink-soft">Kemasan</dt><dd className="break-words text-ink">{formatNumberId(offer.unitsPerPack)} {baseUnit} / {offer.packageLabel}</dd></div>
        <div><dt className="text-xs text-ink-soft">Harga per {offer.packageLabel}</dt><dd className="break-words font-semibold text-ink">{formatRupiah(offer.pricePerPack)}</dd><dd className="break-words text-xs text-ink-soft">{formatRupiahCost(offer.pricePerBaseUnit)} / {baseUnit}</dd></div>
        <div><dt className="text-xs text-ink-soft">Minimum beli</dt><dd className="break-words text-ink">{formatNumberId(offer.minOrderPacks)} {offer.packageLabel}</dd></div>
        <div><dt className="text-xs text-ink-soft">Stok PBF</dt><dd className={offer.availability === 'REPORTED_AVAILABLE' ? 'text-ink' : 'font-semibold text-warn-ink'}>{stockLabel}</dd></div>
        <div><dt className="text-xs text-ink-soft">Berlaku sampai</dt><dd className="text-ink">{formatDateId(offer.validUntil, { includeTime: true })} WIB</dd><dd className="text-xs text-ink-soft">Diamati {formatDateId(offer.observedAt, { includeTime: true })} WIB</dd></div>
        <div><dt className="text-xs text-ink-soft">Estimasi kirim</dt><dd className="text-ink">{offer.estimatedDeliveryDays === null ? 'Belum dilaporkan' : `${formatNumberId(offer.estimatedDeliveryDays)} hari`}</dd></div>
      </dl>
      {offer.selectable ? (
        <label htmlFor={`offer-packs-${offer.offerVersionId}`} className="min-w-0 text-xs font-semibold text-ink">
          Jumlah {offer.packageLabel}<span className="sr-only"> untuk {offer.supplierName}, SKU {offer.supplierSku}</span>
          <input id={`offer-packs-${offer.offerVersionId}`} inputMode="numeric" maxLength={10} className={`${control} mt-1 block w-full max-w-32 tabular-nums`} placeholder="0" value={packs} onChange={(event) => onChange(event.target.value)} disabled={disabled} />
          {Boolean(parsedPacks) && <span className="mt-1.5 block break-words font-normal tabular-nums text-ink-soft">{(BigInt(parsedPacks ?? 0) * BigInt(offer.unitsPerPack)).toLocaleString('id-ID')} {baseUnit} · Rp {(BigInt(parsedPacks ?? 0) * BigInt(offer.pricePerPack)).toLocaleString('id-ID')}</span>}
        </label>
      ) : <p className="text-xs font-semibold text-ink-soft">Tidak dapat dipilih</p>}
    </li>
  );
}
