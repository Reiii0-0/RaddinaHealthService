import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ChevronDown, CornerDownLeft } from 'lucide-react';
import { toast } from 'sonner';
import type { AuthConfigDto } from '@shared/api-contracts';
import { ApiError, authApi } from '@/lib/api-client';
import { useAuthStore } from '@/stores/auth.store';
import { AuthError, AuthPageLayout, AuthPasswordField } from './AuthPageLayout';

interface LoginPageProps {
  onNavigateToRegister?: () => void;
  onLoginSuccess?: () => void;
}

const DEMO_ACCOUNTS = [
  { role: 'Pemilik apotek', detail: 'Mengelola ruang kerja dan staf apotek.', email: 'owner@raddina.id', password: 'RaddinaOwner123!' },
  { role: 'Apoteker (SIPA aktif)', detail: 'Meninjau kebutuhan dan menerbitkan SP sesuai kewenangan.', email: 'apt.rina@raddina.id', password: 'RaddinaApt123!' },
  { role: 'Apoteker (SIPA kedaluwarsa)', detail: 'Dapat meninjau data, tetapi penerbitan SP dibatasi.', email: 'apt.expired@raddina.id', password: 'RaddinaExp123!' },
  { role: 'Kasir', detail: 'Melayani penjualan tanpa akses katalog pengadaan.', email: 'kasir.budi@raddina.id', password: 'RaddinaKasir123!' },
];

const CLINICAL_HIGHLIGHTS = [
  {
    title: 'Prioritas batch FEFO',
    detail: 'Kasir mengambil stok dari batch yang paling dekat dengan tanggal kedaluwarsa.',
  },
  {
    title: 'Pemeriksaan masa berlaku SIPA',
    detail: 'Raddina memeriksa masa berlaku SIPA sebelum apoteker menerbitkan surat pesanan elektronik.',
  },
  {
    title: 'Faktur PBF dan kartu stok',
    detail: 'Telusuri saldo per lot dari penerimaan faktur hingga penjualan.',
  },
];

type LoginIssue = { field?: 'email' | 'password'; message: string };

export function LoginPage({ onNavigateToRegister, onLoginSuccess }: LoginPageProps) {
  const [authConfig, setAuthConfig] = useState<AuthConfigDto | null>(null);
  const [isConfigLoading, setIsConfigLoading] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [issue, setIssue] = useState<LoginIssue | null>(null);
  const submitRef = useRef<HTMLButtonElement>(null);
  const setSession = useAuthStore((store) => store.setSession);

  useEffect(() => {
    let cancelled = false;
    authApi
      .getConfig()
      .then((config) => {
        if (!cancelled) setAuthConfig(config);
      })
      .catch(() => {
        // Formulir masuk tetap tersedia saat konfigurasi gagal dimuat.
      })
      .finally(() => {
        if (!cancelled) setIsConfigLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleLogin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isLoading) return;

    const trimmedEmail = email.trim();
    if (!trimmedEmail.includes('@')) {
      setIssue({
        field: 'email',
        message: 'Isi email akun staf dengan format seperti nama@raddina.id.',
      });
      event.currentTarget.querySelector<HTMLInputElement>('input[name="email"]')?.focus();
      return;
    }
    if (!password) {
      setIssue({ field: 'password', message: 'Isi kata sandi akun staf untuk masuk.' });
      event.currentTarget.querySelector<HTMLInputElement>('input[name="password"]')?.focus();
      return;
    }

    setIssue(null);
    setIsLoading(true);
    try {
      const response = await authApi.login({ email: trimmedEmail, password });
      setSession(response);
      toast.success(`Selamat datang, ${response.user.fullName}`);
      onLoginSuccess?.();
    } catch (error: unknown) {
      const message =
        error instanceof ApiError && error.statusCode === 401
          ? 'Email atau kata sandi keliru. Periksa isian Anda atau minta pemilik apotek mengatur ulang kata sandi.'
          : error instanceof ApiError && error.statusCode === 0
            ? 'Server tidak dapat dihubungi. Periksa koneksi jaringan, lalu coba masuk kembali.'
            : error instanceof Error
              ? error.message
              : 'Proses masuk gagal. Periksa koneksi, lalu coba lagi.';
      setIssue({ message });
    } finally {
      setIsLoading(false);
    }
  };

  const fillCredentials = (account: (typeof DEMO_ACCOUNTS)[number]) => {
    setEmail(account.email);
    setPassword(account.password);
    setIssue(null);
    submitRef.current?.focus();
  };

  const localAccounts = import.meta.env.DEV ? [
    [import.meta.env.VITE_APOTEK_TES_DEMO_OWNER_EMAIL, import.meta.env.VITE_APOTEK_TES_DEMO_OWNER_PASSWORD],
    [import.meta.env.VITE_APOTEK_TES_DEMO_PHARMACIST_ACTIVE_EMAIL, import.meta.env.VITE_APOTEK_TES_DEMO_PASSWORD],
    [import.meta.env.VITE_APOTEK_TES_DEMO_PHARMACIST_EXPIRED_EMAIL, import.meta.env.VITE_APOTEK_TES_DEMO_PASSWORD],
    [import.meta.env.VITE_APOTEK_TES_DEMO_CASHIER_EMAIL, import.meta.env.VITE_APOTEK_TES_DEMO_PASSWORD],
  ] : [];
  const useLocalAccounts = authConfig?.registrationMode !== 'demo_open'
    && localAccounts.length === DEMO_ACCOUNTS.length
    && localAccounts.every(([localEmail, localPassword]) => localEmail && localPassword);
  const demoAccounts = useLocalAccounts ? DEMO_ACCOUNTS.map((account, index) => ({
    ...account, email: localAccounts[index][0]!, password: localAccounts[index][1]!,
  })) : DEMO_ACCOUNTS;
  const canAutofillDemoAccounts = useLocalAccounts || authConfig?.isDemoMode === true;
  const showDemoDescriptions = canAutofillDemoAccounts;
  const publicRegistrationEnabled = authConfig?.publicRegistrationEnabled ?? true;

  return (
    <AuthPageLayout
      panelTitle="Kasir, stok, dan pengadaan"
      panelAccent="dalam satu ruang kerja."
      notes={CLINICAL_HIGHLIGHTS}
    >
      <h1 id="auth-title">Masuk</h1>
      <p className="rhs-auth__intro">
        {canAutofillDemoAccounts
          ? 'Gunakan akun contoh untuk mencoba alur kerja apotek.'
          : 'Gunakan akun staf untuk membuka ruang kerja apotek.'}
      </p>

      {issue && <AuthError message={issue.message} />}

      <form className="rhs-auth__form" onSubmit={handleLogin} noValidate aria-busy={isLoading}>
        <div className="rhs-auth__field">
          <label htmlFor="login-email">Email</label>
          <input
            id="login-email"
            name="email"
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(event) => {
              setEmail(event.target.value);
              if (issue?.field === 'email') setIssue(null);
            }}
            placeholder="nama@raddina.id"
            aria-invalid={issue?.field === 'email' || undefined}
            aria-describedby={issue?.field === 'email' ? 'auth-error' : undefined}
          />
        </div>

        <AuthPasswordField
          id="login-password"
          autoComplete="current-password"
          value={password}
          onChange={(value) => {
            setPassword(value);
            if (issue?.field === 'password') setIssue(null);
          }}
          invalid={issue?.field === 'password'}
        />

        <button className="rhs-auth__submit" type="submit" disabled={isLoading} ref={submitRef}>
          {isLoading ? 'Memeriksa akun…' : 'Masuk'}
        </button>
      </form>

      {!isConfigLoading && (
        <div className="rhs-auth__alternate">
          {publicRegistrationEnabled ? (
            <>
              Belum punya akun?{' '}
              <button type="button" onClick={onNavigateToRegister}>Daftar</button>
            </>
          ) : (
            <p>Hubungi pemilik apotek jika Anda memerlukan akun staf baru.</p>
          )}
        </div>
      )}

      {showDemoDescriptions && (
        <details className="rhs-auth__demo">
          <summary>
            Akun demo
            <ChevronDown aria-hidden="true" size={18} />
          </summary>
          <p className="rhs-auth__hint">Pilih peran untuk mengisi email dan kata sandi akun contoh.</p>
          <ul>
            {demoAccounts.map((account) => (
              <li key={account.email}>
                {canAutofillDemoAccounts ? <button type="button" onClick={() => fillCredentials(account)}>
                  <span className="rhs-auth__demo-copy"><strong>{account.role}</strong><span>{account.detail}</span></span>
                  <CornerDownLeft aria-hidden="true" size={16} />
                </button> : <div className="rhs-auth__demo-role">
                  <strong>{account.role}</strong>
                  <p>{account.detail}</p>
                </div>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </AuthPageLayout>
  );
}

export default LoginPage;
