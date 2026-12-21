import { AccessibleDialog } from './AccessibleDialog';
import { AlertTriangle, Check, X } from 'lucide-react';

interface ConfirmModalProps {
  isOpen: boolean;
  isPending?: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'danger' | 'warning' | 'primary';
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmModal({
  isOpen,
  isPending = false,
  title,
  description,
  confirmLabel = 'Lanjutkan tindakan',
  cancelLabel = 'Batal',
  variant = 'danger',
  onConfirm,
  onCancel,
}: ConfirmModalProps) {
  if (!isOpen) return null;

  const variantStyles = {
    danger: {
      iconBg: 'bg-danger-soft text-danger-ink',
      button: 'bg-danger hover:bg-danger-ink text-white',
    },
    warning: {
      iconBg: 'bg-cream text-warn-ink',
      button: 'bg-warn-line hover:bg-warn-ink text-white',
    },
    primary: {
      iconBg: 'bg-selected text-action',
      button: 'bg-action hover:bg-action-hover text-nav-ink',
    },
  }[variant];

  return (
    <AccessibleDialog
      open={isOpen}
      onClose={onCancel}
      labelledBy="confirm-modal-title"
      className="w-full max-w-[480px] rounded-panel bg-surface p-0 text-ink"
      closeDisabled={isPending}
    >
      <div className="relative w-full p-5">
        <div className="flex items-start gap-3.5">
          <div
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-control ${variantStyles.iconBg}`}
          >
            <AlertTriangle className="h-5 w-5" strokeWidth={1.75} />
          </div>

          <div className="min-w-0 flex-1">
            <h2 id="confirm-modal-title" className="text-lg font-semibold text-ink">
              {title}
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-ink-soft">{description}</p>
          </div>

          <button
            type="button"
            disabled={isPending}
            onClick={onCancel}
            aria-label="Tutup dialog"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-control text-ink-soft hover:bg-hover hover:text-ink"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-end gap-2.5 border-t border-line pt-4">
          <button
            type="button"
            autoFocus
            disabled={isPending}
            onClick={onCancel}
            className="min-h-11 rounded-control border border-line-input bg-surface px-4 py-2 text-sm font-semibold text-ink hover:bg-hover"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={isPending}
            onClick={onConfirm}
            className={`flex min-h-11 items-center gap-1.5 rounded-control px-4 py-2 text-sm font-semibold ${variantStyles.button}`}
          >
            <Check className="h-4 w-4" strokeWidth={2} />
            <span>{isPending ? 'Memproses...' : confirmLabel}</span>
          </button>
        </div>
      </div>
    </AccessibleDialog>
  );
}
