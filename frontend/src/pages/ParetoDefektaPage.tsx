import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, RefreshCw, Send, ShieldAlert, X } from 'lucide-react';
import { toast } from 'sonner';
import type {
  DefektaItemDto,
  ParetoClass,
  ParetoItemAnalyticsDto,
  MarketplacePurchaseRequestDto,
  SupplierDto,
} from '@shared/api-contracts';
import {
  analyticsApi,
  ApiError,
  marketplaceApi,
  procurementApi,
  suppliersApi,
  type PurchaseOrderDto,
} from '@/lib/api-client';
import {
  formatDateId,
  formatNumberId,
  formatPercentId,
  formatRupiah,
  formatRupiahCost,
} from '@/lib/formatters';
import {
  applyWorstCaseDefekta,
  applyWorstCasePareto,
  useWorstCaseMode,
} from '@/lib/worst-case-fixtures';
import { useAuthStore } from '@/stores/auth.store';
import { AccessibleDialog } from '@/components/shared/AccessibleDialog';
import { navigateTo } from '@/components/layout/AppShell';
import { StatusBadge } from '@/components/shared/StatusBadge';

const secondaryBtn =
  'inline-flex min-h-10 items-center justify-center gap-2 rounded-control border border-line-input bg-surface px-3.5 text-sm font-semibold text-ink hover:bg-hover disabled:opacity-40';
const cell = 'px-4 py-3';

interface DefektaDraftStorage {
  selected: string[];
  quantities: Record<string, number>;
  supplierAssignments: Record<string, string>;
  attemptKeys: Record<string, string>;
}

interface GroupSubmitResult {
  supplierId: string;
  supplierName: string;
  status: 'success' | 'error';
  spNumber?: string;
  emailStatus?: string;
  message: string;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : 'Server tidak dapat dihubungi.';
}

function createAttemptUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function draftStorageKey(userId: string): string {
  return `rhs_defekta_draft_v1_${userId}`;
}

function loadDraftFromSession(userId: string): DefektaDraftStorage {
  try {
    const raw = sessionStorage.getItem(draftStorageKey(userId));
    if (!raw) {
      return { selected: [], quantities: {}, supplierAssignments: {}, attemptKeys: {} };
    }
    const parsed = JSON.parse(raw) as Partial<DefektaDraftStorage>;
    return {
      selected: Array.isArray(parsed.selected)
        ? parsed.selected.filter((x): x is string => typeof x === 'string')
        : [],
      quantities:
        parsed.quantities && typeof parsed.quantities === 'object' ? parsed.quantities : {},
      supplierAssignments:
        parsed.supplierAssignments && typeof parsed.supplierAssignments === 'object'
          ? parsed.supplierAssignments
          : {},
      attemptKeys:
        parsed.attemptKeys && typeof parsed.attemptKeys === 'object' ? parsed.attemptKeys : {},
    };
  } catch {
    return { selected: [], quantities: {}, supplierAssignments: {}, attemptKeys: {} };
  }
}

function saveDraftToSession(userId: string, draft: DefektaDraftStorage): void {
  try {
    sessionStorage.setItem(draftStorageKey(userId), JSON.stringify(draft));
  } catch {
    // Abaikan kuota sessionStorage penuh
  }
}

export function ParetoDefektaPage({
  initialTab = 'pareto',
}: {
  initialTab?: 'pareto' | 'defekta';
}) {
  const user = useAuthStore((s) => s.user);
  const userId = user?.id ?? null;
  const [worst] = useWorstCaseMode();
  const [tab, setTab] = useState<'pareto' | 'defekta'>(initialTab);
  useEffect(() => setTab(initialTab), [initialTab]);

  // State Pareto (sepenuhnya independen dari Defekta)
  const [days, setDays] = useState(30);
  const [pareto, setPareto] = useState<ParetoItemAnalyticsDto[]>([]);
  const [paretoStatus, setParetoStatus] = useState({ loading: true, error: '' });
  const [paretoReload, setParetoReload] = useState(0);
  const [recalculating, setRecalculating] = useState(false);
  const [filter, setFilter] = useState<ParetoClass | ''>('');

  // State Defekta & Draf Pengadaan (terpisah total dari Pareto)
  const [defekta, setDefekta] = useState<DefektaItemDto[]>([]);
  const [defektaStatus, setDefektaStatus] = useState({ loading: true, error: '' });
  const [defektaReload, setDefektaReload] = useState(0);
  const [draftNotice, setDraftNotice] = useState('');

  const hydratedUserIdRef = useRef<string | null>(null);
  const prevDefektaRef = useRef<DefektaItemDto[]>([]);

  const [selected, setSelected] = useState<Set<string>>(() =>
    userId ? new Set(loadDraftFromSession(userId).selected) : new Set(),
  );
  const [quantities, setQuantities] = useState<Record<string, number>>(() =>
    userId ? loadDraftFromSession(userId).quantities : {},
  );
  const [supplierAssignments, setSupplierAssignments] = useState<Record<string, string>>(() =>
    userId ? loadDraftFromSession(userId).supplierAssignments : {},
  );
  const [attemptKeys, setAttemptKeys] = useState<Record<string, string>>(() =>
    userId ? loadDraftFromSession(userId).attemptKeys : {},
  );

  // Hydrate ulang draf saat pengguna berganti sesi
  useEffect(() => {
    if (!userId) {
      hydratedUserIdRef.current = null;
      setSelected(new Set());
      setQuantities({});
      setSupplierAssignments({});
      setAttemptKeys({});
      setDraftNotice('');
      return;
    }
    if (hydratedUserIdRef.current !== userId) {
      const draft = loadDraftFromSession(userId);
      setSelected(new Set(draft.selected));
      setQuantities(draft.quantities);
      setSupplierAssignments(draft.supplierAssignments);
      setAttemptKeys(draft.attemptKeys);
      hydratedUserIdRef.current = userId;
    }
  }, [userId]);

  // Simpan draf ke sessionStorage per user.id setiap kali berubah
  useEffect(() => {
    if (!userId || hydratedUserIdRef.current !== userId) return;
    saveDraftToSession(userId, {
      selected: Array.from(selected),
      quantities,
      supplierAssignments,
      attemptKeys,
    });
  }, [userId, selected, quantities, supplierAssignments, attemptKeys]);

  // State Dialog & Riwayat SP
  const [supplierQuery, setSupplierQuery] = useState('');
  const [suppliers, setSuppliers] = useState<SupplierDto[]>([]);
  const [knownSuppliers, setKnownSuppliers] = useState<Record<string, SupplierDto>>({});
  const [supplierError, setSupplierError] = useState('');
  const [dialog, setDialog] = useState(false);
  const [notes, setNotes] = useState('');
  const [issuing, setIssuing] = useState(false);
  const issuingRef = useRef(false);
  const [orders, setOrders] = useState<PurchaseOrderDto[]>([]);
  const [marketplaceRequests, setMarketplaceRequests] = useState<MarketplacePurchaseRequestDto[]>([]);
  const [marketplaceOrdersReload, setMarketplaceOrdersReload] = useState(0);
  const [ordersError, setOrdersError] = useState('');
  const [retryingEmail, setRetryingEmail] = useState<string | null>(null);
  const emailRetryKeysRef = useRef<Record<string, string>>({});
  const [groupResults, setGroupResults] = useState<GroupSubmitResult[]>([]);

  const canIssue = user?.role === 'PHARMACIST' && Boolean(user.isSipaActive) && !worst;
  const sipaBlockReason = worst
    ? 'Pratinjau data ekstrem tidak dapat menerbitkan surat pesanan.'
    : user?.role === 'OWNER'
      ? 'Pemilik apotek dapat meninjau kebutuhan stok dan riwayat pesanan. Penerbitan SP-el resmi memerlukan akun Apoteker dengan SIPA aktif.'
      : !user?.isSipaActive
        ? 'Penerbitan SP-el terblokir karena SIPA Anda belum aktif atau sudah kedaluwarsa. Perbarui nomor dan masa berlaku SIPA melalui menu Pengguna bersama Pemilik Apotek.'
        : '';

  // Effect 1: HANYA memuat Pareto saat days / worst / paretoReload berubah
  useEffect(() => {
    let cancelled = false;
    setParetoStatus({ loading: true, error: '' });
    analyticsApi
      .getPareto({ days })
      .then((result) => {
        if (cancelled) return;
        setPareto(applyWorstCasePareto(result));
        setParetoStatus({ loading: false, error: '' });
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setParetoStatus({
            loading: false,
            error: `Pareto gagal dimuat. ${errorText(error)} Coba lagi.`,
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [days, worst, paretoReload]);

  // Effect 2: HANYA memuat Defekta saat worst / defektaReload berubah (TIDAK bergantung pada days)
  useEffect(() => {
    let cancelled = false;
    setDefektaStatus({ loading: true, error: '' });
    procurementApi
      .getDefekta()
      .then((result) => {
        if (cancelled) return;
        const next = applyWorstCaseDefekta(result);
        const validIds = new Set(next.map((item) => item.medicineId));
        const previousNameMap = new Map(
          prevDefektaRef.current.map((item) => [item.medicineId, item.name]),
        );
        prevDefektaRef.current = next;
        setDefekta(next);

        setSelected((previous) => {
          const removedIds: string[] = [];
          const retained = new Set<string>();
          previous.forEach((id) => {
            if (validIds.has(id)) {
              retained.add(id);
            } else {
              removedIds.push(id);
            }
          });
          if (removedIds.length > 0) {
            const removedNames = removedIds
              .map((id) => previousNameMap.get(id))
              .filter((name): name is string => Boolean(name));
            const suffix =
              removedNames.length > 0 ? `: ${removedNames.join(', ')}.` : '.';
            setDraftNotice(
              `${removedIds.length} obat dihapus dari draf pilihan karena stok layak jual sudah mencukupi${suffix}`,
            );
          }
          return retained;
        });

        setDefektaStatus({ loading: false, error: '' });
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setDefektaStatus({
            loading: false,
            error: `Defekta gagal dimuat. ${errorText(error)} Coba lagi.`,
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [worst, defektaReload]);

  // Effect 3: Riwayat PO
  useEffect(() => {
    let cancelled = false;
    setOrdersError('');
    Promise.all([
      procurementApi.listPurchaseOrders({ limit: 20 }),
      marketplaceApi.listPurchaseRequests(),
    ])
      .then(([ordersResult, requestsResult]) => {
        if (!cancelled) {
          setOrders(ordersResult.items);
          setMarketplaceRequests(requestsResult);
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setOrdersError(
            `Riwayat pesanan gagal dimuat. ${errorText(error)} Segarkan halaman untuk mencoba lagi.`,
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [defektaReload, marketplaceOrdersReload]);

  // Effect 4: Pencarian PBF di dialog tinjauan
  useEffect(() => {
    if (!dialog) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      setSupplierError('');
      suppliersApi
        .list({ search: supplierQuery, limit: 100 })
        .then((result) => {
          if (!cancelled) {
            setSuppliers(result.filter((supplier) => supplier.isActive));
            setKnownSuppliers((previous) => ({
              ...previous,
              ...Object.fromEntries(result.map((supplier) => [supplier.id, supplier])),
            }));
          }
        })
        .catch((error: unknown) => {
          if (!cancelled) {
            setSupplierError(
              `PBF gagal dimuat. ${errorText(error)} Ubah pencarian untuk mencoba lagi.`,
            );
          }
        });
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [dialog, supplierQuery]);

  const selectedItems = defekta.filter((item) => selected.has(item.medicineId));
  const qty = (item: DefektaItemDto) =>
    quantities[item.medicineId] ?? Math.max(1, item.recommendedOrderQty);
  const supplierId = (item: DefektaItemDto) =>
    supplierAssignments[item.medicineId] ?? item.recommendedSupplier?.supplierId ?? '';
  const supplierName = (id: string) =>
    knownSuppliers[id]?.name ??
    selectedItems.find((item) => item.recommendedSupplier?.supplierId === id)
      ?.recommendedSupplier?.supplierName ??
    id;

  const groups = new Map<string, DefektaItemDto[]>();
  selectedItems.forEach((item) => {
    const id = supplierId(item);
    groups.set(id, [...(groups.get(id) ?? []), item]);
  });

  const validSelection =
    selectedItems.length > 0 &&
    selectedItems.every(
      (item) =>
        Boolean(supplierId(item)) &&
        Number.isSafeInteger(qty(item)) &&
        qty(item) > 0 &&
        qty(item) <= 1000000,
    );

  const estimate = selectedItems.reduce(
    (sum, item) =>
      sum +
      (supplierId(item) === item.recommendedSupplier?.supplierId
        ? Number(item.recommendedSupplier.lowestCostPerBaseUnit) * qty(item)
        : 0),
    0,
  );

  const toggle = (id: string) =>
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const recalculate = async () => {
    if (worst) return;
    setRecalculating(true);
    try {
      await analyticsApi.recalculatePareto({ days });
      setParetoReload((value) => value + 1);
      toast.success(`Klasifikasi Pareto diperbarui untuk periode ${days} hari.`);
    } catch (error: unknown) {
      toast.error(`Hitung ulang gagal. ${errorText(error)} Coba lagi.`);
    } finally {
      setRecalculating(false);
    }
  };

  const issue = async () => {
    if (!canIssue || !validSelection || issuingRef.current) return;
    issuingRef.current = true;
    setIssuing(true);
    setGroupResults([]);

    // Siapkan attemptKey yang stabil per (userId, supplierId) sebelum mengirim
    const nextAttemptKeys: Record<string, string> = { ...attemptKeys };
    for (const [id] of groups) {
      if (!nextAttemptKeys[id]) {
        nextAttemptKeys[id] = createAttemptUuid();
      }
    }
    setAttemptKeys(nextAttemptKeys);
    if (userId) {
      saveDraftToSession(userId, {
        selected: Array.from(selected),
        quantities,
        supplierAssignments,
        attemptKeys: nextAttemptKeys,
      });
    }

    const results: GroupSubmitResult[] = [];
    const succeededMedicineIds = new Set<string>();
    const succeededSupplierIds = new Set<string>();

    for (const [id, group] of groups) {
      const attemptKey = nextAttemptKeys[id];
      const name = supplierName(id);
      try {
        const createdOrder = await procurementApi.createPurchaseOrder({
          idempotencyKey: attemptKey,
          supplierId: id,
          notes: notes.trim() || undefined,
          items: group.map((item) => ({
            medicineId: item.medicineId,
            orderedBaseQty: qty(item),
            estimatedUnitCost:
              id === item.recommendedSupplier?.supplierId
                ? item.recommendedSupplier.lowestCostPerBaseUnit
                : undefined,
          })),
        });

        setOrders((previous) => [
          createdOrder,
          ...previous.filter((o) => o.id !== createdOrder.id),
        ]);
        group.forEach((item) => succeededMedicineIds.add(item.medicineId));
        succeededSupplierIds.add(id);

        const emailMsg =
          createdOrder.status === 'SENT_EMAIL'
            ? 'Email SP-el terkirim ke PBF.'
            : 'SP-el tersimpan, namun email belum terkirim. Gunakan Kirim ulang email pada riwayat pesanan.';

        results.push({
          supplierId: id,
          supplierName: name,
          status: 'success',
          spNumber: createdOrder.spNumber,
          emailStatus: createdOrder.status,
          message: `${createdOrder.spNumber} diterbitkan. ${emailMsg}`,
        });

        toast.success(`${createdOrder.spNumber} untuk ${name} berhasil diterbitkan.`);
      } catch (error: unknown) {
        results.push({
          supplierId: id,
          supplierName: name,
          status: 'error',
          message: `${errorText(error)} Pilihan dan jumlah kelompok ini tetap dipertahankan dengan kunci percobaan yang sama. Klik tombol terbitkan untuk mengulang hanya kelompok yang gagal.`,
        });
      }
    }

    // Hapus HANYA kelompok yang berhasil dari selected, quantities, supplierAssignments, dan attemptKeys
    if (succeededMedicineIds.size > 0) {
      setSelected((previous) => {
        const next = new Set(previous);
        succeededMedicineIds.forEach((medId) => next.delete(medId));
        return next;
      });
      setQuantities((previous) => {
        const next = { ...previous };
        succeededMedicineIds.forEach((medId) => delete next[medId]);
        return next;
      });
      setSupplierAssignments((previous) => {
        const next = { ...previous };
        succeededMedicineIds.forEach((medId) => delete next[medId]);
        return next;
      });
      setAttemptKeys((previous) => {
        const next = { ...previous };
        succeededSupplierIds.forEach((supId) => delete next[supId]);
        return next;
      });
    }

    setGroupResults(results);
    issuingRef.current = false;
    setIssuing(false);

    const hasFailures = results.some((r) => r.status === 'error');
    if (!hasFailures) {
      setDialog(false);
      setNotes('');
      requestAnimationFrame(() => document.getElementById('defekta-tab')?.focus());
    }
  };

  const resend = async (order: PurchaseOrderDto) => {
    if (!canIssue || retryingEmail) return;
    setRetryingEmail(order.id);
    try {
      const updated = await procurementApi.retryEmail(order.id);
      setOrders((previous) =>
        previous.map((item) => (item.id === updated.id ? updated : item)),
      );
      if (updated.status === 'SENT_EMAIL') {
        toast.success(`Email ${updated.spNumber} terkirim.`);
      } else {
        toast.error(
          `Email ${updated.spNumber} belum terkirim. Periksa layanan email lalu coba lagi.`,
        );
      }
    } catch (error: unknown) {
      toast.error(
        `Kirim ulang email gagal. ${errorText(error)} Pesanan tetap tersimpan; coba lagi.`,
      );
    } finally {
      setRetryingEmail(null);
    }
  };

  const resendMarketplaceEmail = async (orderId: string, spNumber: string) => {
    if (!canIssue || retryingEmail) return;
    const idempotencyKey = emailRetryKeysRef.current[orderId]
      ?? `marketplace-email-retry-${createAttemptUuid()}`;
    emailRetryKeysRef.current[orderId] = idempotencyKey;
    setRetryingEmail(orderId);
    try {
      const updated = await procurementApi.retryEmail(orderId, idempotencyKey);
      if (updated.emailDelivery?.status === 'SENT') {
        toast.success(`Email ${spNumber} diterima server email.`);
        delete emailRetryKeysRef.current[orderId];
      } else if (updated.emailDelivery?.status === 'FAILED') {
        toast.error(`Email ${spNumber} ditolak. Periksa alamat PBF sebelum mencoba ulang.`);
        delete emailRetryKeysRef.current[orderId];
      }
      setMarketplaceOrdersReload((value) => value + 1);
    } catch (error: unknown) {
      if (error instanceof ApiError && error.errorCode === 'EMAIL_DELIVERY_UNCERTAIN') {
        toast.error('Hasil email belum pasti. Periksa email terkirim dan konfirmasi PBF sebelum membuat percobaan lain.');
        setMarketplaceOrdersReload((value) => value + 1);
      } else if (error instanceof ApiError && error.errorCode === 'EMAIL_SEND_IN_PROGRESS') {
        toast.info('Pengiriman email masih berjalan. Muat ulang status SP sebentar lagi.');
      } else {
        toast.error(`Kirim ulang email ${spNumber} gagal. ${errorText(error)} Gunakan kunci percobaan yang sama saat memeriksa ulang.`);
      }
    } finally {
      setRetryingEmail(null);
    }
  };

  const totalRevenue = pareto.reduce((sum, item) => sum + item.totalRevenue, 0);
  const topChartItems = pareto.slice(0, 10);
  const maxRevenue = Math.max(1, ...topChartItems.map((item) => item.totalRevenue));
  const filteredPareto = pareto.filter((item) => !filter || item.paretoClass === filter);

  const barFillClass: Record<ParetoClass, string> = {
    A: 'bg-action',
    B: 'bg-focus',
    C: 'bg-line-input',
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">
            Analitik dan pengadaan
          </h1>
          <p className="mt-1 text-sm text-ink-soft">
            Tinjau omzet Pareto ABC, kebutuhan stok Defekta, dan penerbitan SP-el per PBF
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Jenis analitik dan pengadaan"
          onKeyDown={(event) => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            const next =
              event.key === 'Home'
                ? 'pareto'
                : event.key === 'End'
                  ? 'defekta'
                  : tab === 'pareto'
                    ? 'defekta'
                    : 'pareto';
            setTab(next);
            document.getElementById(`${next}-tab`)?.focus();
          }}
          className="flex gap-1 rounded-control border border-line bg-sunken p-1"
        >
          {(['pareto', 'defekta'] as const).map((value) => (
            <button
              type="button"
              role="tab"
              tabIndex={tab === value ? 0 : -1}
              id={`${value}-tab`}
              aria-selected={tab === value}
              aria-controls={`${value}-panel`}
              key={value}
              onClick={() => setTab(value)}
              className={`min-h-9 rounded-control px-4 py-1.5 text-sm font-semibold transition-colors ${
                tab === value
                  ? 'border border-line-input bg-selected text-ink'
                  : 'text-ink-soft hover:text-ink'
              }`}
            >
              {value === 'pareto' ? 'Pareto ABC' : `Buku defekta${selected.size > 0 ? ` (${selected.size})` : ''}`}
            </button>
          ))}
        </div>
      </header>

      {/* PANEL 1: PARETO ABC */}
      {tab === 'pareto' && (
        <section
          id="pareto-panel"
          role="tabpanel"
          aria-labelledby="pareto-tab"
          className="space-y-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-3 text-sm font-medium text-ink">
              <span>Periode analisis</span>
              <select
                value={days}
                onChange={(event) => setDays(Number(event.target.value))}
                className="h-10 rounded-control border border-line-input bg-surface px-3 text-sm text-ink"
              >
                {[7, 30, 90].map((value) => (
                  <option key={value} value={value}>
                    {value} hari terakhir
                  </option>
                ))}
              </select>
            </label>

            <button
              type="button"
              className={secondaryBtn}
              disabled={recalculating || worst}
              onClick={() => void recalculate()}
            >
              <RefreshCw className={`h-4 w-4 ${recalculating ? 'animate-spin text-action' : ''}`} />
              <span>Hitung ulang klasifikasi</span>
            </button>
          </div>

          {paretoStatus.error && (
            <div
              role="alert"
              className="rounded-control border border-danger bg-danger-soft p-4 text-sm text-danger-ink"
            >
              <p>{paretoStatus.error}</p>
              <button
                type="button"
                onClick={() => setParetoReload((value) => value + 1)}
                className="mt-2 font-semibold underline"
              >
                Muat ulang Pareto
              </button>
            </div>
          )}

          {paretoStatus.loading ? (
            <p role="status" className="py-12 text-center text-sm text-ink-muted">
              Memuat analitik Pareto periode {days} hari...
            </p>
          ) : !paretoStatus.error ? (
            <>
              {/* Visualisasi Pareto Terbaca: Nama Obat + Batang Proporsional + Rupiah + % Kumulatif + Legenda A/B/C */}
              <section className="space-y-4 rounded-panel border border-line bg-surface p-5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <h2 className="text-base font-semibold text-ink">
                      Kontribusi omzet teratas ({days} hari)
                    </h2>
                    <p className="mt-0.5 text-xs text-ink-soft">
                      Perbandingan omzet rupiah dan kontribusi kumulatif untuk {Math.min(10, pareto.length)} obat peringkat pertama
                    </p>
                  </div>
                  <p className="tabular-nums text-sm font-semibold text-ink">
                    Total omzet: {formatRupiah(totalRevenue)}
                  </p>
                </div>

                {/* Legenda Kelas A / B / C */}
                <div className="flex flex-wrap items-center gap-4 border-y border-line py-2.5 text-xs text-ink-soft">
                  <span className="inline-flex items-center gap-2">
                    <span className="inline-block h-3 w-3 rounded-sm bg-action" aria-hidden="true" />
                    <strong className="text-ink">Kelas A</strong> (0 sampai 80% omzet kumulatif)
                  </span>
                  <span className="inline-flex items-center gap-2">
                    <span className="inline-block h-3 w-3 rounded-sm bg-focus" aria-hidden="true" />
                    <strong className="text-ink">Kelas B</strong> (80 sampai 95% omzet kumulatif)
                  </span>
                  <span className="inline-flex items-center gap-2">
                    <span className="inline-block h-3 w-3 rounded-sm bg-line-input" aria-hidden="true" />
                    <strong className="text-ink">Kelas C</strong> (di atas 95% omzet kumulatif)
                  </span>
                </div>

                {totalRevenue > 0 ? (
                  <ol className="space-y-3" aria-label="Peringkat obat beromzet tertinggi">
                    {topChartItems.map((item) => {
                      const widthPct = Math.max(4, Math.round((item.totalRevenue / maxRevenue) * 100));
                      return (
                        <li key={item.medicineId} className="space-y-1">
                          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-sm">
                            <div className="flex min-w-0 items-center gap-2">
                              <span className="tabular-nums text-xs font-semibold text-ink-muted">
                                #{item.rank}
                              </span>
                              <span className="break-words font-semibold text-ink">
                                {item.name}
                              </span>
                              <StatusBadge
                                kind="pareto"
                                status={item.paretoClass}
                                label={`Kelas ${item.paretoClass}`}
                                compact
                              />
                            </div>
                            <div className="shrink-0 tabular-nums text-xs">
                              <span className="font-semibold text-ink">
                                {formatRupiah(item.totalRevenue)}
                              </span>
                              <span className="ml-2 text-ink-soft">
                                ({formatPercentId(item.revenueShareRatio)} · kumulatif{' '}
                                {formatPercentId(item.cumulativeShareAfter)})
                              </span>
                            </div>
                          </div>
                          <div
                            className="h-2.5 w-full overflow-hidden rounded-full bg-sunken"
                            aria-hidden="true"
                          >
                            <div
                              className={`h-full rounded-full ${barFillClass[item.paretoClass]}`}
                              style={{ width: `${widthPct}%` }}
                            />
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                ) : (
                  <p className="py-10 text-center text-sm text-ink-muted">
                    Belum ada omzet penjualan pada periode {days} hari. Grafik akan tampil setelah transaksi tercatat.
                  </p>
                )}
              </section>

              {/* Filter Kelas Pareto */}
              <div className="flex flex-wrap items-center gap-2">
                <span className="mr-1 text-sm font-medium text-ink-soft">Saring kelas</span>
                {(['', 'A', 'B', 'C'] as const).map((value) => (
                  <button
                    type="button"
                    key={value}
                    aria-pressed={filter === value}
                    onClick={() => setFilter(value)}
                    className={`min-h-9 rounded-control border px-3 text-xs font-semibold transition-colors ${
                      filter === value
                        ? 'border-line-input bg-selected text-ink'
                        : 'border-line-input bg-surface text-ink-soft hover:bg-hover hover:text-ink'
                    }`}
                  >
                    {value ? `Kelas ${value}` : 'Semua'}
                    {value && ` (${pareto.filter((item) => item.paretoClass === value).length})`}
                  </button>
                ))}
              </div>

              {/* Tabel Lengkap Tersinkronisasi */}
              <div className="overflow-x-auto rounded-panel border border-line bg-surface">
                <table className="w-full text-left text-sm">
                  <caption className="sr-only">Rincian Pareto periode {days} hari</caption>
                  <thead className="border-b border-line bg-sunken text-xs font-semibold text-ink-soft">
                    <tr>
                      <th scope="col" className={cell}>Peringkat</th>
                      <th scope="col" className={cell}>Obat</th>
                      <th scope="col" className={`${cell} text-right`}>Terjual</th>
                      <th scope="col" className={`${cell} text-right`}>Omzet</th>
                      <th scope="col" className={`${cell} text-right`}>Kontribusi</th>
                      <th scope="col" className={`${cell} text-right`}>Kumulatif</th>
                      <th scope="col" className={cell}>Kelas</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {filteredPareto.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-10 text-center text-ink-muted">
                          Tidak ada obat pada kelas yang dipilih.
                        </td>
                      </tr>
                    ) : (
                      filteredPareto.map((item) => (
                        <tr key={item.medicineId} className="hover:bg-hover">
                          <td className={`${cell} tabular-nums text-ink-soft`}>{item.rank}</td>
                          <th scope="row" className={`${cell} min-w-48 font-semibold text-ink`}>
                            <span>{item.name}</span>
                            <span className="mt-0.5 block font-mono text-xs font-normal text-ink-muted">
                              {item.sku}
                            </span>
                          </th>
                          <td className={`${cell} whitespace-nowrap text-right tabular-nums`}>
                            {formatNumberId(item.totalQtySoldBase)} {item.baseUnit}
                          </td>
                          <td className={`${cell} whitespace-nowrap text-right font-semibold tabular-nums`}>
                            {formatRupiah(item.totalRevenue)}
                          </td>
                          <td className={`${cell} text-right tabular-nums`}>
                            {formatPercentId(item.revenueShareRatio)}
                          </td>
                          <td className={`${cell} text-right font-semibold tabular-nums`}>
                            {formatPercentId(item.cumulativeShareAfter)}
                          </td>
                          <td className={cell}>
                            <StatusBadge
                              kind="pareto"
                              status={item.paretoClass}
                              label={`Kelas ${item.paretoClass}`}
                              compact
                            />
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </>
          ) : null}
        </section>
      )}

      {/* PANEL 2: BUKU DEFEKTA & SP-EL */}
      {tab === 'defekta' && (
        <section
          id="defekta-panel"
          role="tabpanel"
          aria-labelledby="defekta-tab"
          className="space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="max-w-2xl text-sm text-ink-soft">
              Obat masuk buku defekta saat stok layak jual mencapai titik pesan ulang (ROP). Draf pilihan Anda tersimpan pada sesi ini meski periode Pareto diubah.
            </p>
            <button
              type="button"
              className={secondaryBtn}
              disabled={defektaStatus.loading}
              onClick={() => setDefektaReload((value) => value + 1)}
            >
              <RefreshCw
                className={`h-4 w-4 ${defektaStatus.loading ? 'animate-spin text-action' : ''}`}
              />
              <span>Segarkan defekta</span>
            </button>
          </div>

          {sipaBlockReason && (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-control border border-warn-line bg-cream px-4 py-3 text-sm text-warn-ink"
            >
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <p>{sipaBlockReason}</p>
            </div>
          )}

          {draftNotice && (
            <div
              role="status"
              className="flex items-center justify-between gap-3 rounded-control border border-line-input bg-selected px-4 py-3 text-xs text-ink"
            >
              <span>{draftNotice}</span>
              <button
                type="button"
                onClick={() => setDraftNotice('')}
                className="font-semibold underline"
              >
                Tutup
              </button>
            </div>
          )}

          {defektaStatus.error && (
            <div
              role="alert"
              className="rounded-control border border-danger bg-danger-soft p-4 text-sm text-danger-ink"
            >
              <p>{defektaStatus.error}</p>
              <button
                type="button"
                onClick={() => setDefektaReload((value) => value + 1)}
                className="mt-2 font-semibold underline"
              >
                Muat ulang Defekta
              </button>
            </div>
          )}

          {defektaStatus.loading ? (
            <p role="status" className="py-12 text-center text-sm text-ink-muted">
              Memuat kebutuhan stok defekta...
            </p>
          ) : !defektaStatus.error ? (
            <>
              <div className="overflow-x-auto rounded-panel border border-line bg-surface">
                <table className="w-full text-left text-sm">
                  <caption className="sr-only">Kebutuhan stok dan pemasok rekomendasi</caption>
                  <thead className="border-b border-line bg-sunken text-xs font-semibold text-ink-soft">
                    <tr>
                      <th scope="col" className={cell}>
                        <input
                          aria-label="Pilih semua obat defekta"
                          type="checkbox"
                          checked={defekta.length > 0 && selected.size === defekta.length}
                          onChange={() =>
                            setSelected(
                              selected.size === defekta.length
                                ? new Set()
                                : new Set(defekta.map((item) => item.medicineId)),
                            )
                          }
                        />
                      </th>
                      <th scope="col" className={cell}>Obat</th>
                      <th scope="col" className={`${cell} text-right`}>Stok aktif</th>
                      <th scope="col" className={`${cell} text-right`}>ROP</th>
                      <th scope="col" className={`${cell} text-right`}>Jumlah pesan</th>
                      <th scope="col" className={cell}>PBF rekomendasi</th>
                      <th scope="col" className={cell}>Marketplace PBF</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {defekta.map((item) => {
                      const isChecked = selected.has(item.medicineId);
                      return (
                        <tr
                          key={item.medicineId}
                          className={isChecked ? 'bg-selected' : 'hover:bg-hover'}
                        >
                          <td className={cell}>
                            <input
                              aria-label={`Pilih ${item.name}`}
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => toggle(item.medicineId)}
                            />
                          </td>
                          <th scope="row" className={`${cell} min-w-48 font-semibold text-ink`}>
                            <span>{item.name}</span>
                            <span className="mt-0.5 block text-xs font-normal text-ink-muted">
                              Rata-rata {formatNumberId(item.avgDailyConsumption)} {item.baseUnit}/hari
                            </span>
                          </th>
                          <td
                            className={`${cell} whitespace-nowrap text-right font-semibold tabular-nums ${
                              item.currentActiveStock === 0 ? 'text-danger-ink' : 'text-ink'
                            }`}
                          >
                            {formatNumberId(item.currentActiveStock)} {item.baseUnit}
                          </td>
                          <td className={`${cell} text-right tabular-nums text-ink-soft`}>
                            {formatNumberId(item.reorderPointRop)}
                          </td>
                          <td className={`${cell} text-right`}>
                            <input
                              type="number"
                              min={1}
                              step={1}
                              max={1000000}
                              aria-label={`Jumlah pesan ${item.name} dalam ${item.baseUnit}`}
                              value={qty(item)}
                              onChange={(event) =>
                                setQuantities((previous) => ({
                                  ...previous,
                                  [item.medicineId]: Number(event.target.value),
                                }))
                              }
                              className="h-10 w-24 rounded-control border border-line-input bg-surface px-2 text-right tabular-nums text-ink"
                            />
                          </td>
                          <td className={`${cell} min-w-48`}>
                            {item.recommendedSupplier ? (
                              <>
                                <p className="font-medium text-ink">
                                  {item.recommendedSupplier.supplierName}
                                </p>
                                <p className="mt-0.5 tabular-nums text-xs text-ink-soft">
                                  {formatRupiahCost(item.recommendedSupplier.lowestCostPerBaseUnit)} /{' '}
                                  {item.baseUnit}
                                </p>
                                <p className="mt-0.5 tabular-nums text-xs text-ink-muted">
                                  Faktur {formatDateId(item.recommendedSupplier.lastInvoiceDate)}
                                </p>
                              </>
                            ) : (
                              <span className="text-xs text-ink-muted">
                                Pilih PBF saat meninjau pesanan
                              </span>
                            )}
                          </td>
                          <td className={cell}>
                            <button
                              type="button"
                              aria-label={`Bandingkan penawaran PBF untuk ${item.name}`}
                              onClick={() => {
                                const params = new URLSearchParams({
                                  origin: 'DEFEKTA',
                                  medicineId: item.medicineId,
                                  requestedBaseQty: String(qty(item)),
                                });
                                navigateTo(`/marketplace?${params}`);
                              }}
                              disabled={!Number.isSafeInteger(qty(item)) || qty(item) < 1 || qty(item) > 1_000_000}
                              className={`${secondaryBtn} whitespace-nowrap`}
                            >
                              Bandingkan penawaran PBF
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                    {defekta.length === 0 && (
                      <tr>
                        <td colSpan={7} className="px-4 py-12 text-center text-ink-muted">
                          Tidak ada obat yang mencapai titik pesan ulang saat ini.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {selected.size > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-4 rounded-panel border border-line bg-sunken p-4">
                  <div>
                    <p className="text-sm font-semibold text-ink">
                      {formatNumberId(selected.size)} obat dipilih ({formatNumberId(groups.size)} kelompok PBF)
                    </p>
                    <p className="mt-0.5 text-xs text-ink-soft">
                      Surat pesanan akan dipisahkan per PBF dengan kunci percobaan unik agar aman saat mengulang.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setGroupResults([]);
                      setDialog(true);
                    }}
                    className="inline-flex min-h-10 items-center gap-2 rounded-control bg-action px-4 text-sm font-semibold text-nav-ink hover:bg-action-hover active:bg-action-press"
                  >
                    <Send className="h-4 w-4" />
                    <span>Tinjau pesanan</span>
                  </button>
                </div>
              )}

              {/* Riwayat Pesanan Terbaru */}
              <section className="border-t border-line pt-5">
                <h2 className="text-base font-semibold text-ink">Pesanan terbaru</h2>
                <p className="mt-1 text-sm text-ink-soft">
                  Status email terpisah dari penerbitan SP. Kirim ulang menggunakan nomor pesanan yang sama.
                </p>
                {ordersError && (
                  <p role="alert" className="mt-3 text-sm text-danger-ink">
                    {ordersError}
                  </p>
                )}
                <h3 className="mt-4 text-sm font-semibold text-ink">Kebutuhan Marketplace PBF</h3>
                <ul className="mt-2 divide-y divide-line rounded-panel border border-line bg-surface">
                  {marketplaceRequests.map((request) => {
                    const firstRemaining = request.requirements.find((item) => item.notOrderedBaseQty > 0);
                    return (
                      <li key={request.requestId} className="space-y-3 p-4">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <p className="font-semibold text-ink">Kebutuhan {request.origin === 'DEFEKTA' ? 'dari Defekta' : 'Marketplace'} · {request.state === 'ALL_ISSUED' ? 'semua dipesan' : request.state === 'PARTIALLY_ISSUED' ? 'sebagian dipesan' : 'belum dipesan'}</p>
                            <p className="mt-1 text-sm text-ink-soft">{request.requirements.map((item) => `${item.medicineName}: ${formatNumberId(item.orderedBaseQty)} / ${formatNumberId(item.requestedBaseQty)} ${item.baseUnit} dipesan · ${formatNumberId(item.awaitingReceiptBaseQty)} menunggu faktur`).join(' · ')}</p>
                            <p className="mt-1 text-xs tabular-nums text-ink-muted">{formatDateId(request.createdAt)}</p>
                          </div>
                          <span className="text-sm font-semibold text-ink">{request.groups.length} PBF</span>
                        </div>
                        <ul className="divide-y divide-line border-y border-line">
                          {request.groups.map((group) => (
                            <li key={group.supplierId} className="flex flex-wrap items-center justify-between gap-3 py-3">
                              <div className="min-w-0">
                                <p className="break-words text-sm font-medium text-ink">{group.supplierName}{group.spNumber ? ` · ${group.spNumber}` : ''}</p>
                                <p className="mt-0.5 text-xs text-ink-soft">
                                  {group.issueStatus === 'ISSUED' ? 'SP terbit' : group.issueStatus === 'ISSUING' ? 'SP sedang diterbitkan' : group.issueStatus === 'REVIEW_REQUIRED' ? 'Perlu review penawaran' : 'Penerbitan SP gagal'} · {' '}
                                  {group.emailStatus === 'SENT' ? 'email diterima server' : group.emailStatus === 'FAILED' ? 'email gagal' : group.emailStatus === 'DELIVERY_UNKNOWN' ? 'hasil email belum pasti' : group.emailStatus === 'SENDING' ? 'email sedang dikirim' : group.emailStatus === 'NOT_ATTEMPTED' ? 'email belum dicoba' : 'email tidak berlaku'}
                                  {group.receiptStatus && ` · ${group.receiptStatus === 'COMPLETE' ? 'faktur lengkap' : group.receiptStatus === 'PARTIALLY_RECEIVED' ? 'faktur sebagian' : 'menunggu faktur'}`}
                                </p>
                                {group.issue && <p className="mt-1 text-xs text-warn-ink">{group.issue.message}</p>}
                                {group.emailIssue && <p className="mt-1 text-xs text-danger-ink">Kode {group.emailIssue.code}{group.emailIssue.retryable ? ', dapat dicoba ulang' : ', periksa status PBF sebelum mengirim ulang'}</p>}
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-sm tabular-nums text-ink">{formatRupiah(group.subtotal)}</span>
                                {group.emailStatus === 'FAILED' && group.purchaseOrderId && (
                                  <button type="button" className={secondaryBtn} disabled={!canIssue || retryingEmail !== null} onClick={() => void resendMarketplaceEmail(group.purchaseOrderId!, group.spNumber ?? 'SP')}>
                                    {retryingEmail === group.purchaseOrderId ? 'Mengirim email…' : 'Kirim ulang email SP'}
                                  </button>
                                )}
                                {group.purchaseOrderId && (
                                  <button
                                    type="button"
                                    className={secondaryBtn}
                                    onClick={() => navigateTo(`/invoices?purchaseOrderId=${encodeURIComponent(group.purchaseOrderId!)}`)}
                                  >
                                    {group.receiptStatus === 'COMPLETE' ? 'Lihat faktur' : 'Terima faktur'}
                                  </button>
                                )}
                              </div>
                              <details className="w-full text-sm">
                                <summary className="inline-flex min-h-8 cursor-pointer items-center font-semibold text-action underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action">Lihat rincian SP</summary>
                                <ul className="mt-2 divide-y divide-line border-y border-line">
                                  {group.items.map((item) => (
                                    <li key={`${item.offerVersionId}:${item.medicineId}`} className="flex flex-wrap justify-between gap-2 py-2 text-xs">
                                      <span>{item.medicineName} · {formatNumberId(item.orderedBaseQty)} {item.baseUnit}</span>
                                      <span className="tabular-nums">{formatNumberId(item.quantityPacks)} {item.packageLabel} × {formatRupiah(item.pricePerPack)}</span>
                                      {item.receivedPacks !== undefined && (
                                        <span className="basis-full text-ink-soft">
                                          {formatNumberId(item.receivedPacks)} {item.packageLabel} diterima · {formatNumberId(item.remainingPacks ?? 0)} menunggu
                                        </span>
                                      )}
                                    </li>
                                  ))}
                                </ul>
                              </details>
                            </li>
                          ))}
                          {request.groups.length === 0 && <li className="py-3 text-sm text-ink-soft">Penerbitan sedang diproses. Muat ulang Pesanan terbaru untuk melihat hasil per PBF.</li>}
                        </ul>
                        {firstRemaining && (
                          <button type="button" className={secondaryBtn} onClick={() => navigateTo(`/marketplace?${new URLSearchParams({
                            origin: request.origin,
                            requestId: request.requestId,
                            medicineId: firstRemaining.medicineId,
                            requestedBaseQty: String(firstRemaining.notOrderedBaseQty),
                          })}`)}>
                            Tinjau sisa {formatNumberId(firstRemaining.notOrderedBaseQty)} {firstRemaining.baseUnit}
                          </button>
                        )}
                      </li>
                    );
                  })}
                  {marketplaceRequests.length === 0 && !ordersError && (
                    <li className="px-4 py-4 text-sm text-ink-muted">Belum ada kebutuhan Marketplace PBF yang diterbitkan.</li>
                  )}
                </ul>
                <h3 className="mt-5 text-sm font-semibold text-ink">Pesanan manual</h3>
                <ul className="mt-4 divide-y divide-line rounded-panel border border-line bg-surface">
                  {orders.filter((order) => !order.marketplaceRequestId).map((order) => (
                    <li
                      key={order.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                    >
                      <div>
                        <p className="text-sm font-semibold text-ink">
                          <span className="font-mono">{order.spNumber}</span> ·{' '}
                          {order.supplierName || 'PBF'}
                        </p>
                        <p className="mt-0.5 text-xs text-ink-muted">
                          <span className="tabular-nums">{formatDateId(order.createdAt)}</span> ·{' '}
                          {order.status === 'SENT_EMAIL'
                            ? 'Email terkirim'
                            : order.status === 'RECEIVED'
                              ? 'Pesanan diterima'
                              : 'SP diterbitkan, email belum terkirim'}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <StatusBadge kind="po" status={order.status} compact />
                        {order.status === 'ISSUED' && (
                          <button
                            type="button"
                            className={secondaryBtn}
                            disabled={!canIssue || retryingEmail !== null}
                            onClick={() => void resend(order)}
                          >
                            {retryingEmail === order.id ? 'Mengirim email...' : 'Kirim ulang email'}
                          </button>
                        )}
                      </div>
                    </li>
                  ))}
                  {orders.every((order) => Boolean(order.marketplaceRequestId)) && !ordersError && (
                    <li className="px-4 py-8 text-center text-sm text-ink-muted">
                      Belum ada surat pesanan yang tercatat.
                    </li>
                  )}
                </ul>
              </section>
            </>
          ) : null}
        </section>
      )}

      {/* Dialog Tinjauan & Penerbitan SP per PBF */}
      <AccessibleDialog
        open={dialog}
        onClose={() => {
          if (!issuingRef.current) setDialog(false);
        }}
        closeDisabled={issuing}
        labelledBy="sp-dialog-title"
        className="w-[720px] rounded-panel bg-surface p-0 text-ink"
      >
        <header className="flex items-center justify-between gap-3 border-b border-line p-5">
          <div>
            <h2 id="sp-dialog-title" className="text-lg font-semibold text-ink">
              Tinjau pesanan per PBF
            </h2>
            <p className="mt-0.5 text-xs text-ink-soft">
              {formatNumberId(groups.size)} kelompok PBF · {formatNumberId(selectedItems.length)} obat
            </p>
          </div>
          <button
            aria-label="Tutup tinjauan pesanan"
            type="button"
            disabled={issuing}
            onClick={() => setDialog(false)}
            className="rounded-control p-2 text-ink-soft hover:bg-hover hover:text-ink"
          >
            <X className="h-5 w-5" />
          </button>
        </header>

        <div className="max-h-[65vh] space-y-5 overflow-y-auto p-5">
          {sipaBlockReason && (
            <div
              role="status"
              className="flex items-start gap-2 rounded-control border border-warn-line bg-cream p-3 text-sm text-warn-ink"
            >
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <p>{sipaBlockReason}</p>
            </div>
          )}

          {/* Hasil Parsial Per Kelompok PBF */}
          {groupResults.length > 0 && (
            <div className="space-y-2" aria-live="polite">
              {groupResults.map((res) => (
                <div
                  key={`${res.supplierId}-${res.status}`}
                  role={res.status === 'error' ? 'alert' : 'status'}
                  className={`flex items-start gap-2.5 rounded-control border p-3 text-xs ${
                    res.status === 'success'
                      ? 'border-line-input bg-selected text-ink'
                      : 'border-danger bg-danger-soft text-danger-ink'
                  }`}
                >
                  {res.status === 'success' ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-action" />
                  ) : (
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-danger-ink" />
                  )}
                  <div>
                    <p className="font-semibold">
                      {res.supplierName} ({res.status === 'success' ? 'Berhasil' : 'Perlu ulang'})
                    </p>
                    <p className="mt-0.5 leading-relaxed">{res.message}</p>
                  </div>
                </div>
              ))}
            </div>
          )}

          <label className="block text-sm font-medium text-ink">
            Cari PBF untuk mengubah tujuan pesanan
            <input
              disabled={issuing}
              value={supplierQuery}
              onChange={(event) => setSupplierQuery(event.target.value)}
              className="mt-1.5 h-10 w-full rounded-control border border-line-input bg-surface px-3 text-sm font-normal text-ink"
              placeholder="Ketik nama PBF..."
            />
          </label>
          {supplierError && (
            <p role="alert" className="text-xs text-danger-ink">
              {supplierError}
            </p>
          )}

          {Array.from(groups, ([id, group]) => (
            <section key={id || 'unassigned'} className="border-t border-line pt-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-ink">
                  {id ? supplierName(id) : 'PBF belum dipilih'}
                </h3>
                {id && attemptKeys[id] && (
                  <span className="font-mono text-[11px] text-ink-muted">
                    Kunci percobaan siap
                  </span>
                )}
              </div>
              <ul className="mt-2 divide-y divide-line">
                {group.map((item) => (
                  <li key={item.medicineId} className="space-y-2 py-3">
                    <div className="flex justify-between gap-3 text-sm">
                      <span className="font-medium text-ink">{item.name}</span>
                      <span className="whitespace-nowrap font-semibold tabular-nums text-ink">
                        {formatNumberId(qty(item))} {item.baseUnit}
                      </span>
                    </div>
                    <label className="block text-xs text-ink-soft">
                      PBF tujuan untuk {item.name}
                      <select
                        disabled={issuing}
                        value={supplierId(item)}
                        onChange={(event) =>
                          setSupplierAssignments((previous) => ({
                            ...previous,
                            [item.medicineId]: event.target.value,
                          }))
                        }
                        className="mt-1 h-10 w-full rounded-control border border-line-input bg-surface px-2.5 text-sm text-ink"
                      >
                        <option value="">Pilih PBF tujuan</option>
                        {item.recommendedSupplier &&
                          !suppliers.some(
                            (supplier) => supplier.id === item.recommendedSupplier?.supplierId,
                          ) && (
                            <option value={item.recommendedSupplier.supplierId}>
                              {item.recommendedSupplier.supplierName}
                            </option>
                          )}
                        {supplierId(item) &&
                          supplierId(item) !== item.recommendedSupplier?.supplierId &&
                          !suppliers.some((supplier) => supplier.id === supplierId(item)) && (
                            <option value={supplierId(item)}>
                              {supplierName(supplierId(item))}
                            </option>
                          )}
                        {suppliers.map((supplier) => (
                          <option key={supplier.id} value={supplier.id}>
                            {supplier.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    {supplierId(item) !== item.recommendedSupplier?.supplierId && (
                      <p className="text-xs text-ink-muted">
                        Biaya belum tersedia untuk PBF ini. Estimasi tidak dicantumkan pada pesanan.
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ))}

          <label className="block text-sm font-medium text-ink">
            Catatan pesanan (opsional)
            <textarea
              disabled={issuing}
              maxLength={2000}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              className="mt-1.5 min-h-20 w-full rounded-control border border-line-input bg-surface p-3 text-sm font-normal text-ink"
            />
          </label>

          <p className="text-sm text-ink-soft">
            Estimasi untuk item dengan riwayat harga:{' '}
            <strong className="whitespace-nowrap tabular-nums text-ink">
              {formatRupiah(estimate)}
            </strong>
          </p>

          {!validSelection && (
            <p className="text-sm text-danger-ink">
              Pilih PBF untuk setiap obat dan gunakan jumlah bilangan bulat di atas nol.
            </p>
          )}
        </div>

        <footer className="flex flex-wrap justify-end gap-3 border-t border-line p-5">
          <button
            type="button"
            disabled={issuing}
            onClick={() => setDialog(false)}
            className={secondaryBtn}
          >
            Kembali ke defekta
          </button>
          <button
            type="button"
            disabled={!canIssue || !validSelection || issuing}
            onClick={() => void issue()}
            className="inline-flex min-h-11 items-center gap-2 rounded-control bg-action px-4 text-sm font-semibold text-nav-ink hover:bg-action-hover active:bg-action-press disabled:opacity-40"
          >
            <Send className="h-4 w-4" />
            <span>
              {issuing
                ? 'Menerbitkan pesanan...'
                : `Terbitkan ${groups.size} SP dan kirim email`}
            </span>
          </button>
        </footer>
      </AccessibleDialog>
    </div>
  );
}

export default ParetoDefektaPage;
