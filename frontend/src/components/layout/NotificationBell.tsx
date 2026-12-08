import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Bell, ChevronRight, CircleAlert, LoaderCircle } from 'lucide-react';
import { notificationsApi } from '@/lib/api-client';
import type { ActiveAlertDto } from '@shared/api-contracts';

export function NotificationBell({ onNavigate }: { onNavigate: (href: string) => void }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<ActiveAlertDto[]>([]);
  const [count, setCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const panelRef = useRef<HTMLDivElement>(null);

  const loadAlerts = async () => {
    setLoading(true);
    setError('');
    try {
      const response = await notificationsApi.active();
      setItems(response.items);
      setCount(response.activeCount);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Peringatan belum dapat dimuat. Coba lagi.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAlerts();
  }, []);

  useEffect(() => {
    if (open) void loadAlerts();
  }, [open]);

  useEffect(() => {
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent && event.key === 'Escape') setOpen(false);
      if (event instanceof MouseEvent && !panelRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, []);

  const openAlert = (href: string) => {
    setOpen(false);
    onNavigate(href);
  };

  return (
    <div className="relative" ref={panelRef}>
      <button
        type="button"
        aria-label={`Peringatan aktif${count ? `, ${count}` : ''}`}
        aria-expanded={open}
        aria-controls="active-alerts-panel"
        onClick={() => setOpen((value) => !value)}
        className="relative inline-flex h-11 w-11 items-center justify-center rounded-control border border-line-input bg-surface text-ink hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action"
      >
        <Bell className="h-5 w-5 text-action" strokeWidth={1.8} />
        {count > 0 && (
          <span className="absolute -right-1 -top-1 flex min-h-5 min-w-5 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-bold tabular-nums text-white">
            {count > 99 ? '99+' : count}
          </span>
        )}
      </button>

      {open && (
        <section
          id="active-alerts-panel"
          aria-label="Peringatan aktif"
          className="absolute right-0 top-[calc(100%+8px)] z-50 w-[min(22rem,calc(100vw-2rem))] overflow-hidden rounded-panel border border-line bg-surface text-ink shadow-[0_12px_32px_rgba(20,40,30,0.18)]"
        >
          <header className="flex items-center justify-between border-b border-line px-4 py-3">
            <div>
              <h2 className="text-sm font-semibold">Peringatan aktif</h2>
              <p className="mt-0.5 text-xs text-ink-soft">Kondisi yang perlu ditinjau</p>
            </div>
            {count > 0 && <span className="text-xs font-medium tabular-nums text-ink-soft">{count} jenis</span>}
          </header>
          {loading ? (
            <p role="status" className="flex items-center gap-2 px-4 py-6 text-sm text-ink-soft">
              <LoaderCircle className="h-4 w-4 animate-spin" /> Memuat peringatan...
            </p>
          ) : error ? (
            <div className="p-4">
              <p role="alert" className="text-sm text-danger-ink">{error}</p>
              <button type="button" onClick={() => void loadAlerts()} className="mt-3 min-h-10 rounded-control border border-line-input px-3 text-sm font-semibold hover:bg-hover">Coba lagi</button>
            </div>
          ) : items.length === 0 ? (
            <p className="px-4 py-6 text-sm text-ink-soft">Tidak ada peringatan aktif saat ini.</p>
          ) : (
            <ul className="max-h-[min(60vh,26rem)] divide-y divide-line overflow-y-auto">
              {items.map((item) => {
                const Icon = item.severity === 'urgent' ? CircleAlert : AlertTriangle;
                return (
                  <li key={item.id}>
                    <button type="button" onClick={() => openAlert(item.href)} className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-hover focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-action">
                      <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${item.severity === 'urgent' ? 'text-danger-ink' : 'text-warn-ink'}`} strokeWidth={1.9} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-start justify-between gap-2 text-sm font-semibold">
                          {item.title}<span className="shrink-0 tabular-nums text-ink-soft">{item.affectedCount}</span>
                        </span>
                        <span className="mt-1 block text-xs leading-5 text-ink-soft">{item.detail}</span>
                      </span>
                      <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-ink-muted" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
