import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, RefreshCw, Search } from 'lucide-react';
import type {
  MarketplaceOfferBlockedReason,
  MarketplaceOfferDto,
  MarketplaceOffersResponseDto,
  MarketplacePurchaseReviewDto,
  MarketplacePurchaseRequestDto,
  MarketplacePurchaseRequestGroupDto,
  MedicineSummaryDto,
  ValidateMarketplaceSelectionResponseDto,
} from '@shared/api-contracts';
import { navigateTo } from '@/components/layout/AppShell';
import { ApiError, marketplaceApi, medicinesApi } from '@/lib/api-client';
import { formatDateId, formatNumberId, formatRupiah, formatRupiahCost } from '@/lib/formatters';
import { useWorstCaseMode } from '@/lib/worst-case-fixtures';
import { useAuthStore } from '@/stores/auth.store';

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
  const reviewToken = params.get('reviewToken') ?? '';
  const requestId = params.get('requestId') ?? '';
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
      {reviewToken ? (
        /^[A-Za-z0-9_-]{20,128}$/u.test(reviewToken)
          ? <PurchaseReviewWorkspace key={reviewToken} token={reviewToken} />
          : <p role="alert" className="border-y border-danger py-4 text-sm text-danger-ink">Review SP tidak dapat dibuka karena token tidak sesuai format. Kembali ke Marketplace PBF dan buat review baru.</p>
      ) : <>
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
        <OfferWorkspace key={`${medicineId}:${origin}:${requested}:${requestId}:${worstCase}`} medicineId={medicineId} origin={origin} initialQuantity={worstCase ? 10_000 : requested} requestId={requestId} worstCase={worstCase} />
      ) : (
        <p className="border-t border-line py-5 text-sm text-ink-soft">
          {rawMedicineId ? 'Penawaran belum bisa dibuka karena ID obat tidak valid. Cari dan pilih kembali obat dari katalog.' : 'Pilih obat dari hasil pencarian untuk melihat penawaran yang sudah terbit.'}
        </p>
      )}
      </>}
    </div>
  );
}

interface OfferWorkspaceProps {
  medicineId: string;
  origin: 'DEFEKTA' | 'MARKETPLACE';
  initialQuantity: number | null;
  requestId: string;
  worstCase: boolean;
}

function OfferWorkspace({ medicineId, origin, initialQuantity, requestId, worstCase }: OfferWorkspaceProps) {
  const user = useAuthStore((state) => state.user);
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
  const [reviewError, setReviewError] = useState('');
  const [openingReview, setOpeningReview] = useState(false);
  const [purchaseRequest, setPurchaseRequest] = useState<MarketplacePurchaseRequestDto | null>(null);

  useEffect(() => {
    if (!requestId || worstCase) {
      setPurchaseRequest(null);
      return;
    }
    let cancelled = false;
    void marketplaceApi.getPurchaseRequest(requestId).then((request) => {
      if (cancelled) return;
      const requirement = request.requirements.find((item) => item.medicineId === medicineId);
      setPurchaseRequest(request);
      if (requirement) setQuantity(String(requirement.notOrderedBaseQty));
    }).catch((error: unknown) => {
      if (!cancelled) setReviewError(errorMessage(error, 'Sisa kebutuhan gagal dimuat karena respons server tidak diterima. Periksa Pesanan terbaru lalu muat ulang.'));
    });
    return () => { cancelled = true; };
  }, [requestId, medicineId, worstCase]);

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
  const excludedSupplierIds = new Set(
    purchaseRequest?.groups.filter((group) => group.purchaseOrderId).map((group) => group.supplierId) ?? [],
  );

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
    setReviewError('');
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

  async function openReview() {
    if (!result?.readyForSpReview || !requested || openingReview) return;
    setOpeningReview(true);
    setReviewError('');
    try {
      const selections = listed.map(({ offer, quantityPacks }) => ({
        offerVersionId: offer.offerVersionId,
        quantityPacks,
      }));
      const review = await marketplaceApi.createPurchaseReview(requestId
        ? { requestId, selections }
        : { origin, requirements: [{ medicineId, requestedBaseQty: requested }], selections });
      navigateTo(`/marketplace?${new URLSearchParams({ reviewToken: review.reviewToken })}`);
    } catch (error) {
      setReviewError(errorMessage(error, 'Review SP gagal dibuat karena respons server tidak diterima. Muat ulang penawaran dan validasi pilihan kembali.'));
      if (error instanceof ApiError && error.errorCode === 'SELECTION_INVALID') reloadOffers();
    } finally {
      setOpeningReview(false);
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
              <OfferRow key={offer.offerVersionId} offer={offer} baseUnit={units} packs={packs[offer.offerVersionId] ?? ''} alreadyOrdered={excludedSupplierIds.has(offer.supplierId)} disabled={loadingOffers || validating || excludedSupplierIds.has(offer.supplierId)} onChange={(value) => {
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
            {result?.readyForSpReview && user?.role === 'PHARMACIST' && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
                <p className="text-sm text-ink-soft">Pilihan lengkap. Harga dan kemasan akan dikunci dari versi penawaran yang tersimpan.</p>
                <button type="button" className={primary} disabled={openingReview} onClick={() => void openReview()}>
                  {openingReview ? 'Menyimpan review…' : 'Tinjau draf SP'}
                </button>
              </div>
            )}
            {result?.readyForSpReview && user?.role !== 'PHARMACIST' && (
              <p className="border-t border-line pt-3 text-sm text-ink-soft">Review dan penerbitan SP memerlukan akun Apoteker.</p>
            )}
            {reviewError && <p role="alert" className="border-t border-danger pt-3 text-sm text-danger-ink">{reviewError}</p>}
          </div>
        </form>
      )}
    </section>
  );
}

function PurchaseReviewWorkspace({ token }: { token: string }) {
  const user = useAuthStore((state) => state.user);
  const [review, setReview] = useState<MarketplacePurchaseReviewDto | null>(null);
  const [request, setRequest] = useState<MarketplacePurchaseRequestDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [issuing, setIssuing] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const canIssue = user?.role === 'PHARMACIST' && Boolean(user.isSipaActive);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    void marketplaceApi.getPurchaseReview(token).then((loadedReview) => {
      if (cancelled) return;
      setReview(loadedReview);
      setRequest(null);
    }).catch((loadError: unknown) => {
      if (!cancelled) setError(errorMessage(loadError, 'Review SP gagal dimuat karena respons server tidak diterima. Kembali ke Marketplace PBF dan buat review baru.'));
    }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [token]);

  async function refreshRequest(requestId: string) {
    const savedRequest = await marketplaceApi.getPurchaseRequest(requestId);
    setRequest(savedRequest);
  }

  async function issue() {
    if (!canIssue || !review || issuing) return;
    setIssuing(true);
    setError('');
    setInfo('');
    try {
      const result = await marketplaceApi.issuePurchaseRequest(
        { reviewToken: token },
        `marketplace-issue-${token}`,
      );
      setRequest(result);
    } catch (issueError) {
      const message = errorMessage(issueError, 'Penerbitan belum menerima hasil akhir. Periksa kebutuhan tersimpan sebelum mengulang.');
      if (issueError instanceof ApiError && issueError.errorCode === 'ISSUE_IN_PROGRESS') {
        setInfo(message);
        if (review.requestId) await refreshRequest(review.requestId).catch(() => undefined);
      } else if (issueError instanceof ApiError && issueError.errorCode === 'REVIEW_ALREADY_CONFIRMED'
        && issueError.details && typeof issueError.details === 'object'
        && typeof (issueError.details as { requestId?: unknown }).requestId === 'string') {
        await refreshRequest((issueError.details as { requestId: string }).requestId).catch(() => setError(message));
      } else {
        setError(message);
      }
    } finally {
      setIssuing(false);
    }
  }

  const backToSelection = () => {
    if (!review) return;
    const first = review.drafts[0]?.items[0];
    if (!first) {
      navigateTo('/marketplace');
      return;
    }
    const requestedBaseQty = review.drafts.flatMap((draft) => draft.items)
      .filter((item) => item.medicineId === first.medicineId)
      .reduce((total, item) => total + item.orderedBaseQty, 0);
    const params = new URLSearchParams({
      origin: review.origin,
      medicineId: first.medicineId,
      requestedBaseQty: String(requestedBaseQty),
      ...(review.requestId ? { requestId: review.requestId } : {}),
    });
    navigateTo(`/marketplace?${params}`);
  };

  return (
    <section aria-labelledby="marketplace-review-heading" className="space-y-5 border-t border-line pt-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="marketplace-review-heading" className="text-lg font-semibold text-ink">Review draf SP</h2>
          <p className="mt-1 text-sm text-ink-soft">Periksa pemasok, jumlah kemasan, isi per kemasan, dan subtotal sebelum menerbitkan.</p>
        </div>
        {review && !request && <button type="button" className={secondary} onClick={backToSelection}>Ubah pilihan</button>}
      </div>
      {loading && <p role="status" className="border-y border-line py-4 text-sm text-ink-soft">Memuat review tersimpan…</p>}
      {error && <p role="alert" className="border-y border-danger py-3 text-sm text-danger-ink">{error}</p>}
      {info && <p role="status" className="border-y border-warn-line py-3 text-sm text-warn-ink">{info}</p>}
      {review && !request && !loading && (
        <>
          <ul className="divide-y divide-line rounded-panel border border-line bg-surface">
            {review.drafts.map((draft) => (
              <li key={draft.supplierId} className="space-y-3 p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <h3 className="break-words text-base font-semibold text-ink">{draft.supplierName}</h3>
                  <p className="text-sm font-semibold tabular-nums text-ink">Subtotal {formatRupiah(draft.subtotal)}</p>
                </div>
                <div className="divide-y divide-line lg:hidden">
                  {draft.items.map((item) => (
                    <div key={`${item.offerVersionId}:${item.medicineId}`} className="py-3 first:pt-0 last:pb-0">
                      <p className="font-medium text-ink">{item.medicineName}</p>
                      <p className="mt-0.5 text-xs text-ink-soft">{item.medicineSku}</p>
                      <dl className="mt-2 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 text-sm">
                        <dt className="text-ink-soft">Jumlah kemasan</dt>
                        <dd className="text-right tabular-nums text-ink">{formatNumberId(item.quantityPacks)} {item.packageLabel}</dd>
                        <dt className="text-ink-soft">Jumlah satuan dasar</dt>
                        <dd className="text-right tabular-nums text-ink">{formatNumberId(item.orderedBaseQty)} {item.baseUnit}</dd>
                        <dt className="text-ink-soft">Harga per kemasan</dt>
                        <dd className="text-right tabular-nums text-ink">{formatRupiah(item.pricePerPack)}</dd>
                        <dt className="font-semibold text-ink">Subtotal</dt>
                        <dd className="text-right font-semibold tabular-nums text-ink">{formatRupiah(item.subtotal)}</dd>
                      </dl>
                    </div>
                  ))}
                </div>
                <div className="hidden overflow-x-auto lg:block">
                  <table className="w-full min-w-[620px] text-left text-sm">
                    <thead className="border-b border-line text-xs text-ink-soft">
                      <tr><th className="py-2 pr-3 font-medium">Obat</th><th className="px-3 py-2 text-right font-medium">Kemasan</th><th className="px-3 py-2 text-right font-medium">Harga / kemasan</th><th className="pl-3 py-2 text-right font-medium">Subtotal</th></tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {draft.items.map((item) => (
                        <tr key={`${item.offerVersionId}:${item.medicineId}`}>
                          <td className="py-3 pr-3"><span className="font-medium text-ink">{item.medicineName}</span><span className="mt-0.5 block text-xs text-ink-soft">{item.medicineSku}</span></td>
                          <td className="px-3 py-3 text-right tabular-nums text-ink">{formatNumberId(item.quantityPacks)} {item.packageLabel}<span className="block text-xs text-ink-soft">{formatNumberId(item.orderedBaseQty)} {item.baseUnit} · {formatNumberId(item.unitsPerPack)} per {item.packageLabel}</span></td>
                          <td className="px-3 py-3 text-right tabular-nums text-ink">{formatRupiah(item.pricePerPack)}</td>
                          <td className="pl-3 py-3 text-right font-semibold tabular-nums text-ink">{formatRupiah(item.subtotal)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-3 border-y border-line py-4">
            <div>
              <p className="text-sm text-ink-soft">Subtotal seluruh SP</p>
              <p className="text-xl font-semibold tabular-nums text-ink">{formatRupiah(review.subtotal)}</p>
              <p className="mt-1 text-xs text-ink-soft">Ongkos kirim belum diketahui.</p>
            </div>
            <button type="button" className={primary} disabled={!canIssue || issuing} onClick={() => void issue()}>
              {issuing ? 'Menerbitkan SP…' : `Terbitkan ${formatNumberId(review.drafts.length)} SP dan kirim email`}
            </button>
          </div>
          {!canIssue && <p className="text-sm text-warn-ink">Penerbitan memerlukan akun Apoteker dengan SIPA aktif. Draf ini tetap tersimpan untuk ditinjau.</p>}
        </>
      )}
      {request && (
        <PurchaseRequestResult request={request} onRefresh={() => void refreshRequest(request.requestId)} onRetryIssue={() => void issue()} canIssue={canIssue} issuing={issuing} />
      )}
    </section>
  );
}

function PurchaseRequestResult({ request, onRefresh, onRetryIssue, canIssue, issuing }: {
  request: MarketplacePurchaseRequestDto;
  onRefresh: () => void;
  onRetryIssue: () => void;
  canIssue: boolean;
  issuing: boolean;
}) {
  const hasIssuing = request.groups.some((group) => group.issueStatus === 'ISSUING');
  const needsFollowUp = request.groups.some((group) => group.issueStatus === 'REVIEW_REQUIRED' || group.issueStatus === 'ISSUE_FAILED');
  const firstRemaining = request.requirements.find((requirement) => requirement.notOrderedBaseQty > 0);
  return (
    <div className="space-y-4 border-t border-line pt-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-ink">Kebutuhan tersimpan · {request.state === 'ALL_ISSUED' ? 'Semua kebutuhan dipesan' : request.state === 'PARTIALLY_ISSUED' ? 'Sebagian SP terbit' : 'Belum ada SP terbit'}</h3>
          <p className="mt-1 text-sm text-ink-soft">{request.requirements.map((item) => `${item.medicineName}: ${formatNumberId(item.orderedBaseQty)} / ${formatNumberId(item.requestedBaseQty)} ${item.baseUnit} dipesan · ${formatNumberId(item.awaitingReceiptBaseQty)} menunggu faktur`).join(' · ')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {hasIssuing && canIssue && <button type="button" className={secondary} disabled={issuing} onClick={onRetryIssue}>{issuing ? 'Memeriksa…' : 'Periksa hasil penerbitan'}</button>}
          <button type="button" className={secondary} onClick={onRefresh}>Muat ulang status</button>
          <button type="button" className={secondary} onClick={() => navigateTo('/defekta')}>Buka Pesanan terbaru</button>
        </div>
      </div>
      <ul className="divide-y divide-line rounded-panel border border-line bg-surface">
        {request.groups.map((group) => <PurchaseRequestGroup key={group.supplierId} group={group} requestId={request.requestId} />)}
      </ul>
      {needsFollowUp && firstRemaining && (
        <button type="button" className={primary} onClick={() => {
          navigateTo(`/marketplace?${new URLSearchParams({
            origin: request.origin,
            requestId: request.requestId,
            medicineId: firstRemaining.medicineId,
            requestedBaseQty: String(firstRemaining.notOrderedBaseQty),
          })}`);
        }}>
          Tinjau ulang sisa {formatNumberId(firstRemaining.notOrderedBaseQty)} {firstRemaining.baseUnit}
        </button>
      )}
    </div>
  );
}

function PurchaseRequestGroup({ group, requestId }: { group: MarketplacePurchaseRequestGroupDto; requestId: string }) {
  const issueLabel = group.issueStatus === 'ISSUED'
    ? `SP terbit · ${group.spNumber ?? 'nomor belum dimuat'}`
    : group.issueStatus === 'ISSUING' ? 'Penerbitan SP sedang berjalan'
      : group.issueStatus === 'REVIEW_REQUIRED' ? 'Penawaran perlu ditinjau ulang'
        : 'Penerbitan SP gagal';
  const emailLabel = group.emailStatus === 'SENT' ? 'Email diterima server'
    : group.emailStatus === 'FAILED' ? 'Email gagal dikirim'
      : group.emailStatus === 'DELIVERY_UNKNOWN' ? 'Hasil email belum pasti'
        : group.emailStatus === 'SENDING' ? 'Email sedang dikirim'
          : group.emailStatus === 'NOT_ATTEMPTED' ? 'Email belum dicoba' : 'Email tidak berlaku';
  return (
    <li className="space-y-3 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h4 className="break-words font-semibold text-ink">{group.supplierName}</h4>
          <p className="mt-1 text-sm text-ink-soft">{issueLabel} · {emailLabel}</p>
          {group.issue && <p role="status" className="mt-2 max-w-[72ch] text-sm text-warn-ink">{group.issue.message}</p>}
          {group.emailIssue && <p role="status" className="mt-2 text-sm text-danger-ink">Kode email {group.emailIssue.code}{group.emailIssue.retryable ? ' · dapat dicoba ulang' : ' · perlu verifikasi sebelum tindakan lain'}</p>}
        </div>
        <p className="text-sm font-semibold tabular-nums text-ink">{formatRupiah(group.subtotal)}</p>
      </div>
      <details className="text-sm">
        <summary className="inline-flex min-h-9 cursor-pointer items-center font-semibold text-action underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action">Lihat rincian {group.spNumber ? `SP ${group.spNumber}` : 'pilihan PBF'}</summary>
        <ul className="mt-3 divide-y divide-line border-y border-line">
          {group.items.map((item) => (
            <li key={`${item.offerVersionId}:${item.medicineId}`} className="flex flex-wrap justify-between gap-3 py-2">
              <span>{item.medicineName} · {formatNumberId(item.orderedBaseQty)} {item.baseUnit}</span>
              <span className="tabular-nums">{formatNumberId(item.quantityPacks)} {item.packageLabel} × {formatRupiah(item.pricePerPack)}</span>
            </li>
          ))}
        </ul>
      </details>
      {group.emailStatus === 'FAILED' && group.purchaseOrderId && (
        <button type="button" className={secondary} onClick={() => navigateTo(`/defekta?purchaseRequest=${requestId}&purchaseOrder=${group.purchaseOrderId}`)}>
          Buka Pesanan terbaru untuk kirim ulang email
        </button>
      )}
    </li>
  );
}

function OfferRow({ offer, baseUnit, packs, disabled, alreadyOrdered, onChange }: {
  offer: MarketplaceOfferDto;
  baseUnit: string;
  packs: string;
  disabled: boolean;
  alreadyOrdered: boolean;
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
        {alreadyOrdered && <p className="mt-2 text-xs font-semibold text-ink-soft">PBF ini sudah memiliki SP pada kebutuhan ini.</p>}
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
