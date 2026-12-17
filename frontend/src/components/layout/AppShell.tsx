import React, { useEffect, useState, useRef } from 'react';
import {
  BarChart3,
  ClipboardList,
  ChevronLeft,
  ChevronRight,
  FileSpreadsheet,
  WalletCards,
  Keyboard,
  LogOut,
  Menu,
  X,
  Package,
  ShoppingCart,
  Store,
  Users,
  Volume2,
  VolumeX,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import { authApi } from '@/lib/api-client';
import { useAuthStore } from '@/stores/auth.store';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { WorstCaseBanner } from '@/components/shared/WorstCaseBanner';
import { KeyboardCheatsheetModal } from '@/components/shared/KeyboardCheatsheetModal';
import { posAudio } from '@/lib/audio-feedback';
import { NotificationBell } from './NotificationBell';
import { EditBioDialog } from './EditBioDialog';
import { RaddinaMark } from '@/components/shared/RaddinaMark';

export type AppModuleKey =
  | 'pos'
  | 'medicines'
  | 'invoices'
  | 'marketplace'
  | 'marketplace-imports'
  | 'stock-cards'
  | 'pareto-defekta'
  | 'financial-report'
  | 'users-sipa';

export interface NavItemConfig {
  key: AppModuleKey;
  label: string;
  path: string;
  aliases: string[];
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  allowedRoles: Array<'OWNER' | 'PHARMACIST' | 'CASHIER'>;
}

export const APP_NAV_ITEMS: NavItemConfig[] = [
  {
    key: 'pos',
    label: 'Kasir',
    path: '/pos',
    aliases: ['/', '/pos', '/cashier', '/sales'],
    icon: ShoppingCart,
    allowedRoles: ['OWNER', 'PHARMACIST', 'CASHIER'],
  },
  {
    key: 'medicines',
    label: 'Obat',
    path: '/medicines',
    aliases: ['/medicines', '/catalog'],
    icon: Package,
    allowedRoles: ['OWNER', 'PHARMACIST', 'CASHIER'],
  },
  {
    key: 'invoices',
    label: 'Faktur masuk',
    path: '/invoices',
    aliases: ['/invoices', '/pbf-invoices'],
    icon: FileSpreadsheet,
    allowedRoles: ['OWNER', 'PHARMACIST'],
  },
  {
    key: 'marketplace',
    label: 'Marketplace PBF',
    path: '/marketplace',
    aliases: [],
    icon: Store,
    allowedRoles: ['OWNER', 'PHARMACIST'],
  },
  {
    key: 'marketplace-imports',
    label: 'Impor penawaran PBF',
    path: '/marketplace-imports',
    aliases: ['/marketplace-imports', '/pbf-offer-imports'],
    icon: Upload,
    allowedRoles: ['OWNER', 'PHARMACIST'],
  },
  {
    key: 'stock-cards',
    label: 'Kartu stok',
    path: '/stock-cards',
    aliases: ['/stock-cards', '/inventory', '/batches'],
    icon: ClipboardList,
    allowedRoles: ['OWNER', 'PHARMACIST'],
  },
  {
    key: 'pareto-defekta',
    label: 'Analitik',
    path: '/pareto-defekta',
    aliases: ['/pareto-defekta', '/pareto', '/defekta', '/procurement'],
    icon: BarChart3,
    allowedRoles: ['OWNER', 'PHARMACIST'],
  },
  {
    key: 'financial-report',
    label: 'Laporan keuangan',
    path: '/financial-reports',
    aliases: ['/financial-reports', '/reports/finance'],
    icon: WalletCards,
    allowedRoles: ['OWNER', 'PHARMACIST'],
  },
  {
    key: 'users-sipa',
    label: 'Pengguna',
    path: '/users',
    aliases: ['/users', '/users-sipa', '/sipa'],
    icon: Users,
    allowedRoles: ['OWNER'],
  },
];

export type ResolvedAppRoute =
  | { kind: 'auth'; view: 'login' | 'register'; pathname: string }
  | {
      kind: 'module';
      module: AppModuleKey;
      item: NavItemConfig;
      initialTab?: 'pareto' | 'defekta';
      pathname: string;
    }
  | { kind: 'not-found'; pathname: string };

export function normalizePathname(pathname: string): string {
  const trimmed = pathname.trim().replace(/\/+$/, '');
  return trimmed || '/';
}

export function resolveAppRoute(pathname: string): ResolvedAppRoute {
  const normalized = normalizePathname(pathname);
  if (normalized === '/login') {
    return { kind: 'auth', view: 'login', pathname: normalized };
  }
  if (normalized === '/register') {
    return { kind: 'auth', view: 'register', pathname: normalized };
  }

  const matchedItem = APP_NAV_ITEMS.find(
    (item) => item.path === normalized || item.aliases.includes(normalized),
  );
  if (matchedItem) {
    const initialTab =
      matchedItem.key === 'pareto-defekta'
        ? normalized === '/procurement' || normalized === '/defekta'
          ? 'defekta'
          : 'pareto'
        : undefined;
    return {
      kind: 'module',
      module: matchedItem.key,
      item: matchedItem,
      initialTab,
      pathname: normalized,
    };
  }

  return { kind: 'not-found', pathname: normalized };
}

export function getDefaultNavItemForRole(
  role: 'OWNER' | 'PHARMACIST' | 'CASHIER' | undefined,
): NavItemConfig {
  const resolvedRole = role ?? 'CASHIER';
  return (
    APP_NAV_ITEMS.find((item) => item.allowedRoles.includes(resolvedRole)) ?? APP_NAV_ITEMS[0]
  );
}

export function navigateTo(targetPath: string, options?: { replace?: boolean }): void {
  if (typeof window === 'undefined') {
    return;
  }
  const currentUrl = new URL(window.location.href);
  const nextUrl = new URL(targetPath, window.location.origin);

  const worstParam = currentUrl.searchParams.get('data');
  if (worstParam && !nextUrl.searchParams.has('data')) {
    nextUrl.searchParams.set('data', worstParam);
  }

  const fullDestination = `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`;
  if (`${window.location.pathname}${window.location.search}` !== fullDestination) {
    if (options?.replace) {
      window.history.replaceState({}, '', fullDestination);
    } else {
      window.history.pushState({}, '', fullDestination);
    }
    window.dispatchEvent(new PopStateEvent('popstate'));
  }
}

export interface AppShellProps {
  children?: React.ReactNode;
  activePath?: string;
  activeModule?: AppModuleKey | string;
  onNavigate?: (path: string, moduleKey: AppModuleKey) => void;
  pageTitle?: string;
  pageDescription?: string;
  headerActions?: React.ReactNode;
}

export function AppShell({
  children,
  activePath,
  activeModule,
  onNavigate,
  pageTitle,
  pageDescription,
  headerActions,
}: AppShellProps) {
  const user = useAuthStore((s) => s.user);
  const clearSession = useAuthStore((s) => s.clearSession);

  const [currentPathname, setCurrentPathname] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.pathname : '/pos',
  );
  const [isKeyboardModalOpen, setIsKeyboardModalOpen] = useState<boolean>(false);
  const navigationRef = useRef<HTMLElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.localStorage.getItem('rhs-sidebar-collapsed') === 'true';
    } catch {
      return false;
    }
  });
  const [isMuted, setIsMuted] = useState<boolean>(() => posAudio.getIsMuted());

  const toggleSidebar = () => {
    const nextCollapsed = !isSidebarCollapsed;
    setIsSidebarCollapsed(nextCollapsed);
    try {
      window.localStorage.setItem('rhs-sidebar-collapsed', String(nextCollapsed));
    } catch {
      // Simpanan browser boleh tidak tersedia; perubahan tetap berlaku untuk sesi ini.
    }
  };

  useEffect(() => {
    if (!menuOpen) return;
    const navigation = navigationRef.current;
    const previous = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const buttons = () => Array.from(navigation?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []);
    buttons()[0]?.focus();
    const handleKey = (event: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return;
      if (event.key === 'Escape') {event.preventDefault(); setMenuOpen(false);}
      if (event.key === 'Tab') {
        const controls = buttons();
        if (event.shiftKey && document.activeElement === controls[0]) {event.preventDefault(); controls.at(-1)?.focus();}
        else if (!event.shiftKey && document.activeElement === controls.at(-1)) {event.preventDefault(); controls[0]?.focus();}
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => {
      document.body.style.overflow = overflow;
      window.removeEventListener('keydown', handleKey);
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, [menuOpen]);

  useEffect(() => {
    const handleGlobalShortcuts = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        target?.isContentEditable;
      if (!isInput && !document.querySelector('dialog[open]') && e.key === '?') {
        e.preventDefault();
        setIsKeyboardModalOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleGlobalShortcuts);
    return () => window.removeEventListener('keydown', handleGlobalShortcuts);
  }, []);

  const handleToggleMute = () => {
    const muted = posAudio.toggleMute();
    setIsMuted(muted);
    toast.info(muted ? 'Suara kasir dibisukan' : 'Suara kasir diaktifkan');
  };

  useEffect(() => {
    const handlePopState = () => {
      setCurrentPathname(window.location.pathname);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const resolvedPath = activePath ?? currentPathname;

  const userInitials = user?.fullName
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toLocaleUpperCase('id-ID');

  const isNavItemActive = (item: NavItemConfig): boolean => {
    if (activeModule) {
      return activeModule === item.key || item.aliases.includes(String(activeModule));
    }
    return item.aliases.some(
      (alias) =>
        resolvedPath === alias || (alias !== '/' && resolvedPath.startsWith(`${alias}/`)),
    );
  };

  const handleSelectNav = (item: NavItemConfig) => {
    if (onNavigate) {
      onNavigate(item.path, item.key);
    }
    navigateTo(item.path);
    setCurrentPathname(item.path);
    setMenuOpen(false);
  };

  const handleLogout = async () => {
    try {
      await authApi.logout();
    } catch {
      // Tetap bersihkan sesi lokal
    } finally {
      clearSession();
      toast.success('Sesi kerja selesai');
      navigateTo('/login');
    }
  };

  const userRole = user?.role ?? 'CASHIER';
  const visibleNavItems = APP_NAV_ITEMS.filter((item) => item.allowedRoles.includes(userRole));

  const isPosPage =
    activeModule === 'pos' ||
    resolvedPath === '/' ||
    resolvedPath === '/pos' ||
    resolvedPath.startsWith('/pos/');

  return (
    <div className="rhs-workspace min-h-screen bg-canvas text-ink">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[100] focus:rounded-control focus:bg-surface focus:px-4 focus:py-3 focus:text-sm focus:font-semibold focus:text-ink"
      >
        Langsung ke konten
      </a>

      <header className="fixed inset-x-0 top-0 z-30 flex h-[60px] items-center justify-between border-b border-white/15 bg-nav px-4 text-nav-ink md:hidden">
        <span className="flex items-center gap-2.5 text-sm font-semibold tracking-tight text-nav-ink">
          <span className="flex h-8 w-8 items-center justify-center rounded-control bg-nav-active text-nav-active-ink">
            <RaddinaMark className="h-5 w-5" />
          </span>
          <span>Raddina Health</span>
        </span>
        <div className="flex items-center gap-1">
          {user && <NotificationBell onNavigate={navigateTo} />}
          <button
            type="button"
            aria-label={menuOpen ? 'Tutup navigasi' : 'Buka navigasi'}
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen(!menuOpen)}
            className="pos-instant flex h-11 w-11 items-center justify-center rounded-control text-nav-ink hover:bg-white/10 focus-visible:outline-nav-ink"
          >
            {menuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </header>

      {menuOpen && (
        <button
          type="button"
          aria-label="Tutup navigasi"
          onClick={() => setMenuOpen(false)}
          className="fixed inset-0 top-[60px] z-30 bg-ink/45 md:hidden"
        />
      )}

      <aside
        ref={navigationRef}
        role={menuOpen ? 'dialog' : undefined}
        aria-modal={menuOpen || undefined}
        aria-label="Navigasi apotek"
        style={
          {
            '--rhs-sidebar-width-md': isSidebarCollapsed ? '72px' : '200px',
            '--rhs-sidebar-width-lg': isSidebarCollapsed ? '72px' : '248px',
          } as React.CSSProperties
        }
        className={`${menuOpen ? 'flex' : 'hidden'} fixed bottom-0 left-0 top-[60px] z-40 w-[248px] flex-col justify-between overflow-y-auto border-r border-white/15 bg-nav text-nav-ink md:top-0 md:flex md:w-[var(--rhs-sidebar-width-md)] lg:w-[var(--rhs-sidebar-width-lg)] transition-[width] duration-200 ease-out`}
      >
        <div className={isSidebarCollapsed ? 'p-4 md:px-3' : 'p-4'}>
          <div
            className={`hidden items-center border-b border-white/15 pb-5 md:flex ${
              isSidebarCollapsed ? 'flex-col justify-center gap-3' : 'justify-between gap-2'
            }`}
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-control bg-nav-active text-nav-active-ink">
              <RaddinaMark className="h-5 w-5" />
            </span>
            {!isSidebarCollapsed && (
              <div className="hidden min-w-0 flex-1 lg:block">
                <div className="truncate text-sm font-semibold text-nav-ink">Raddina Health</div>
                <div className="mt-0.5 text-xs text-nav-ink/75">Operasional apotek</div>
              </div>
            )}
            <button
              type="button"
              onClick={toggleSidebar}
              aria-label={isSidebarCollapsed ? 'Perluas sidebar' : 'Ciutkan sidebar'}
              aria-controls="rhs-primary-navigation"
              aria-expanded={!isSidebarCollapsed}
              title={isSidebarCollapsed ? 'Perluas sidebar' : 'Ciutkan sidebar'}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-control text-nav-ink/90 hover:bg-white/10 hover:text-nav-ink focus-visible:outline-nav-ink"
            >
              {isSidebarCollapsed ? (
                <ChevronRight className="h-4 w-4" strokeWidth={2} />
              ) : (
                <ChevronLeft className="h-4 w-4" strokeWidth={2} />
              )}
            </button>
          </div>

          <nav
            id="rhs-primary-navigation"
            className={`mt-3 space-y-1.5 ${isSidebarCollapsed ? 'md:mt-4' : ''}`}
            aria-label="Menu utama"
          >
            {visibleNavItems.map((item) => {
              const Icon = item.icon;
              const active = isNavItemActive(item);
              return (
                <button
                  key={item.key}
                  type="button"
                  aria-label={item.label}
                  aria-current={active ? 'page' : undefined}
                  title={isSidebarCollapsed ? item.label : undefined}
                  onClick={() => handleSelectNav(item)}
                  className={`pos-instant flex min-h-11 w-full items-center gap-3 rounded-control px-3 text-left text-sm font-semibold focus-visible:outline-nav-ink ${
                    isSidebarCollapsed ? 'md:justify-center md:px-0' : ''
                  } ${
                    active
                      ? 'bg-nav-active text-nav-active-ink'
                      : 'text-nav-ink/90 hover:bg-white/10 hover:text-nav-ink'
                  }`}
                >
                  <Icon className="h-5 w-5 shrink-0" strokeWidth={1.75} />
                  <span className={isSidebarCollapsed ? 'md:hidden' : ''}>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div
          className={`space-y-4 border-t border-white/15 p-4 ${
            isSidebarCollapsed ? 'md:space-y-3 md:p-2' : ''
          }`}
        >
          {user && (
            <div className={`flex min-w-0 items-start gap-3 ${isSidebarCollapsed ? 'md:justify-center' : ''}`}>
              <span
                aria-hidden={!isSidebarCollapsed}
                role={isSidebarCollapsed ? 'img' : undefined}
                aria-label={isSidebarCollapsed ? `${user.fullName}, ${user.role}` : undefined}
                title={isSidebarCollapsed ? user.fullName : undefined}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-nav-active text-xs font-bold tracking-wide text-nav-active-ink"
              >
                {userInitials}
              </span>
              <div className={`min-w-0 ${isSidebarCollapsed ? 'md:hidden' : ''}`}>
                <div className="mb-2 truncate text-sm font-semibold text-nav-ink" title={user.fullName}>
                  {user.fullName}
                </div>
                {user.bio && <p className="mb-2 line-clamp-2 text-xs leading-5 text-nav-ink/80">{user.bio}</p>}
                <div className="flex flex-wrap items-center gap-1.5">
                  <StatusBadge
                    kind="role"
                    role={user.role}
                    compact
                    className={
                      user.role === 'OWNER'
                        ? '!border-nav-active !bg-nav-active !text-nav-active-ink'
                        : '!border-transparent'
                    }
                  />
                  {user.role === 'PHARMACIST' && (
                    <StatusBadge
                      kind="sipa"
                      isSipaActive={user.isSipaActive}
                      sipaExpiryDate={user.sipaExpiryDate}
                      role={user.role}
                      compact
                      className="!border-transparent"
                    />
                  )}
                </div>
                <EditBioDialog />
              </div>
            </div>
          )}

          <div className={`flex items-center justify-between gap-1 ${isSidebarCollapsed ? 'md:flex-col md:gap-2' : ''}`}>
            <div className={`flex gap-1 ${isSidebarCollapsed ? 'md:flex-col' : ''}`}>
              <button
                type="button"
                onClick={handleToggleMute}
                aria-label={isMuted ? 'Aktifkan suara' : 'Bisukan suara'}
                title={isSidebarCollapsed ? (isMuted ? 'Aktifkan suara' : 'Bisukan suara') : undefined}
                className="flex h-11 w-11 items-center justify-center rounded-control text-nav-ink/90 hover:bg-white/10 hover:text-nav-ink focus-visible:outline-nav-ink"
              >
                {isMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={() => setIsKeyboardModalOpen(true)}
                aria-label="Panduan pintasan"
                title={isSidebarCollapsed ? 'Panduan pintasan' : undefined}
                className="flex h-11 w-11 items-center justify-center rounded-control text-nav-ink/90 hover:bg-white/10 hover:text-nav-ink focus-visible:outline-nav-ink"
              >
                <Keyboard className="h-4 w-4" />
              </button>
            </div>

            <button
              type="button"
              onClick={handleLogout}
              aria-label="Keluar"
              title={isSidebarCollapsed ? 'Keluar' : undefined}
              className={`flex min-h-11 items-center gap-1.5 rounded-control border border-white/25 px-3 text-xs font-semibold text-nav-ink hover:bg-white/10 focus-visible:outline-nav-ink ${
                isSidebarCollapsed ? 'md:w-11 md:justify-center md:px-0' : ''
              }`}
            >
              <LogOut className="h-4 w-4" />
              <span className={isSidebarCollapsed ? 'md:hidden' : ''}>Keluar</span>
            </button>
          </div>
        </div>
      </aside>

      <div
        inert={menuOpen}
        className={`min-w-0 transition-[margin] duration-200 ease-out ${
          isSidebarCollapsed ? 'md:ml-[72px]' : 'md:ml-[200px] lg:ml-[248px]'
        }`}
      >
        <div className="hidden justify-end px-4 pt-3 sm:px-6 md:flex lg:px-8">
          {user && <NotificationBell onNavigate={navigateTo} />}
        </div>
        <div className="px-4 pt-3 empty:hidden sm:px-6">
          <WorstCaseBanner />
        </div>
        <main
          id="main-content"
          tabIndex={-1}
          className={`min-w-0 p-4 sm:p-6 lg:p-8 ${isPosPage ? 'w-full' : 'mx-auto max-w-[1680px]'}`}
        >
          {(pageTitle || headerActions) && (
            <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0">
                {pageTitle && <h1 className="text-2xl font-semibold tracking-tight">{pageTitle}</h1>}
                {pageDescription && (
                  <p className="mt-1 max-w-[72ch] text-sm text-ink-soft">{pageDescription}</p>
                )}
              </div>
              {headerActions}
            </div>
          )}
          {children}
        </main>
      </div>
      <KeyboardCheatsheetModal
        isOpen={isKeyboardModalOpen}
        onClose={() => setIsKeyboardModalOpen(false)}
      />
    </div>
  );
}

export default AppShell;
