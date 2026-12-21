import { useEffect, useState } from 'react';
import type { MarketplaceReferenceSnapshotRowDto, ValidateMarketplaceSelectionRequestDto } from '@shared/api-contracts';
import { ApiError } from '@/lib/api-client';
import { useAuthStore } from '@/stores/auth.store';

export const control = 'min-h-11 min-w-0 rounded-control border border-line-input bg-surface px-3 text-sm text-ink';
export const secondary = `${control} inline-flex items-center justify-center gap-2 py-2 text-center font-semibold hover:bg-hover disabled:opacity-50`;
export const primary = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-control bg-action px-4 py-2 text-center text-sm font-semibold text-nav-ink hover:bg-action-hover disabled:opacity-50';
export const linkStyle = 'inline-flex min-h-11 items-center gap-1.5 rounded-control text-sm font-semibold text-action underline-offset-4 hover:underline';

export const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function parseQuantity(value: string | null | undefined) {
  if (!value || !/^\d+$/u.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed <= 2_147_483_647 ? parsed : null;
}

export function orderError(error: unknown, fallback: string) {
  if (error instanceof ApiError) {
    if (error.statusCode === 403) return `${error.message} Periksa izin akun dan apotek aktif.`;
    return error.message;
  }
  return fallback;
}

export function issueMessages(error: unknown): string[] {
  if (!(error instanceof ApiError) || !error.details || typeof error.details !== 'object') return [];
  const { issues } = error.details as { issues?: unknown };
  if (!Array.isArray(issues)) return [];
  return issues.flatMap((issue) => issue && typeof issue.message === 'string' ? [issue.message] : []);
}

export type OrderOrigin = ValidateMarketplaceSelectionRequestDto['origin'];
export type OrderSelection = ValidateMarketplaceSelectionRequestDto['selections'][number];
export interface OrderLine {
  medicineId: string;
  medicineName?: string;
  baseUnit?: string;
  requestedBaseQty: number;
  origin: OrderOrigin;
  selections: OrderSelection[];
  selectedOffers?: Array<{
    offerVersionId: string;
    supplierId: string;
    supplierName: string;
    packageLabel: string;
    unitsPerPack: number;
    pricePerPack: number;
  }>;
}
export interface OrderDraft {
  version: 1;
  origin: OrderOrigin;
  lines: OrderLine[];
  references?: ReferenceDraftLine[];
}

export type ReferenceDraftLine = Pick<MarketplaceReferenceSnapshotRowDto,
  'sourceRowId' | 'productNameRaw' | 'supplierNameRaw' | 'packageDisplayRaw' | 'offerPriceRaw'> & { quantityPacks: number };

export function newDraft(): OrderDraft {
  return { version: 1, origin: 'MARKETPLACE', lines: [] };
}

const prefix = 'rhs:order-barang:v1:';
const draftMemory = new Map<string, OrderDraft>();

export function orderScope(): string {
  const { user, outletId } = useAuthStore.getState();
  return `${user?.id ?? 'guest'}:${outletId ?? 'legacy'}`;
}

export function readDraft(key: string): OrderDraft {
  if (draftMemory.has(key)) return draftMemory.get(key)!;
  try {
    const raw = sessionStorage.getItem(prefix + key);
    if (raw) {
      const stored = JSON.parse(raw) as OrderDraft;
      if (stored.version === 1 && Array.isArray(stored.lines)) return stored;
    }
  } catch {
    // A blocked storage backend leaves the active draft in memory.
  }
  return newDraft();
}

export function storeDraft(key: string, draft: OrderDraft): boolean {
  draftMemory.set(key, draft);
  try {
    if (draft.lines.length || draft.references?.length) sessionStorage.setItem(prefix + key, JSON.stringify(draft));
    else sessionStorage.removeItem(prefix + key);
    return true;
  } catch {
    return false;
  }
}

useAuthStore.subscribe((next, previous) => {
  if (!previous.user || next.user?.id === previous.user.id) return;
  draftMemory.clear();
  try {
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith(prefix)) sessionStorage.removeItem(key);
    }
  } catch {
    // The memory draft has already been removed.
  }
});

export function attemptKey(scope: string): string {
  return `${prefix}${scope}:issue`;
}

interface ReadState<T> {
  key: string;
  data?: T;
  error?: unknown;
}

export function useOrderRead<T>(
  key: string,
  load: (signal: AbortSignal) => Promise<T>,
) {
  const [state, setState] = useState<ReadState<T>>({ key: '' });
  const [attempt, setAttempt] = useState(0);
  const requestKey = `${key}:retry-${attempt}`;
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal).then((data) => {
      if (!controller.signal.aborted) setState({ key: requestKey, data });
    }, (error: unknown) => {
      if (!controller.signal.aborted) setState({ key: requestKey, error });
    });
    return () => controller.abort();
    // The request key describes every input that changes the response.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestKey]);

  return {
    data: state.key === requestKey ? state.data : undefined,
    error: state.key === requestKey ? state.error : undefined,
    loading: state.key !== requestKey,
    retry: () => setAttempt((value) => value + 1),
  };
}
