import { useEffect, useRef, type ReactNode, type KeyboardEvent } from 'react';

interface AccessibleDialogProps {
  open: boolean;
  onClose: () => void;
  labelledBy: string;
  describedBy?: string;
  className?: string;
  children: ReactNode;
  closeDisabled?: boolean;
}

/** The browser supplies the focus trap, inert background and Escape handling. */
export function AccessibleDialog({ open, onClose, labelledBy, describedBy, className = '', children, closeDisabled = false }: AccessibleDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || !open) return;
    const previous = document.activeElement;
    const oldOverflow = document.body.style.overflow;
    dialog.showModal();
    document.body.style.overflow = 'hidden';
    return () => {
      dialog.close();
      document.body.style.overflow = oldOverflow;
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, [open]);
  const trapTab = (event: KeyboardEvent<HTMLDialogElement>) => {
    if (event.key !== 'Tab') return;
    const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
      'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
    )).filter((element) => element.getClientRects().length > 0);
    const first = controls[0];
    const last = controls.at(-1);
    if (!first) {event.preventDefault(); event.currentTarget.focus(); return;}
    if (event.shiftKey && (document.activeElement === first || document.activeElement === event.currentTarget)) {
      event.preventDefault(); last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault(); first.focus();
    }
  };
  return <dialog ref={ref} tabIndex={-1} onKeyDown={trapTab} aria-labelledby={labelledBy} aria-describedby={describedBy}
    className={`rhs-dialog ${className}`}
    onCancel={(event) => { event.preventDefault(); if (!closeDisabled) onClose(); }}
    onClick={(event) => { if (event.target === event.currentTarget && !closeDisabled) {
      const bounds = event.currentTarget.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) onClose();
    } }}>
    {children}
  </dialog>;
}
