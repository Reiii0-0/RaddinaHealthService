import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ClipboardList, PackageSearch, Tag, Truck } from 'lucide-react';
import type {
  MarketplacePurchaseReviewDto,
  MarketplacePurchaseRequestDto,
  MarketplacePurchaseRequestGroupDto,
  MarketplaceReferenceSnapshotRowDto,
  ValidateMarketplaceSelectionRequestDto,
  ValidateMarketplaceSelectionResponseDto,
} from '@shared/api-contracts';
import { navigateTo } from '@/components/layout/AppShell';
import { ApiError, marketplaceApi, procurementApi } from '@/lib/api-client';
import { formatDateId, formatNumberId, formatRupiah } from '@/lib/formatters';
import { useAuthStore } from '@/stores/auth.store';
import { ConfirmModal } from '@/components/shared/ConfirmModal';
import { OrderCatalog, OrderLoadState, follow } from '@/components/marketplace/OrderCatalog';
import { OrderCompare } from '@/components/marketplace/OrderCompare';
import { OrderDefekta } from '@/components/marketplace/OrderDefekta';
import { OrderReferenceSnapshot } from '@/components/marketplace/OrderReferenceSnapshot';
import {
  attemptKey,
  linkStyle,
  newDraft,
  orderError,
  orderScope,
  parseQuantity,
  primary,
  readDraft,
  secondary,
  storeDraft,
  useOrderRead,
  type OrderDraft,
  type OrderLine,
  type ReferenceDraftLine,
} from '@/components/marketplace/order-workspace';

const tokenPattern = /^[A-Za-z0-9_-]{20,128}$/u;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const views = [
  { id: 'barang', label: 'Cari barang', icon: PackageSearch },
  { id: 'pbf', label: 'Pilih PBF', icon: Truck },
  { id: 'defekta', label: 'Buku Defekta', icon: ClipboardList },
  { id: 'pesanan', label: 'Pesanan', icon: ClipboardList },
  { id: 'penawaran', label: 'Penawaran aktif', icon: Tag },
] as const;

type OrderView = (typeof views)[number]['id'];

export function MarketplaceOffersPage() {
  const user = useAuthStore((state) => state.user);
  const outletId = useAuthStore((state) => state.outletId);
  const scope = `${user?.id ?? 'guest'}:${outletId ?? 'legacy'}`;
  const [search, setSearch] = useState(() => window.location.search);
  const [draft, setDraft] = useState<OrderDraft>(() => readDraft(scope));
  const [validation, setValidation] = useState<ValidateMarketplaceSelectionResponseDto | null>(null);
  const [draftError, setDraftError] = useState('');
  const [draftStorageWarning, setDraftStorageWarning] = useState('');
  const [validating, setValidating] = useState(false);
  const [openingReview, setOpeningReview] = useState(false);
  const canReview = user?.role === 'PHARMACIST';
  const [compareDirty, setCompareDirty] = useState(false);
  const [discardCompare, setDiscardCompare] = useState(false);
  const [pendingUrl, setPendingUrl] = useState<Record<string, string | undefined> | null>(null);
  const [focusReturn, setFocusReturn] = useState<{ id: string; y: number } | null>(null);
  const importedEntry = useRef('');
  const draftScope = useRef(scope);

  useEffect(() => {
    const sync = () => setSearch(window.location.search);
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, []);

  useEffect(() => {
    if (draftScope.current === scope) return;
    draftScope.current = scope;
    importedEntry.current = '';
    setDraft(readDraft(scope));
    setValidation(null);
    setDraftError('');
    setDraftStorageWarning('');
    setValidating(false);
    setOpeningReview(false);
    setCompareDirty(false);
    setDiscardCompare(false);
    setPendingUrl(null);
    setFocusReturn(null);
    navigateTo('/marketplace', { replace: true });
  }, [scope]);

  useEffect(() => {
    const params = new URLSearchParams(search);
    const origin = params.get('origin') === 'DEFEKTA' ? 'DEFEKTA' : 'MARKETPLACE';
    const ids = params.getAll('medicineId');
    const quantities = params.getAll('requestedBaseQty');
    if (!ids.length || (origin !== 'DEFEKTA' && !quantities.length)) return;
    const signature = JSON.stringify([origin, ids, quantities]);
    if (signature === importedEntry.current) return;
    importedEntry.current = signature;
    const incoming = ids.flatMap((medicineId, index) => {
      const requestedBaseQty = parseQuantity(quantities[index]);
      if (!uuidPattern.test(medicineId) || requestedBaseQty === null || requestedBaseQty < 1) return [];
      return [{ medicineId: medicineId.toLowerCase(), requestedBaseQty }];
    });
    if (!incoming.length) return;
    setDraft((current) => {
      const lines = [...current.lines];
      for (const item of incoming) {
        const existing = lines.findIndex((line) => line.medicineId === item.medicineId);
        const previous = existing >= 0 ? lines[existing] : undefined;
        const line: OrderLine = {
          medicineId: item.medicineId,
          medicineName: previous?.medicineName,
          baseUnit: previous?.baseUnit,
          origin: current.lines.length ? current.origin : origin,
          requestedBaseQty: item.requestedBaseQty,
          selections: previous?.selections ?? [],
          selectedOffers: previous?.selectedOffers,
        };
        if (existing >= 0) lines[existing] = line;
        else lines.push(line);
      }
      const next = { ...current, origin: current.lines.length ? current.origin : origin, lines };
      if (!storeDraft(scope, next)) setDraftStorageWarning('Draf hanya tersimpan selama halaman ini terbuka karena penyimpanan sesi diblokir. Tetap di halaman ini dan lanjutkan alur, atau izinkan penyimpanan sesi sebelum memuat ulang.');
      return next;
    });
  }, [scope, search]);

  useEffect(() => {
    if (!focusReturn) return;
    let frame = 0;
    const focusTarget = () => {
      const target = document.getElementById(focusReturn.id);
      if (!target) return;
      observer.disconnect();
      window.scrollTo({ top: focusReturn.y, behavior: 'instant' as ScrollBehavior });
      frame = window.requestAnimationFrame(() => {
        target.focus({ preventScroll: true });
        setFocusReturn(null);
      });
    };
    const observer = new MutationObserver(focusTarget);
    observer.observe(document.body, { childList: true, subtree: true });
    frame = window.requestAnimationFrame(focusTarget);
    const timeout = window.setTimeout(() => observer.disconnect(), 5000);
    return () => {
      observer.disconnect();
      window.clearTimeout(timeout);
      window.cancelAnimationFrame(frame);
    };
  }, [focusReturn]);

  const params = useMemo(() => new URLSearchParams(search), [search]);
  const rawView = params.get('view') as OrderView | null;
  const view: OrderView = views.some((item) => item.id === rawView) ? rawView! : 'barang';
  const legacySupplierLink = view === 'pbf' && Boolean(params.get('supplierId'));
  const activeCatalog = view === 'penawaran' || legacySupplierLink;
  const activeCatalogParams = new URLSearchParams(params);
  if (legacySupplierLink || params.get('activePbf') === '1') activeCatalogParams.set('view', 'pbf');
  const medicineCandidate = params.get('medicineId') ?? '';
  const medicineId = uuidPattern.test(medicineCandidate) ? medicineCandidate.toLowerCase() : '';
  const reviewToken = params.get('reviewToken') ?? '';
  const requestId = params.get('requestId') ?? '';
  const showDraft = params.get('draft') === '1';
  const isReview = Boolean(reviewToken);

  function buildUrl(values: Record<string, string | undefined>): string {
    const next = new URLSearchParams(window.location.search);
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined) next.delete(key);
      else next.set(key, value);
    }
    return `/marketplace${next.size ? `?${next.toString()}` : ''}`;
  }

  function changeUrl(values: Record<string, string | undefined>, replace = false) {
    navigateTo(buildUrl(values), { replace });
  }

  function requestUrl(values: Record<string, string | undefined>) {
    if (compareDirty) {
      setPendingUrl(values);
      setDiscardCompare(true);
      return;
    }
    changeUrl(values);
  }

  function discardAndContinue() {
    setDiscardCompare(false);
    setCompareDirty(false);
    if (pendingUrl) changeUrl(pendingUrl);
    setPendingUrl(null);
  }

  function changeView(nextView: OrderView) {
    setDraftError('');
    requestUrl(viewEntry(nextView));
  }

  function viewEntry(nextView: OrderView) {
    return { view: nextView, medicineId: undefined, requestedBaseQty: undefined, reviewToken: undefined, requestId: undefined,
      draft: undefined, supplierId: undefined, activePbf: undefined, refCompare: undefined, refComparePage: undefined,
      refSupplier: undefined, refQ: undefined, refPage: undefined, q: undefined, page: undefined };
  }

  function saveDraft(next: OrderDraft) {
    setDraft(next);
    setValidation(null);
    setDraftError('');
    if (!storeDraft(scope, next)) setDraftStorageWarning('Draf hanya tersimpan selama halaman ini terbuka karena penyimpanan sesi diblokir. Tetap di halaman ini dan lanjutkan alur, atau izinkan penyimpanan sesi sebelum memuat ulang.');
    else setDraftStorageWarning('');
  }

  function pickCatalogItem(row: MarketplaceReferenceSnapshotRowDto, quantityPacks: number) {
    if (row.activeOffer) {
      const { medicineId, baseUnit, offer } = row.activeOffer;
      if (!offer.selectable || quantityPacks < offer.minOrderPacks
        || (offer.availablePacks !== null && quantityPacks > offer.availablePacks)) return;
      const previous = draft.lines.find((line) => line.medicineId === medicineId);
      const oldPacks = previous?.selections.find((item) => item.offerVersionId === offer.offerVersionId)?.quantityPacks ?? 0;
      const requestedBaseQty = (previous?.requestedBaseQty ?? 0) + (quantityPacks - oldPacks) * offer.unitsPerPack;
      if (!Number.isSafeInteger(requestedBaseQty) || requestedBaseQty < 1 || requestedBaseQty > 2147483647) return;
      const line: OrderLine = {
        medicineId, baseUnit, medicineName: row.productNameRaw, requestedBaseQty, origin: draft.origin,
        selections: [...(previous?.selections ?? []).filter((item) => item.offerVersionId !== offer.offerVersionId),
          { offerVersionId: offer.offerVersionId, quantityPacks }],
        selectedOffers: [...(previous?.selectedOffers ?? []).filter((item) => item.offerVersionId !== offer.offerVersionId), offer],
      };
      saveDraft({ ...draft, lines: previous
        ? draft.lines.map((item) => item.medicineId === medicineId ? line : item)
        : [...draft.lines, line] });
      return;
    }

    const references = draft.references ?? [];
    const { sourceRowId, productNameRaw, supplierNameRaw, packageDisplayRaw, offerPriceRaw } = row;
    const selection = { sourceRowId, productNameRaw, supplierNameRaw, packageDisplayRaw, offerPriceRaw, quantityPacks };
    saveDraft({ ...draft, references: [...references.filter((item) => item.sourceRowId !== sourceRowId), selection] });
  }

  function saveLine(line: OrderLine) {
    const lines = [...draft.lines];
    const existing = lines.findIndex((item) => item.medicineId === line.medicineId);
    if (existing >= 0) lines[existing] = { ...lines[existing], ...line, origin: draft.origin };
    else lines.push({ ...line, origin: draft.origin });
    saveDraft({ ...draft, lines });
    changeUrl({ view: 'barang', medicineId: undefined, requestedBaseQty: undefined, draft: '1' });
  }

  function startDefekta(lines: OrderLine[], first: string) {
    const origin = draft.lines.length ? draft.origin : 'DEFEKTA';
    const merged = [...draft.lines];
    for (const line of lines) {
      const index = merged.findIndex((item) => item.medicineId === line.medicineId);
      const next = { ...line, origin };
      if (index >= 0) merged[index] = { ...merged[index], ...next, selections: next.selections };
      else merged.push(next);
    }
    saveDraft({ ...draft, origin, lines: merged });
    changeUrl({ view: 'barang', medicineId: first, origin, draft: undefined });
  }

  function beginCompare(id: string, trigger: string) {
    setFocusReturn({ id: trigger, y: window.scrollY });
    changeUrl({ view: 'penawaran', medicineId: id, requestId: undefined, reviewToken: undefined, draft: undefined });
  }

  async function validateDraft() {
    if (validating || !draft.lines.length) return;
    setValidating(true);
    setValidation(null);
    setDraftError('');
    const request: ValidateMarketplaceSelectionRequestDto = {
      origin: draft.origin,
      requirements: draft.lines.map(({ medicineId: id, requestedBaseQty }) => ({ medicineId: id, requestedBaseQty })),
      selections: draft.lines.flatMap((line) => line.selections.map(({ offerVersionId, quantityPacks }) => ({ offerVersionId, quantityPacks }))),
    };
    try {
      const result = await marketplaceApi.validateSelection(request);
      setValidation(result);
      if (!result.readyForSpReview) setDraftError('Pilihan belum lengkap. Periksa sisa kebutuhan setiap obat dan tambahkan penawaran sebelum meninjau SP.');
    } catch (error) {
      setDraftError(orderError(error, 'Pilihan gagal diperiksa karena server tidak merespons. Periksa koneksi, lalu ulangi validasi.'));
    } finally {
      setValidating(false);
    }
  }

  async function createReview() {
    if (!validation?.readyForSpReview || openingReview) return;
    setOpeningReview(true);
    setDraftError('');
    try {
      const selections = draft.lines.flatMap((line) => line.selections.map(({ offerVersionId, quantityPacks }) => ({ offerVersionId, quantityPacks })));
      const review = await marketplaceApi.createPurchaseReview(requestId
        ? { requestId, selections }
        : {
            origin: draft.origin,
            requirements: draft.lines.map(({ medicineId: id, requestedBaseQty }) => ({ medicineId: id, requestedBaseQty })),
            selections,
          });
      changeUrl({ view: undefined, draft: undefined, reviewToken: review.reviewToken, requestId: undefined });
    } catch (error) {
      setDraftError(orderError(error, 'Review SP gagal dibuat karena server tidak merespons. Muat ulang penawaran dan periksa pilihan lagi.'));
    } finally {
      setOpeningReview(false);
    }
  }

  const draftCount = draft.lines.reduce((count, line) => count + Math.max(1, line.selections.length), 0) + (draft.references?.length ?? 0);
  function activeViewChange(values: Record<string, string | undefined>) {
    if (!values.view) return values;
    return { ...values, view: 'penawaran', activePbf: values.view === 'pbf' ? '1' : undefined };
  }
  const queuedLines = draft.lines.map((line) => {
    const allocated = line.selections.reduce((total, selection) => {
      const offer = line.selectedOffers?.find((item) => item.offerVersionId === selection.offerVersionId);
      return total + (offer ? offer.unitsPerPack * selection.quantityPacks : 0);
    }, 0);
    return {
      medicineId: line.medicineId,
      name: line.medicineName ?? 'Obat terpilih',
      baseUnit: line.baseUnit ?? 'satuan dasar',
      remaining: Math.max(0, line.requestedBaseQty - allocated),
    };
  });
  const activeRequest = useOrderRead<MarketplacePurchaseRequestDto | null>(
    `${scope}:${requestId ? `request-${requestId}` : 'no-request'}`,
    (signal) => requestId ? marketplaceApi.getPurchaseRequest(requestId, signal) : Promise.resolve(null),
  );
  const excludedSuppliers = new Set(activeRequest.data?.groups.filter((group) => group.purchaseOrderId).map((group) => group.supplierId) ?? []);
  const activeRequirement = activeRequest.data?.requirements.find((item) => item.medicineId === medicineId);
  const activeLine = draft.lines.find((line) => line.medicineId === medicineId);
  const activeQuantity = requestId ? activeRequirement?.notOrderedBaseQty : undefined;

  return <>
  <main className="mx-auto w-full max-w-[1440px] space-y-4 pb-8 sm:space-y-6">
    <header className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5 md:pe-14">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Order Barang</h1>
        <p className="mt-1 max-w-[70ch] text-sm leading-relaxed text-ink-soft">Cari penawaran obat, bandingkan PBF, dan susun surat pesanan untuk apotek aktif.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {user?.role !== 'CASHIER' && <a href="/marketplace-imports" className={secondary}>Impor penawaran PBF</a>}
        <button type="button" className={primary} onClick={() => requestUrl({ view: 'barang', medicineId: undefined, reviewToken: undefined, requestId: undefined, draft: '1' })}>
          Keranjang ({formatNumberId(draftCount)})
        </button>
      </div>
    </header>

    {!isReview && <nav aria-label="Alur order barang" className="flex flex-wrap gap-1 border-b border-line pb-3 sm:gap-2">
      {views.map(({ id, label, icon: Icon }) => <a key={id} href={buildUrl(viewEntry(id))}
        aria-current={view === id ? 'page' : undefined}
        className={`inline-flex min-h-11 items-center gap-1.5 rounded-control px-2 text-sm font-semibold sm:gap-2 sm:px-3 ${view === id ? 'bg-selected text-action' : 'text-ink-soft hover:bg-hover hover:text-ink'}`}
        onClick={(event) => follow(event, () => changeView(id))}>
        <Icon size={16} aria-hidden="true" />{label}
      </a>)}
    </nav>}

    {isReview ? <PurchaseReviewWorkspace token={reviewToken} /> : requestId && view === 'pesanan' ? (
      <PurchaseRequestDetail source={activeRequest} onBack={() => changeUrl({ requestId: undefined })} onContinue={(request) => {
        const lines: OrderLine[] = request.requirements.filter((item) => item.notOrderedBaseQty > 0).map((item) => ({
          medicineId: item.medicineId,
          medicineName: item.medicineName,
          baseUnit: item.baseUnit,
          origin: request.origin,
          requestedBaseQty: item.notOrderedBaseQty,
          selections: [],
          selectedOffers: [],
        }));
        saveDraft({ version: 1, origin: request.origin, lines, references: draft.references });
        const next = lines[0];
        if (next) changeUrl({ view: 'barang', requestId: request.requestId, medicineId: next.medicineId, draft: undefined });
      }} />
    ) : view === 'pesanan' ? <PurchaseRequestsPage /> : showDraft ? (
      <OrderDraftPanel draft={draft} validation={validation} error={draftError} validating={validating} openingReview={openingReview}
        storageWarning={draftStorageWarning}
        onReferenceChange={(line) => saveDraft({ ...draft, references: (draft.references ?? []).map((item) => item.sourceRowId === line.sourceRowId ? line : item) })}
        onReferenceRemove={(id) => saveDraft({ ...draft, references: (draft.references ?? []).filter((item) => item.sourceRowId !== id) })}
        onEdit={(id, trigger) => { setFocusReturn({ id: trigger, y: window.scrollY }); requestUrl({ view: 'barang', medicineId: id, draft: undefined }); }}
        onRemove={(id) => saveDraft({ ...draft, lines: draft.lines.filter((line) => line.medicineId !== id) })}
        onAddAnother={() => requestUrl(viewEntry('barang'))}
        canReview={canReview}
        onValidate={() => void validateDraft()} onReview={() => void createReview()} />
    ) : medicineId ? (
      <>
        {requestId && !activeRequest.data ? <OrderLoadState {...activeRequest} label="sisa kebutuhan pesanan" /> :
          <OrderCompare medicineId={medicineId} baseline={activeLine} queue={queuedLines} supplierId={params.get('supplierId') ?? undefined}
            key={`${medicineId}:${requestId}:${activeLine?.requestedBaseQty ?? ''}:${activeLine?.selections.length ?? 0}`}
            origin={draft.origin} fixedQuantity={activeQuantity} excludedSuppliers={excludedSuppliers}
            onSave={saveLine} onBack={() => requestUrl({ medicineId: undefined, requestedBaseQty: undefined, draft: '1' })}
            onSelect={(id) => requestUrl({ medicineId: id })} onDirtyChange={setCompareDirty} />}
      </>
    ) : view === 'defekta' ? <OrderDefekta lines={draft.lines} onStart={startDefekta} /> : activeCatalog ? (
      <OrderCatalog params={activeCatalogParams} href={(values) => buildUrl(activeViewChange(values))} onChange={(values, trigger) => {
        if (values.medicineId) beginCompare(values.medicineId, trigger ?? `catalog-${values.medicineId}`);
        else {
          if (trigger) setFocusReturn({ id: trigger, y: window.scrollY });
          changeUrl(activeViewChange(values));
        }
      }} onCompare={(id, trigger) => beginCompare(id, trigger)} />
    ) : <OrderReferenceSnapshot scope={scope} params={params} directory={view === 'pbf'} picked={draft.references ?? []}
      selections={draft.lines.flatMap((line) => line.selections)} href={buildUrl} onChange={changeUrl} onPick={pickCatalogItem} />}
  </main>
  <ConfirmModal isOpen={discardCompare} title="Buang perubahan pilihan?"
    description="Jumlah yang sedang diubah belum masuk ke draf. Lanjutkan mengedit atau buang perubahan lalu pindah halaman."
    confirmLabel="Buang perubahan" cancelLabel="Lanjutkan mengedit" variant="warning"
    onCancel={() => { setDiscardCompare(false); setPendingUrl(null); }} onConfirm={discardAndContinue} />
  </>;
}

function OrderDraftPanel({ draft, validation, error, validating, openingReview, storageWarning, canReview, onEdit, onRemove, onAddAnother, onValidate, onReview, onReferenceChange, onReferenceRemove }: {
  draft: OrderDraft;
  validation: ValidateMarketplaceSelectionResponseDto | null;
  error: string;
  validating: boolean;
  openingReview: boolean;
  storageWarning: string;
  canReview: boolean;
  onEdit: (medicineId: string, trigger: string) => void;
  onRemove: (medicineId: string) => void;
  onAddAnother: () => void;
  onValidate: () => void;
  onReview: () => void;
  onReferenceChange: (line: ReferenceDraftLine) => void;
  onReferenceRemove: (id: string) => void;
}) {
  const subtotalBySupplier = new Map<string, { name: string; subtotal: bigint }>();
  for (const line of draft.lines) {
    for (const selection of line.selections) {
      const display = line.selectedOffers?.find((offer) => offer.offerVersionId === selection.offerVersionId);
      if (!display) continue;
      const previous = subtotalBySupplier.get(display.supplierId);
      subtotalBySupplier.set(display.supplierId, {
        name: display.supplierName,
        subtotal: (previous?.subtotal ?? 0n) + BigInt(display.pricePerPack) * BigInt(selection.quantityPacks),
      });
    }
  }
  return <section className="space-y-4" aria-labelledby="order-draft-title">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <h2 id="order-draft-title" className="text-xl font-semibold">Keranjang order</h2>
      <button type="button" className={secondary} onClick={onAddAnother}>Tambah obat</button>
    </div>
    {!!draft.references?.length && <section aria-labelledby="reference-draft-title" className="space-y-3">
      <div>
        <h3 id="reference-draft-title" className="font-semibold">Pilihan katalog PBF</h3>
        <p className="text-sm text-ink-soft">Barang referensi tersimpan dengan PBF dan jumlah pilihan. Bagian ini belum memiliki penawaran terverifikasi untuk surat pesanan.</p>
      </div>
      <ul className="divide-y divide-line rounded-panel border border-line bg-surface">
        {draft.references.map((line) => <li key={line.sourceRowId} className="flex flex-wrap items-center gap-x-4 gap-y-3 p-4">
          <div className="min-w-[min(100%,12rem)] flex-1 [overflow-wrap:anywhere]">
            <p className="font-semibold">{line.productNameRaw}</p>
            <p className="text-sm text-ink-soft">{line.supplierNameRaw} · {line.packageDisplayRaw} · {line.offerPriceRaw}</p>
          </div>
          <label className="grid gap-1 text-xs text-ink-soft" htmlFor={`reference-packs-${line.sourceRowId}`}>Jumlah kemasan
            <input id={`reference-packs-${line.sourceRowId}`} className="min-h-11 w-24 rounded-control border border-line-input px-2 text-sm text-ink"
              type="number" min={1} max={2147483647} defaultValue={line.quantityPacks} onBlur={(event) => {
                const quantityPacks = parseQuantity(event.currentTarget.value);
                if (!quantityPacks) event.currentTarget.value = String(line.quantityPacks);
                else if (quantityPacks !== line.quantityPacks) onReferenceChange({ ...line, quantityPacks });
              }} />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={secondary} onClick={() => onReferenceRemove(line.sourceRowId)}>Hapus pilihan</button>
          </div>
        </li>)}
      </ul>
    </section>}
    {draft.lines.length ? <ul className="divide-y divide-line rounded-panel border border-line bg-surface">
      {draft.lines.map((line) => <li id={`draft-line-${line.medicineId}`} key={line.medicineId} className="flex flex-wrap items-start justify-between gap-4 p-4">
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold [overflow-wrap:anywhere]">{line.medicineName ?? 'Obat terpilih'}</h3>
          <p className="mt-1 text-sm tabular-nums text-ink-soft">Kebutuhan {formatNumberId(line.requestedBaseQty)} {line.baseUnit ?? 'satuan dasar'} · {line.selections.length} pilihan kemasan</p>
          {line.selections.length > 0 && <ul className="mt-2 space-y-1 text-sm">
            {line.selections.map((selection) => {
              const offer = line.selectedOffers?.find((item) => item.offerVersionId === selection.offerVersionId);
              return <li key={selection.offerVersionId} className="flex flex-wrap justify-between gap-x-4 gap-y-1 text-ink-soft">
                <span>{offer?.supplierName ?? 'PBF terpilih'} · {formatNumberId(selection.quantityPacks)} {offer?.packageLabel ?? 'kemasan'} × {offer ? formatRupiah(offer.pricePerPack) : 'harga dimuat saat validasi'}</span>
                {offer && <span className="tabular-nums text-ink">{formatRupiah(offer.pricePerPack * selection.quantityPacks)}</span>}
              </li>;
            })}
          </ul>}
        </div>
        <div className="flex shrink-0 gap-2">
          <button type="button" className={secondary} onClick={(event) => onEdit(line.medicineId, `draft-line-${line.medicineId}`)}>Atur pilihan</button>
          <button type="button" className={secondary} onClick={() => onRemove(line.medicineId)}>Hapus obat</button>
        </div>
      </li>)}
    </ul> : !draft.references?.length && <p className="rounded-panel border border-line bg-surface p-5 text-sm text-ink-soft">Draf masih kosong. Cari obat, pilih dari PBF, atau mulai dari Buku Defekta.</p>}
    {storageWarning && <p role="status" className="text-sm text-warn-ink">{storageWarning}</p>}
    {draft.lines.length > 0 && <div className="space-y-3 border-t border-line pt-4">
      {validation && <div role="status" className="space-y-2 text-sm">
        {validation.requirements.map((item) => <p key={item.medicineId} className="tabular-nums">{formatNumberId(item.allocatedBaseQty)} dari {formatNumberId(item.requestedBaseQty)} {item.baseUnit} · sisa {formatNumberId(item.remainingBaseQty)} {item.baseUnit}</p>)}
        <div className="flex flex-wrap justify-between gap-2 border-t border-line pt-3"><span>Subtotal barang · ongkir belum diketahui</span><strong className="tabular-nums">{formatRupiah(validation.subtotal)}</strong></div>
      </div>}
      {!validation && subtotalBySupplier.size > 0 && <div className="space-y-1 text-sm">
        {[...subtotalBySupplier].map(([id, supplier]) => <p key={id} className="flex justify-between gap-3"><span>{supplier.name}</span><span className="tabular-nums">Rp {supplier.subtotal.toLocaleString('id-ID')}</span></p>)}
        <p className="pt-1 text-xs text-ink-soft">Harga ringkasan lokal. Server memeriksa ulang versi sebelum tinjauan.</p>
      </div>}
      {error && <p role="alert" className="text-sm text-danger-ink">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className={secondary} disabled={validating} onClick={onValidate}>{validating ? 'Memeriksa…' : 'Periksa pilihan'}</button>
          <button type="button" className={primary} disabled={!canReview || !validation?.readyForSpReview || openingReview} onClick={onReview}>{openingReview ? 'Membuka tinjauan…' : 'Tinjau draf SP'}</button>
      </div>
      {!canReview && <p className="text-sm text-ink-soft">Pemilik dapat menyusun dan memeriksa draf. Tinjauan SP tersedia untuk Apoteker.</p>}
    </div>}
  </section>;
}

function PurchaseReviewWorkspace({ token }: { token: string }) {
  const user = useAuthStore((state) => state.user);
  const reviewRead = useOrderRead<MarketplacePurchaseReviewDto>(`${orderScope()}-review-${token}`, (signal) => marketplaceApi.getPurchaseReview(token, signal));
  const [request, setRequest] = useState<MarketplacePurchaseRequestDto | null>(null);
  const [issuing, setIssuing] = useState(false);
  const [issueError, setIssueError] = useState('');
  const [issueInfo, setIssueInfo] = useState('');
  const canIssue = user?.role === 'PHARMACIST' && Boolean(user.isSipaActive);
  const review = reviewRead.data;

  async function issue() {
    if (!canIssue || !review || issuing) return;
    setIssuing(true);
    setIssueError('');
    setIssueInfo('');
    try {
      const result = await marketplaceApi.issuePurchaseRequest({ reviewToken: token }, `marketplace-issue-${token}`);
      setRequest(result);
      navigateTo(`/marketplace?${new URLSearchParams({ view: 'pesanan', requestId: result.requestId })}`);
    } catch (error) {
      const message = orderError(error, 'Penerbitan belum memberi hasil akhir karena server tidak merespons. Muat ulang status pesanan sebelum mengulang.');
      if (error instanceof ApiError && error.errorCode === 'ISSUE_IN_PROGRESS') {
        setIssueInfo(message);
        if (review.requestId) {
          const saved = await marketplaceApi.getPurchaseRequest(review.requestId).catch(() => null);
          if (saved) setRequest(saved);
        }
      } else setIssueError(message);
    } finally {
      setIssuing(false);
    }
  }

  if (!tokenPattern.test(token)) return <p role="alert" className="border-y border-danger py-4 text-sm text-danger-ink">Tinjauan SP gagal dibuka karena token tidak sesuai format. Kembali ke draf, validasi pilihan, lalu buka tinjauan baru.</p>;
  if (request) return <PurchaseRequestDetail source={{ data: request, loading: false, error: undefined, retry: () => undefined }} onBack={() => navigateTo('/marketplace?view=pesanan')} onContinue={() => undefined} />;
  return <section className="space-y-5" aria-labelledby="order-review-title" aria-busy={reviewRead.loading}>
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 id="order-review-title" className="text-xl font-semibold">Tinjau draf SP</h2><p className="mt-1 text-sm text-ink-soft">Periksa obat, isi kemasan, jumlah, harga dan subtotal sebelum menerbitkan.</p></div>
      {review && <button type="button" className={secondary} onClick={() => navigateTo('/marketplace?view=barang&draft=1')}>Ubah pilihan</button>}
    </header>
    <OrderLoadState {...reviewRead} label="tinjauan SP" />
    {review && <>
      <ul className="divide-y divide-line rounded-panel border border-line bg-surface">
        {review.drafts.map((group) => <li key={group.supplierId} className="space-y-3 p-4">
          <div className="flex flex-wrap justify-between gap-3"><h3 className="font-semibold">{group.supplierName}</h3><strong className="tabular-nums">{formatRupiah(group.subtotal)}</strong></div>
          <ul className="divide-y divide-line">
            {group.items.map((item) => <li key={`${item.medicineId}:${item.offerVersionId}`} className="grid gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_auto]">
              <div><p className="font-medium">{item.medicineName}</p><p className="text-xs text-ink-soft">{item.medicineSku}</p></div>
              <p className="text-sm tabular-nums sm:text-right">{formatNumberId(item.quantityPacks)} {item.packageLabel} × {formatRupiah(item.pricePerPack)}<span className="block text-xs text-ink-soft">{formatNumberId(item.orderedBaseQty)} {item.baseUnit} · {formatRupiah(item.subtotal)}</span></p>
            </li>)}
          </ul>
        </li>)}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-4 border-y border-line py-4">
        <div><p className="text-sm text-ink-soft">{review.drafts.length} surat pesanan · ongkir belum diketahui</p><p className="text-xl font-semibold tabular-nums">{formatRupiah(review.subtotal)}</p></div>
        <button type="button" className={primary} disabled={!canIssue || issuing} onClick={() => void issue()}>{issuing ? 'Menerbitkan SP…' : `Terbitkan ${formatNumberId(review.drafts.length)} SP dan kirim email`}</button>
      </div>
      {!canIssue && <p className="text-sm text-warn-ink">Penerbitan SP memerlukan akun Apoteker dengan SIPA aktif.</p>}
    </>}
    {issueInfo && <p role="status" className="text-sm text-warn-ink">{issueInfo}</p>}
    {issueError && <p role="alert" className="text-sm text-danger-ink">{issueError}</p>}
  </section>;
}

function PurchaseRequestsPage() {
  const user = useAuthStore((state) => state.user);
  const requests = useOrderRead(`${orderScope()}-purchase-requests`, (signal) => marketplaceApi.listPurchaseRequests(signal));
  return <section className="space-y-4" aria-labelledby="order-history-title" aria-busy={requests.loading}>
    <header><h2 id="order-history-title" className="text-xl font-semibold">Pesanan tersimpan</h2><p className="mt-1 text-sm text-ink-soft">Status SP, pengiriman email, dan penerimaan faktur ditampilkan terpisah.</p></header>
    <OrderLoadState {...requests} label="daftar pesanan" />
    {requests.data && (requests.data.length ? <ul className="divide-y divide-line rounded-panel border border-line bg-surface">
      {requests.data.map((request) => <li key={request.requestId} className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="min-w-0"><h3 className="font-semibold">{formatDateId(request.createdAt)} · {request.requirements.length} obat</h3><p className="mt-1 text-sm text-ink-soft">{request.requirements.map((item) => `${item.medicineName}: ${formatNumberId(item.orderedBaseQty)} / ${formatNumberId(item.requestedBaseQty)} ${item.baseUnit}`).join(' · ')}</p><p className="mt-1 text-xs text-ink-muted">{request.groups.length} PBF · {request.state === 'ALL_ISSUED' ? 'Semua SP terbit' : request.state === 'PARTIALLY_ISSUED' ? 'Sebagian SP terbit' : 'Belum ada SP terbit'}</p></div>
        <a href={`/marketplace?view=pesanan&requestId=${encodeURIComponent(request.requestId)}`} className={secondary}>Lihat status SP</a>
      </li>)}
    </ul> : <p className="rounded-panel border border-line bg-surface p-5 text-sm text-ink-soft">Belum ada pesanan Marketplace yang tercatat.</p>)}
    {user?.role === 'OWNER' && <p className="text-xs text-ink-muted">Daftar Pemilik mengikuti seluruh permintaan Marketplace pada apotek aktif.</p>}
  </section>;
}

function PurchaseRequestDetail({ source, onBack, onContinue }: {
  source: { data?: MarketplacePurchaseRequestDto | null; loading: boolean; error?: unknown; retry: () => void };
  onBack: () => void;
  onContinue: (request: MarketplacePurchaseRequestDto) => void;
}) {
  const [retrying, setRetrying] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const request = source.data;
  async function retryEmail(group: MarketplacePurchaseRequestGroupDto) {
    if (!group.purchaseOrderId || retrying) return;
    setRetrying(group.purchaseOrderId);
    setMessage('');
    try {
      const attempt = typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
      await procurementApi.retryEmail(group.purchaseOrderId, `${attemptKey(orderScope())}:${group.purchaseOrderId}:${attempt}`);
      source.retry();
    } catch (error) {
      setMessage(orderError(error, 'Pengiriman email gagal karena server tidak merespons. Periksa status SP lalu coba kembali bila status mengizinkan.'));
    } finally {
      setRetrying(null);
    }
  }
  return <section className="space-y-4" aria-busy={source.loading}>
    <button type="button" className={linkStyle} onClick={onBack}><ArrowLeft size={16} aria-hidden="true" /> Kembali ke pesanan</button>
    <OrderLoadState {...source} label="detail pesanan" />
    {message && <p role="alert" className="text-sm text-danger-ink">{message}</p>}
    {request && <>
      <header><h2 className="text-xl font-semibold">Status permintaan</h2><p className="mt-1 text-sm text-ink-soft">{request.requirements.map((item) => `${item.medicineName}: ${formatNumberId(item.orderedBaseQty)} dipesan, ${formatNumberId(item.awaitingReceiptBaseQty)} menunggu faktur`).join(' · ')}</p></header>
      <ul className="divide-y divide-line rounded-panel border border-line bg-surface">
        {request.groups.map((group) => <li key={group.supplierId} className="space-y-3 p-4">
          <div className="flex flex-wrap justify-between gap-3"><div><h3 className="font-semibold">{group.supplierName}</h3><p className="mt-1 text-sm text-ink-soft">{issueLabel(group)} · {emailLabel(group)}</p>{group.spNumber && <p className="mt-1 font-mono text-sm">{group.spNumber}</p>}{group.issue && <p role="status" className="mt-2 text-sm text-warn-ink">{group.issue.message}</p>}</div><strong className="tabular-nums">{formatRupiah(group.subtotal)}</strong></div>
          <ul className="divide-y divide-line border-t border-line">{group.items.map((item) => <li key={`${item.medicineId}:${item.offerVersionId}`} className="flex flex-wrap justify-between gap-2 py-2 text-sm"><span>{item.medicineName} · {formatNumberId(item.orderedBaseQty)} {item.baseUnit}</span><span className="tabular-nums">{formatNumberId(item.quantityPacks)} {item.packageLabel} × {formatRupiah(item.pricePerPack)}</span></li>)}</ul>
          <div className="flex flex-wrap gap-2">
            {group.purchaseOrderId && group.issueStatus === 'ISSUED' && <button type="button" className={secondary} onClick={() => navigateTo(`/invoices?purchaseOrderId=${encodeURIComponent(group.purchaseOrderId!)}`)}>{group.receiptStatus === 'COMPLETE' ? 'Lihat faktur' : 'Terima faktur'}</button>}
            {group.purchaseOrderId && group.emailStatus === 'FAILED' && <button type="button" className={secondary} disabled={retrying !== null} onClick={() => void retryEmail(group)}>{retrying === group.purchaseOrderId ? 'Mengirim email…' : 'Kirim ulang email'}</button>}
          </div>
        </li>)}
      </ul>
      {request.requirements.some((item) => item.notOrderedBaseQty > 0) && <button type="button" className={primary} onClick={() => onContinue(request)}>Lengkapi sisa kebutuhan</button>}
    </>}
  </section>;
}

function issueLabel(group: MarketplacePurchaseRequestGroupDto): string {
  if (group.issueStatus === 'ISSUED') return `SP terbit${group.spNumber ? ` · ${group.spNumber}` : ''}`;
  if (group.issueStatus === 'ISSUING') return 'Penerbitan SP sedang berjalan';
  if (group.issueStatus === 'REVIEW_REQUIRED') return 'Penawaran perlu ditinjau ulang';
  return 'Penerbitan SP gagal';
}

function emailLabel(group: MarketplacePurchaseRequestGroupDto): string {
  if (group.emailStatus === 'SENT') return 'Email diterima server';
  if (group.emailStatus === 'FAILED') return 'Email gagal dikirim';
  if (group.emailStatus === 'DELIVERY_UNKNOWN') return 'Hasil email belum pasti';
  if (group.emailStatus === 'SENDING') return 'Email sedang dikirim';
  if (group.emailStatus === 'NOT_ATTEMPTED') return 'Email belum dicoba';
  return 'Email tidak berlaku';
}
