import React, { lazy, Suspense, useEffect, useState } from 'react';
import { Toaster } from 'sonner';
import { useAuthStore } from '@/stores/auth.store';
import { OutletWorkspace } from '@/components/layout/OutletWorkspace';
import { PageLoading } from '@/components/shared/PageLoading';
import {
  getDefaultNavItemForRole,
  navigateTo,
  normalizePathname,
  resolveAppRoute,
} from '@/components/layout/AppShell';

const LoginPage = lazy(() =>
  import('@/pages/LoginPage').then((module) => ({ default: module.LoginPage })),
);
const LandingPage = lazy(() =>
  import('@/pages/LandingPage').then((module) => ({ default: module.LandingPage })),
);
const RegisterPage = lazy(() =>
  import('@/pages/RegisterPage').then((module) => ({ default: module.RegisterPage })),
);
const MedicinesPage = lazy(() =>
  import('@/pages/MedicinesPage').then((module) => ({ default: module.MedicinesPage })),
);
const MarketplaceOffersPage = lazy(() =>
  import('@/pages/MarketplaceOffersPage').then((module) => ({ default: module.MarketplaceOffersPage })),
);
const MarketplaceImportPage = lazy(() =>
  import('@/pages/MarketplaceImportPage').then((module) => ({ default: module.MarketplaceImportPage })),
);
const PbfInvoicesPage = lazy(() =>
  import('@/pages/PbfInvoicesPage').then((module) => ({ default: module.PbfInvoicesPage })),
);
const StockCardsPage = lazy(() =>
  import('@/pages/StockCardsPage').then((module) => ({ default: module.StockCardsPage })),
);
const PosCashierPage = lazy(() =>
  import('@/pages/PosCashierPage').then((module) => ({ default: module.PosCashierPage })),
);
const PrescriptionsPage = lazy(() =>
  import('@/pages/PrescriptionsPage').then((module) => ({ default: module.PrescriptionsPage })),
);
const ParetoDefektaPage = lazy(() =>
  import('@/pages/ParetoDefektaPage').then((module) => ({ default: module.ParetoDefektaPage })),
);
const UsersSipaPage = lazy(() =>
  import('@/pages/UsersSipaPage').then((module) => ({ default: module.UsersSipaPage })),
);
const FinancialReportsPage = lazy(() =>
  import('@/pages/FinancialReportsPage').then((module) => ({ default: module.FinancialReportsPage })),
);
const OutletOverviewPage = lazy(() =>
  import('@/pages/OutletOverviewPage').then((module) => ({ default: module.OutletOverviewPage })),
);

const outletPickerPath = '/pilih-apotek';

class PageBoundary extends React.Component<
  { children: React.ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <section role="alert" className="mx-auto max-w-lg p-6">
        <div className="rounded-panel border border-line bg-surface p-6">
          <h1 className="text-xl font-semibold text-ink">Halaman gagal dimuat</h1>
          <p className="mt-2 text-sm text-ink-soft">
            Berkas aplikasi mungkin diperbarui atau koneksi terputus. Muat ulang halaman untuk mencoba lagi.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-4 min-h-11 rounded-control bg-action px-4 py-2 text-sm font-semibold text-nav-ink hover:bg-action-hover"
          >
            Muat ulang aplikasi
          </button>
        </div>
      </section>
    ) : (
      this.props.children
    );
  }
}

export default function App() {
  const user = useAuthStore((s) => s.user);
  const isAuthenticated = Boolean(user);
  const [pathname, setPathname] = useState(() => window.location.pathname);

  useEffect(() => {
    const handlePopState = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const route = resolveAppRoute(pathname);
  const isOutletPickerRoute = normalizePathname(pathname) === outletPickerPath;
  const defaultNav = getDefaultNavItemForRole(user?.role);

  useEffect(() => {
    if (isAuthenticated && route.kind === 'auth') {
      navigateTo(user?.role === 'OWNER' ? outletPickerPath : defaultNav.path, { replace: true });
    }
  }, [isAuthenticated, route.kind, defaultNav.path, user?.role]);

  const handleAuthSuccess = () => {
    const nextUser = useAuthStore.getState().user;
    const nextDefault = getDefaultNavItemForRole(nextUser?.role);
    const currentRoute = resolveAppRoute(window.location.pathname);
    if (currentRoute.kind === 'auth' || currentRoute.pathname === '/') {
      navigateTo(nextUser?.role === 'OWNER' ? outletPickerPath : nextDefault.path, { replace: true });
    }
  };

  const activeModule =
    route.kind === 'module'
      ? route.module
      : route.kind === 'auth' && isAuthenticated
        ? defaultNav.key
        : undefined;

  const isAllowed =
    user !== null &&
    ((route.kind === 'module' && route.item.allowedRoles.includes(user.role)) ||
      (route.kind === 'auth' && defaultNav.allowedRoles.includes(user.role)));

  const resolvedModule =
    route.kind === 'module' ? route.module : route.kind === 'auth' ? defaultNav.key : undefined;
  const resolvedInitialTab = route.kind === 'module' ? route.initialTab : undefined;

  return (
    <>
      <Toaster
        position="bottom-right"
        closeButton
        toastOptions={{
          className: '!border !border-line-input !bg-surface !text-ink',
        }}
      />

      <PageBoundary>
        <Suspense fallback={<PageLoading fullPage />}>
          {!isAuthenticated ? (
            route.kind === 'module' && route.pathname === '/' ? (
              <LandingPage />
            ) : route.kind === 'auth' && route.view === 'register' ? (
              <RegisterPage
                onNavigateToLogin={() => navigateTo('/login')}
                onRegisterSuccess={handleAuthSuccess}
              />
            ) : (
              <LoginPage
                onNavigateToRegister={() => navigateTo('/register')}
                onLoginSuccess={handleAuthSuccess}
              />
            )
          ) : (
            <OutletWorkspace
              key={user?.id}
              activeModule={activeModule}
              defaultPath={defaultNav.path}
              showOutletPicker={isOutletPickerRoute}
            >
              {route.kind === 'not-found' && !isOutletPickerRoute && (
                <section
                  role="status"
                  className="mx-auto max-w-lg rounded-panel border border-line bg-surface p-6"
                >
                  <h1 className="text-xl font-semibold text-ink">Halaman tidak ditemukan</h1>
                  <p className="mt-2 text-sm leading-relaxed text-ink-soft">
                    Alamat <span className="font-mono text-ink">{route.pathname}</span> tidak tersedia di sistem apotek. Kembali ke ruang kerja utama untuk melanjutkan.
                  </p>
                  <button
                    type="button"
                    onClick={() => navigateTo(defaultNav.path)}
                    className="mt-5 inline-flex min-h-11 items-center justify-center rounded-control bg-action px-4 py-2.5 text-sm font-semibold text-nav-ink hover:bg-action-hover"
                  >
                    Kembali ke {defaultNav.label}
                  </button>
                </section>
              )}

              {route.kind === 'module' && !isAllowed && (
                <section
                  role="alert"
                  className="mx-auto max-w-lg rounded-panel border border-line bg-surface p-6"
                >
                  <h1 className="text-xl font-semibold text-ink">Akses halaman dibatasi</h1>
                  <p className="mt-2 text-sm leading-relaxed text-ink-soft">
                    Peran akun Anda tidak memiliki izin untuk membuka modul{' '}
                    <span className="font-semibold text-ink">{route.item.label}</span>. Gunakan halaman yang sesuai dengan tugas Anda.
                  </p>
                  <button
                    type="button"
                    onClick={() => navigateTo(defaultNav.path)}
                    className="mt-5 inline-flex min-h-11 items-center justify-center rounded-control bg-action px-4 py-2.5 text-sm font-semibold text-nav-ink hover:bg-action-hover"
                  >
                    Kembali ke {defaultNav.label}
                  </button>
                </section>
              )}

              {isAllowed && resolvedModule === 'pos' && <PosCashierPage />}
              {isAllowed && resolvedModule === 'dispensing' && <PrescriptionsPage key={user?.id} />}
              {isAllowed && resolvedModule === 'medicines' && <MedicinesPage />}
              {isAllowed && resolvedModule === 'marketplace' && <MarketplaceOffersPage />}
              {isAllowed && resolvedModule === 'marketplace-imports' && <MarketplaceImportPage />}
              {isAllowed && resolvedModule === 'invoices' && <PbfInvoicesPage />}
              {isAllowed && resolvedModule === 'stock-cards' && <StockCardsPage />}
              {isAllowed && resolvedModule === 'pareto-defekta' && (
                <ParetoDefektaPage
                  key={resolvedInitialTab ?? 'pareto'}
                  initialTab={resolvedInitialTab ?? 'pareto'}
                />
              )}
              {isAllowed && resolvedModule === 'users-sipa' && <UsersSipaPage />}
              {isAllowed && resolvedModule === 'financial-report' && <FinancialReportsPage />}
              {isAllowed && resolvedModule === 'outlet-overview' && <OutletOverviewPage />}
            </OutletWorkspace>
          )}
        </Suspense>
      </PageBoundary>
    </>
  );
}
