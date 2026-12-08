import React from 'react';
import { AlertTriangle, Clock, ShieldAlert, ShieldCheck, XCircle } from 'lucide-react';
import type {
  BatchExpiryStatus,
  DrugClassification,
  ParetoClass,
  PaymentStatus,
  PurchaseOrderStatus,
  StockMovementType,
  UserRole,
} from '@shared/api-contracts';
import {
  type BadgeVisualMeta,
  getBatchStatusMeta,
  getDrugClassMeta,
  getMovementTypeMeta,
  getParetoClassMeta,
  getPaymentStatusMeta,
  getPurchaseOrderStatusMeta,
  getRoleMeta,
  getSipaStatusMeta,
} from '@/lib/formatters';

export type StatusBadgeKind =
  | 'batch'
  | 'pareto'
  | 'drug'
  | 'sipa'
  | 'role'
  | 'movement'
  | 'po'
  | 'payment'
  | 'custom';

export type SemanticTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral' | 'ink';

export interface StatusBadgeProps {
  kind?: StatusBadgeKind;
  tone?: SemanticTone;
  variant?: SemanticTone | StatusBadgeKind;
  status?:
    | BatchExpiryStatus
    | ParetoClass
    | DrugClassification
    | UserRole
    | StockMovementType
    | PurchaseOrderStatus
    | PaymentStatus
    | string;
  paretoClass?: ParetoClass;
  classification?: DrugClassification;
  role?: UserRole;
  movementType?: StockMovementType;
  isSipaActive?: boolean;
  sipaExpiryDate?: string | null;
  daysUntilExpiry?: number;
  label?: string;
  children?: React.ReactNode;
  showDot?: boolean;
  compact?: boolean;
  className?: string;
  icon?: React.ReactNode;
}

function getJakartaTodayIso(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function computeJakartaDaysRemaining(dateInput: string | null | undefined): number | null {
  if (!dateInput) return null;
  const isoPart = dateInput.slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoPart);
  if (!match) return null;
  const [ty, tm, td] = getJakartaTodayIso().split('-').map(Number);
  const todayUtc = Date.UTC(ty, tm - 1, td);
  const targetUtc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Math.round((targetUtc - todayUtc) / 86400000);
}

function getToneMeta(tone: SemanticTone, label: string): BadgeVisualMeta {
  switch (tone) {
    case 'success':
      return {
        label,
        bgHex: '#B6D8C0',
        textHex: '#202E26',
        borderHex: '#716953',
        dotHex: '#234436',
        className: 'bg-selected text-ink border-line-input',
      };
    case 'warning':
      return {
        label,
        bgHex: '#ECDBBC',
        textHex: '#7A3E0C',
        borderHex: '#716953',
        dotHex: '#C2610F',
        className: 'bg-cream text-warn-ink border-line-input',
      };
    case 'danger':
      return {
        label,
        bgHex: '#FCE4E0',
        textHex: '#9F1F14',
        borderHex: '#B42318',
        dotHex: '#B42318',
        className: 'bg-danger-soft text-danger-ink border-danger',
      };
    case 'info':
      return {
        label,
        bgHex: '#C8D9BF',
        textHex: '#202E26',
        borderHex: '#716953',
        dotHex: '#234436',
        className: 'bg-sage text-ink border-line-input',
      };
    case 'ink':
      return {
        label,
        bgHex: '#234436',
        textHex: '#FFFBF3',
        borderHex: '#234436',
        dotHex: '#DCE7DA',
        className: 'bg-action text-white border-action',
      };
    case 'neutral':
    default:
      return {
        label,
        bgHex: '#E5D4B9',
        textHex: '#49574D',
        borderHex: '#716953',
        dotHex: '#716953',
        className: 'bg-sunken text-ink-soft border-line',
      };
  }
}

export function StatusBadge({
  kind,
  tone,
  variant,
  status,
  paretoClass,
  classification,
  role,
  movementType,
  isSipaActive,
  sipaExpiryDate,
  daysUntilExpiry,
  label,
  children,
  showDot = false,
  compact = false,
  className = '',
  icon,
}: StatusBadgeProps) {
  let meta: BadgeVisualMeta;
  let dynamicIcon: React.ReactNode = icon;

  if (kind === 'pareto' || paretoClass || status === 'A' || status === 'B' || status === 'C') {
    const pClass = (paretoClass || status || 'C') as ParetoClass;
    meta = getParetoClassMeta(pClass);
  } else if (kind === 'batch' || status === 'ACTIVE' || status === 'NEAR_EXPIRY' || status === 'EXPIRED') {
    const bStatus = (status || 'ACTIVE') as BatchExpiryStatus;
    meta = getBatchStatusMeta(bStatus, daysUntilExpiry);
    if (!dynamicIcon) {
      if (bStatus === 'EXPIRED' || (daysUntilExpiry !== undefined && daysUntilExpiry <= 0)) {
        dynamicIcon = <XCircle className="h-3.5 w-3.5" />;
      } else if (daysUntilExpiry !== undefined && daysUntilExpiry < 30) {
        dynamicIcon = <AlertTriangle className="h-3.5 w-3.5 text-warn-ink" />;
      } else if (daysUntilExpiry !== undefined && daysUntilExpiry < 90) {
        dynamicIcon = <Clock className="h-3.5 w-3.5 text-warn-ink" />;
      }
    }
  } else if (kind === 'drug' || classification) {
    const dClass = (classification || status || 'BEBAS') as DrugClassification;
    meta = getDrugClassMeta(dClass);
  } else if (kind === 'sipa' || isSipaActive !== undefined) {
    const jakartaDays = computeJakartaDaysRemaining(sipaExpiryDate);
    const effectiveActive =
      Boolean(isSipaActive) && (jakartaDays === null || jakartaDays > 0);
    meta = getSipaStatusMeta(effectiveActive, sipaExpiryDate, role);
    if (effectiveActive && jakartaDays !== null && jakartaDays <= 60) {
      meta = {
        ...meta,
        label: `SIPA aktif (sisa ${jakartaDays} hr)`,
      };
    }
    if (!dynamicIcon) {
      if (effectiveActive) {
        dynamicIcon = <ShieldCheck className="h-3.5 w-3.5 text-ink" />;
      } else {
        dynamicIcon = <ShieldAlert className="h-3.5 w-3.5 text-danger-ink" />;
      }
    }
  } else if (kind === 'role' || role || status === 'OWNER' || status === 'PHARMACIST' || status === 'CASHIER') {
    const uRole = (role || status || 'CASHIER') as UserRole;
    meta = getRoleMeta(uRole);
  } else if (kind === 'movement' || movementType) {
    const mType = (movementType || status || 'IN_INVOICE') as StockMovementType;
    meta = getMovementTypeMeta(mType);
  } else if (kind === 'po' && status) {
    meta = getPurchaseOrderStatusMeta(status as PurchaseOrderStatus);
  } else if (kind === 'payment' && status) {
    meta = getPaymentStatusMeta(status as PaymentStatus);
  } else if (tone) {
    meta = getToneMeta(tone, label || String(status || ''));
  } else if (variant) {
    meta = getToneMeta(variant as SemanticTone, label || String(status || ''));
  } else {
    meta = {
      label: label || String(status || ''),
      bgHex: '#E5D4B9',
      textHex: '#202E26',
      borderHex: '#716953',
      dotHex: '#716953',
      className: 'bg-sunken text-ink border-line',
    };
  }

  const displayContent = children || label || meta.label;

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold leading-normal ${
        compact ? 'h-5 px-2 text-[11px]' : 'h-6'
      } ${meta.className} ${className}`}
      aria-label={typeof displayContent === 'string' ? displayContent : undefined}
    >
      {dynamicIcon ? (
        <span className="shrink-0">{dynamicIcon}</span>
      ) : showDot ? (
        <span
          className="inline-block h-1.5 w-1.5 shrink-0 rounded-full"
          style={{ backgroundColor: meta.dotHex }}
          aria-hidden="true"
        />
      ) : null}
      <span className="truncate">{displayContent}</span>
    </span>
  );
}

export function ParetoClassBadge({
  paretoClass,
  compact,
  className,
}: {
  paretoClass: ParetoClass;
  compact?: boolean;
  className?: string;
}) {
  return <StatusBadge kind="pareto" paretoClass={paretoClass} compact={compact} className={className} />;
}

export function SipaStatusBadge({
  isSipaActive,
  sipaExpiryDate,
  role,
  compact,
  className,
}: {
  isSipaActive: boolean;
  sipaExpiryDate?: string | null;
  role?: UserRole;
  compact?: boolean;
  className?: string;
}) {
  return (
    <StatusBadge
      kind="sipa"
      isSipaActive={isSipaActive}
      sipaExpiryDate={sipaExpiryDate}
      role={role}
      compact={compact}
      className={className}
    />
  );
}

