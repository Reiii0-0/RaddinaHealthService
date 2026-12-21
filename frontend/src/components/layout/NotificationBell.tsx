import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Bell, ChevronRight, CircleAlert, LoaderCircle } from 'lucide-react';
import { notificationsApi } from '@/lib/api-client';
import { formatDateId } from '@/lib/formatters';
import type { ActiveAlertDto } from '@shared/api-contracts';
import type { NotificationHistoryItemDto } from '@shared/notification-history';

type NotificationView = 'active' | 'history';

export function NotificationBell({ onNavigate }: { onNavigate: (href: string) => void }) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<NotificationView>('active');
  const [items, setItems] = useState<ActiveAlertDto[]>([]);
  const [count, setCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [historyItems, setHistoryItems] = useState<NotificationHistoryItemDto[]>([]);
  const [unreadCount, setUnreadCount] = useState<number | null>(null);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState('');
  const [pendingReadId, setPendingReadId] = useState<string | null>(null);
  const [readError, setReadError] = useState<{ id: string; message: string } | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const requestVersionRef = useRef(0);
  const historyRequestVersionRef = useRef(0);

  const loadAlerts = useCallback(async (showLoading = true) => {
    const requestVersion = ++requestVersionRef.current;
    if (showLoading) setLoading(true);
    setError('');
    try {
      const response = await notificationsApi.active();
      if (requestVersion !== requestVersionRef.current) return;
      setItems(response.items);
      setCount(response.activeCount);
    } catch (failure) {
      if (requestVersion !== requestVersionRef.current) return;
      setError(failure instanceof Error
        ? failure.message
        : 'Peringatan gagal dimuat (kode HTTP tidak tersedia) karena respons tidak dapat dibaca. Periksa koneksi lalu muat ulang peringatan.');
    } finally {
      if (requestVersion === requestVersionRef.current) setLoading(false);
    }
  }, []);

  const loadHistory = useCallback(async (showLoading = true) => {
    const requestVersion = ++historyRequestVersionRef.current;
    if (showLoading) setHistoryLoading(true);
    setHistoryError('');
    try {
      const response = await notificationsApi.history();
      if (requestVersion !== historyRequestVersionRef.current) return;
      setHistoryItems(response.items);
      setUnreadCount(response.unreadCount);
    } catch (failure) {
      if (requestVersion !== historyRequestVersionRef.current) return;
      setHistoryError(failure instanceof Error
        ? failure.message
        : 'Riwayat gagal dimuat (kode HTTP tidak tersedia) karena respons tidak dapat dibaca. Periksa koneksi lalu muat ulang riwayat.');
    } finally {
      if (requestVersion === historyRequestVersionRef.current) setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAlerts().then(() => loadHistory(false));
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') {
        void loadAlerts(false).then(() => loadHistory(false));
      }
    };
    const intervalId = window.setInterval(refreshWhenVisible, 60_000);
    window.addEventListener('focus', refreshWhenVisible);
    document.addEventListener('visibilitychange', refreshWhenVisible);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', refreshWhenVisible);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
      requestVersionRef.current += 1;
      historyRequestVersionRef.current += 1;
    };
  }, [loadAlerts, loadHistory]);

  useEffect(() => {
    if (open && view === 'active') void loadAlerts().then(() => loadHistory(false));
  }, [open, view, loadAlerts, loadHistory]);

  useEffect(() => {
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent && event.key === 'Escape' && open) {
        setOpen(false);
        if (panelRef.current?.contains(document.activeElement)) buttonRef.current?.focus();
      }
      if (event instanceof MouseEvent && !panelRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  const openAlert = (href: string) => {
    setOpen(false);
    onNavigate(href);
  };

  const openHistoryItem = async (item: NotificationHistoryItemDto) => {
    if (pendingReadId) return;
    setReadError(null);
    if (item.readAt) {
      openAlert(item.href);
      return;
    }

    setPendingReadId(item.id);
    try {
      const result = await notificationsApi.markRead(item.id);
      setHistoryItems((current) => current.map((entry) =>
        entry.id === item.id ? { ...entry, readAt: result.readAt } : entry,
      ));
      setUnreadCount((current) => current === null ? null : Math.max(0, current - 1));
      openAlert(item.href);
    } catch (failure) {
      setReadError({
        id: item.id,
        message: failure instanceof Error
          ? failure.message
          : 'Notifikasi gagal ditandai dibaca (kode HTTP tidak tersedia) karena server tidak mengonfirmasi perubahan. Periksa koneksi lalu coba tandai dibaca lagi.',
      });
    } finally {
      setPendingReadId(null);
    }
  };

  return (
    <div className="relative" ref={panelRef}>
      <button
        ref={buttonRef}
        type="button"
        aria-label={`Notifikasi, ${count} peringatan aktif, ${unreadCount === null ? 'jumlah belum dibaca belum dimuat' : `${unreadCount} belum dibaca`}`}
        aria-expanded={open}
        aria-controls="notification-panel"
        onClick={() => setOpen((value) => !value)}
        className="relative inline-flex h-11 w-11 items-center justify-center rounded-control border border-line-input bg-surface text-ink hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action"
      >
        <Bell className="h-5 w-5 text-action" strokeWidth={1.8} />
        {count > 0 && (
          <span aria-hidden="true" className="absolute -right-1 -top-1 flex min-h-5 min-w-5 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-bold tabular-nums text-white">
            {count > 99 ? '99+' : count}
          </span>
        )}
      </button>

      {open && (
        <section
          id="notification-panel"
          aria-label="Notifikasi"
          className="rhs-alert-panel absolute right-0 top-[calc(100%+8px)] z-50 w-[min(22rem,calc(100vw-2rem))] overflow-hidden rounded-panel bg-surface text-ink shadow-float"
        >
          <header className="flex items-center justify-between border-b border-line px-4 py-3">
            <h2 className="text-sm font-semibold">Notifikasi</h2>
            {view === 'active' && count > 0 && <span className="text-xs font-medium tabular-nums text-ink-soft">{count} jenis aktif</span>}
            {view === 'history' && unreadCount !== null && <span className="text-xs font-medium tabular-nums text-ink-soft">{unreadCount} belum dibaca</span>}
          </header>

          <div className="border-b border-line px-4 py-2">
            <div className="flex rounded-control border border-line-input p-1" role="group" aria-label="Tampilan notifikasi">
              <button
                type="button"
                aria-pressed={view === 'active'}
                aria-controls="notification-list"
                onClick={() => setView('active')}
                className={`min-h-9 flex-1 rounded-[6px] px-2 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-action ${view === 'active' ? 'bg-selected text-action' : 'text-ink-soft hover:bg-hover'}`}
              >
                Aktif ({count})
              </button>
              <button
                type="button"
                aria-pressed={view === 'history'}
                aria-controls="notification-list"
                onClick={() => setView('history')}
                className={`min-h-9 flex-1 rounded-[6px] px-2 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-action ${view === 'history' ? 'bg-selected text-action' : 'text-ink-soft hover:bg-hover'}`}
              >
                {unreadCount === null ? 'Riwayat' : `Riwayat (${unreadCount} belum dibaca)`}
              </button>
            </div>
          </div>

          <div id="notification-list">
            {view === 'active' ? (
              loading ? (
                <p role="status" className="flex items-center gap-2 px-4 py-6 text-sm text-ink-soft">
                  <LoaderCircle className="h-4 w-4 animate-spin" /> Memuat peringatan...
                </p>
              ) : error ? (
                <div className="p-4">
                  <p role="alert" className="text-sm text-danger-ink">{error}</p>
                  <button type="button" onClick={() => void loadAlerts()} className="mt-3 min-h-10 rounded-control border border-line-input px-3 text-sm font-semibold hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action">Muat ulang peringatan</button>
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
              )
            ) : historyLoading ? (
              <p role="status" className="flex items-center gap-2 px-4 py-6 text-sm text-ink-soft">
                <LoaderCircle className="h-4 w-4 animate-spin" /> Memuat riwayat...
              </p>
            ) : historyError ? (
              <div className="p-4">
                <p role="alert" className="text-sm text-danger-ink">{historyError}</p>
                <button type="button" onClick={() => void loadHistory()} className="mt-3 min-h-10 rounded-control border border-line-input px-3 text-sm font-semibold hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action">Muat ulang riwayat</button>
              </div>
            ) : historyItems.length === 0 ? (
              <p className="px-4 py-6 text-sm text-ink-soft">Belum ada riwayat peringatan.</p>
            ) : (
              <ul className="max-h-[min(60vh,26rem)] divide-y divide-line overflow-y-auto">
                {historyItems.map((item) => {
                  const Icon = item.severity === 'urgent' ? CircleAlert : AlertTriangle;
                  const isPending = pendingReadId === item.id;
                  const isUnread = !item.readAt;
                  const itemError = readError?.id === item.id ? readError.message : '';
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        disabled={isPending || Boolean(pendingReadId)}
                        aria-label={`${isUnread ? 'Tandai dibaca dan buka' : 'Buka'}: ${item.title}`}
                        onClick={() => void openHistoryItem(item)}
                        className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-hover disabled:cursor-wait disabled:opacity-70 focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-action"
                      >
                        <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${item.severity === 'urgent' ? 'text-danger-ink' : 'text-warn-ink'}`} strokeWidth={1.9} />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-start justify-between gap-2 text-sm font-semibold">
                            {item.title}<span className="shrink-0 tabular-nums text-ink-soft">{item.affectedCount}</span>
                          </span>
                          <span className="mt-1 block text-xs leading-5 text-ink-soft">{item.detail}</span>
                          <span className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-muted">
                            <span>{formatDateId(item.occurredAt, { includeTime: true })}</span>
                            <span aria-hidden="true">·</span>
                            <span>{item.resolvedAt ? `Selesai ${formatDateId(item.resolvedAt, { includeTime: true })}` : 'Belum selesai'}</span>
                            <span aria-hidden="true">·</span>
                            <span className={isUnread ? 'font-semibold text-action' : ''}>{isUnread ? 'Belum dibaca' : 'Sudah dibaca'}</span>
                          </span>
                        </span>
                        {isPending ? <LoaderCircle className="mt-1 h-4 w-4 shrink-0 animate-spin text-action" /> : <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-ink-muted" />}
                      </button>
                      {itemError && (
                        <div className="border-t border-line bg-danger-bg px-4 py-3">
                          <p role="alert" className="text-xs leading-5 text-danger-ink">{itemError}</p>
                          <button
                            type="button"
                            onClick={() => void openHistoryItem(item)}
                            disabled={Boolean(pendingReadId)}
                            className="mt-2 min-h-9 rounded-control border border-line-input bg-surface px-3 text-xs font-semibold text-ink hover:bg-hover disabled:cursor-wait disabled:opacity-70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action"
                          >
                            Coba tandai dibaca lagi
                          </button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
