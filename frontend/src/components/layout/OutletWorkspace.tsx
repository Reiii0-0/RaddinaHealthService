import { Suspense, useEffect, useState, type ReactNode } from 'react';
import type { OutletListDto } from '@shared/api-contracts';
import { ApiError, authApi, outletsApi } from '@/lib/api-client';
import { useAuthStore } from '@/stores/auth.store';
import { usePosCartStore } from '@/stores/pos-cart.store';
import { PageLoading } from '@/components/shared/PageLoading';
import { AppShell, navigateTo, normalizePathname, type AppModuleKey } from './AppShell';
import { OutletPicker } from './OutletPicker';

const outletPickerPath = '/pilih-apotek';
const buttonStyle = 'min-h-11 rounded-control bg-action px-4 text-sm font-semibold text-nav-ink hover:bg-action-hover disabled:opacity-50';

function safeLocalPath(value: string | null): string | null {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return null;
  try {
    const parsed = new URL(value, window.location.origin);
    if (parsed.origin !== window.location.origin || normalizePathname(parsed.pathname) === outletPickerPath) return null;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return null;
  }
}

function getWorkspaceReturnPath(defaultPath: string): string {
  const currentPath = normalizePathname(window.location.pathname);
  if (currentPath === outletPickerPath) {
    return safeLocalPath(new URLSearchParams(window.location.search).get('returnTo')) ?? defaultPath;
  }
  return safeLocalPath(`${window.location.pathname}${window.location.search}${window.location.hash}`) ?? defaultPath;
}

function getOutletSwitchDestination(returnTo: string): string {
  const destination = new URL(returnTo, window.location.origin);
  if (destination.pathname.startsWith('/marketplace')) return '/marketplace';
  if (destination.pathname === '/invoices' && destination.searchParams.has('purchaseOrderId')) {
    destination.searchParams.delete('purchaseOrderId');
  }
  return `${destination.pathname}${destination.search}${destination.hash}`;
}

function getFailureDetails(failure: unknown) {
  return {
    status: failure instanceof ApiError ? failure.statusCode : 0,
    reason: failure instanceof Error ? failure.message : 'server tidak merespons',
  };
}

function getCartSwitchMessage(itemCount: number): string {
  return `Apotek tidak berpindah karena keranjang POS masih berisi ${itemCount} barang. Selesaikan atau kosongkan keranjang, lalu pilih apotek lagi.`;
}

export function OutletWorkspace({ children, activeModule, defaultPath, showOutletPicker = false }: {
  children: ReactNode;
  activeModule?: AppModuleKey;
  defaultPath: string;
  showOutletPicker?: boolean;
}) {
  const outletId = useAuthStore(state => state.outletId);
  const user = useAuthStore(state => state.user);
  const selectOutlet = useAuthStore(state => state.selectOutlet);
  const clearSession = useAuthStore(state => state.clearSession);
  const [access, setAccess] = useState<OutletListDto | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [selectedOutletId, setSelectedOutletId] = useState(outletId);
  const [creating, setCreating] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => setSelectedOutletId(outletId), [outletId]);

  useEffect(() => {
    if (showOutletPicker && access?.mode === 'owner') setSelectedOutletId(outletId);
  }, [showOutletPicker, access?.mode, outletId]);

  useEffect(() => {
    let active = true;
    outletsApi.list().then(result => {
      if (!active) return;
      const selected = useAuthStore.getState().outletId;
      if (result.mode !== 'owner' && !result.outlets.some(outlet => outlet.id === selected)) {
        selectOutlet(result.outlets[0]?.id ?? null);
      }
      setAccess(result);
    }).catch(failure => {
      if (!active) return;
      const details = getFailureDetails(failure);
      setError(`Daftar apotek gagal dimuat dengan kode ${details.status}. ${details.reason} Periksa koneksi atau akses akun, lalu muat ulang daftar apotek.`);
    });
    return () => { active = false; };
  }, [retry, selectOutlet]);

  useEffect(() => {
    if (!access) return;
    if (showOutletPicker) {
      if (access.mode !== 'owner') navigateTo(defaultPath, { replace: true });
      return;
    }
    if (access.mode === 'owner' && !access.outlets.some(outlet => outlet.id === outletId)) {
      const returnTo = getWorkspaceReturnPath(defaultPath);
      navigateTo(`${outletPickerPath}?returnTo=${encodeURIComponent(returnTo)}`, { replace: true });
    }
  }, [access, showOutletPicker, outletId, defaultPath]);

  const cartItemCount = usePosCartStore(state => state.items.length);
  const activeOutlet = access?.outlets.find(outlet => outlet.id === outletId);
  const currentOutletId = activeOutlet?.id ?? null;
  const currentOutletName = activeOutlet?.name ?? null;

  async function createOutlet(name: string): Promise<boolean> {
    if (creating || !name.trim()) return false;
    setCreating(true);
    setError('');
    setNotice('');
    try {
      const outlet = await outletsApi.create(name.trim());
      setAccess(previous => previous && ({ ...previous, outlets: [...previous.outlets, outlet] }));
      if (!access?.outlets.some(item => item.id === selectedOutletId)) setSelectedOutletId(outlet.id);
      setNotice(`Apotek ${outlet.name} berhasil didaftarkan.`);
      return true;
    } catch (failure) {
      const details = getFailureDetails(failure);
      setError(`Apotek gagal didaftarkan dengan kode ${details.status}. ${details.reason} Periksa nama apotek atau koneksi, lalu coba lagi.`);
      return false;
    } finally {
      setCreating(false);
    }
  }

  function enterSelectedOutlet() {
    const selectedOutlet = access?.outlets.find(outlet => outlet.id === selectedOutletId);
    if (!selectedOutlet) {
      setError('Apotek belum dipilih dengan benar (0 pilihan yang sah). Pilih apotek terdaftar atau daftarkan apotek baru, lalu lanjutkan.');
      return;
    }
    if (selectedOutlet.id !== outletId && cartItemCount > 0) {
      setError(getCartSwitchMessage(cartItemCount));
      return;
    }
    const returnTo = getWorkspaceReturnPath(defaultPath);
    const changingExistingOutlet = Boolean(outletId) && selectedOutlet.id !== outletId;
    setError('');
    setNotice('');
    if (selectedOutlet.id !== outletId) selectOutlet(selectedOutlet.id);
    navigateTo(changingExistingOutlet ? getOutletSwitchDestination(returnTo) : returnTo, { replace: true });
  }

  async function signOutFromPicker() {
    try {
      await authApi.logout();
    } catch {
      // Local sign-out remains available when the server cannot be reached.
    } finally {
      clearSession();
      navigateTo('/login', { replace: true });
    }
  }

  if (!access) {
    if (!error) return <PageLoading fullPage label="Memuat daftar apotek…" />;

    return <section className="mx-auto max-w-lg space-y-3 p-6">
      <p role="alert" className="text-sm leading-relaxed text-danger-ink">{error}</p>
      <button className={buttonStyle} type="button" onClick={() => { setError(''); setRetry(current => current + 1); }}>Muat ulang daftar apotek</button>
      <button className="ml-3 min-h-11 px-3 font-semibold" type="button" onClick={() => clearSession()}>Kembali ke halaman masuk</button>
    </section>;
  }

  if (access.mode === 'legacy' && !outletId) {
    if (showOutletPicker) return <PageLoading fullPage label="Membuka ruang kerja…" />;
    return <AppShell activeModule={activeModule}><Suspense fallback={<PageLoading />}>{children}</Suspense></AppShell>;
  }

  if (access.mode === 'owner' && (showOutletPicker || !activeOutlet)) {
    const validSelectedOutletId = access.outlets.some(outlet => outlet.id === selectedOutletId) ? selectedOutletId : null;
    return <OutletPicker
      userName={user?.fullName ?? 'Pemilik apotek'}
      outlets={access.outlets}
      selectedOutletId={validSelectedOutletId}
      currentOutletId={currentOutletId}
      currentOutletName={currentOutletName}
      cartItemCount={cartItemCount}
      error={error}
      notice={notice}
      creating={creating}
      onSelectOutlet={id => { setError(''); setNotice(''); setSelectedOutletId(id); }}
      onContinue={enterSelectedOutlet}
      onCreateOutlet={createOutlet}
      onReturnToWorkspace={() => navigateTo(getWorkspaceReturnPath(defaultPath), { replace: true })}
      onSignOut={signOutFromPicker}
    />;
  }

  if (showOutletPicker) return <PageLoading fullPage label="Membuka ruang kerja…" />;

  if (!activeOutlet) {
    return <section className="mx-auto max-w-lg space-y-3 p-6">
      <p role="alert">Akun ini belum memiliki akses apotek. Hubungi pemilik apotek untuk mendapatkan akses.</p>
      <button className={buttonStyle} type="button" onClick={() => clearSession()}>Kembali ke halaman masuk</button>
    </section>;
  }

  const page = <Suspense fallback={<PageLoading />}>{children}</Suspense>;
  const workspaceToolbar = access.mode === 'owner' ? (
    <div className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line pb-4">
      <p className="flex flex-wrap items-baseline gap-x-1.5 text-sm text-ink-soft">
        <span>Apotek aktif</span><strong className="text-ink">{activeOutlet.name}</strong>
      </p>
      <button
        className="min-h-11 rounded-control px-3 text-sm font-semibold text-action hover:bg-hover"
        type="button"
        onClick={() => {
          const returnTo = `${window.location.pathname}${window.location.search}${window.location.hash}`;
          navigateTo(`${outletPickerPath}?returnTo=${encodeURIComponent(returnTo)}`);
        }}
      >
        Ganti apotek
      </button>
    </div>
  ) : activeModule === 'outlet-overview' ? undefined : (
    <div className="mb-5 border-b border-line pb-4">
      <p className="flex flex-wrap items-baseline gap-x-1.5 text-sm text-ink-soft">
        <span>Apotek aktif</span><strong className="text-ink">{activeOutlet.name}</strong>
      </p>
    </div>
  );

  return <AppShell key={activeOutlet.id} activeModule={activeModule} workspaceToolbar={workspaceToolbar}>{page}</AppShell>;
}
