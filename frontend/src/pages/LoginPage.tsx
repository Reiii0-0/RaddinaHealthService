import React, { useEffect, useState } from 'react';
import { AlertCircle, Eye, EyeOff } from 'lucide-react';
import { RaddinaMark } from '@/components/shared/RaddinaMark';
import { toast } from 'sonner';
import type { AuthConfigDto } from '@shared/api-contracts';
import { ApiError, authApi } from '@/lib/api-client';
import { useAuthStore } from '@/stores/auth.store';

interface LoginPageProps {
  onNavigateToRegister?: () => void;
  onLoginSuccess?: () => void;
}

const DEMO_ACCOUNTS = [
  {
    role: 'Pemilik apotek',
    email: 'owner@raddina.id',
    pass: 'RaddinaOwner123!',
    desc: 'Akses penuh seluruh modul, omzet, dan hak akses',
  },
  {
    role: 'Apoteker (SIPA aktif)',
    email: 'apt.rina@raddina.id',
    pass: 'RaddinaApt123!',
    desc: 'Verifikasi faktur PBF dan penerbitan SP-el sah',
  },
  {
    role: 'Apoteker (SIPA kedaluwarsa)',
    email: 'apt.expired@raddina.id',
    pass: 'RaddinaExp123!',
    desc: 'Uji penolakan SP-el oleh pemeriksa SIPA',
  },
  {
    role: 'Kasir operasional',
    email: 'kasir.budi@raddina.id',
    pass: 'RaddinaKasir123!',
    desc: 'Kasir POS FEFO dengan pintasan papan ketik',
  },
];

const CLINICAL_HIGHLIGHTS = [
  {
    title: 'Alokasi batch FEFO otomatis',
    detail: 'Stok dengan tanggal kedaluwarsa terdekat diprioritaskan pada setiap transaksi kasir.',
  },
  {
    title: 'Pemeriksaan izin SIPA aktif',
    detail: 'Penerbitan surat pesanan elektronik memeriksa masa berlaku SIPA berdasarkan hari bisnis Jakarta.',
  },
  {
    title: 'Jejak faktur PBF dan kartu stok',
    detail: 'Setiap penerimaan faktur dan penjualan tercatat berurutan untuk penelusuran saldo per lot.',
  },
];

export const LoginPage: React.FC<LoginPageProps> = ({
  onNavigateToRegister,
  onLoginSuccess,
}) => {
  const [authConfig, setAuthConfig] = useState<AuthConfigDto | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const { setSession } = useAuthStore();

  useEffect(() => {
    let cancelled = false;
    authApi
      .getConfig()
      .then((cfg) => {
        if (!cancelled) {
          setAuthConfig(cfg);
        }
      })
      .catch(() => {
        // Konfigurasi opsional saat server belum merespons; formulir masuk tetap tersedia
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleLogin = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setErrorMessage('');

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setErrorMessage(
        'Email dan kata sandi wajib diisi. Lengkapi kedua kolom di bawah lalu tekan Masuk.',
      );
      return;
    }

    setIsLoading(true);
    try {
      const response = await authApi.login({ email: trimmedEmail, password });
      setSession(response);
      toast.success(`Selamat datang, ${response.user.fullName}`);
      if (onLoginSuccess) {
        onLoginSuccess();
      }
    } catch (error: unknown) {
      const message =
        error instanceof ApiError && error.statusCode === 401
          ? 'Email atau kata sandi belum cocok. Periksa kembali penulisan akun Anda, atau hubungi Pemilik Apotek jika kata sandi perlu diatur ulang.'
          : error instanceof ApiError && error.statusCode === 0
            ? 'Server tidak dapat dihubungi. Periksa koneksi jaringan Anda lalu coba masuk kembali.'
            : error instanceof Error
              ? error.message
              : 'Proses masuk gagal. Periksa koneksi lalu coba lagi.';
      setErrorMessage(message);
      toast.error(message);
    } finally {
      setIsLoading(false);
    }
  };

  const fillCredentials = (demoEmail: string, demoPass: string) => {
    setEmail(demoEmail);
    setPassword(demoPass);
    setErrorMessage('');
  };

  const showDemoHelpers = import.meta.env.DEV || Boolean(authConfig?.isDemoMode);
  const publicRegistrationEnabled = authConfig ? authConfig.publicRegistrationEnabled : true;

  return (
    <div className="flex min-h-screen bg-canvas text-ink">
      <div className="flex flex-1 flex-col justify-between p-6 sm:p-12 lg:p-16">
        <div className="mx-auto w-full max-w-[400px]">
          <div className="mb-10 flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-control bg-nav text-nav-ink">
              <RaddinaMark className="h-5 w-5" />
            </div>
            <div>
              <div className="text-base font-bold text-ink">Raddina Health Service</div>
              <div className="text-xs text-ink-soft">Sistem informasi dan kasir apotek</div>
            </div>
          </div>

          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-ink">Masuk</h1>
            <p className="mt-1 text-sm text-ink-soft">
              {authConfig?.isDemoMode
                ? 'Masuk dengan akun staf contoh untuk mencoba alur kerja apotek.'
                : 'Masukkan kredensial akun staf untuk mengakses ruang kerja apotek.'}
            </p>
          </div>

          {errorMessage && (
            <div
              role="alert"
              aria-live="assertive"
              className="mt-6 flex items-start gap-2.5 rounded-control border border-danger bg-danger-soft p-3.5 text-sm leading-relaxed text-danger-ink"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} />
              <p>{errorMessage}</p>
            </div>
          )}

          <form onSubmit={handleLogin} noValidate className="mt-6 space-y-4">
            <div>
              <label htmlFor="login-email" className="block text-xs font-semibold text-ink">
                Email
              </label>
              <input
                id="login-email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="nama@raddina.id"
                className="mt-1.5 h-12 w-full rounded-control border border-line-input bg-surface px-3.5 text-sm text-ink placeholder:text-ink-muted focus:border-action focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="login-password" className="block text-xs font-semibold text-ink">
                Kata sandi
              </label>
              <div className="relative mt-1.5">
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimal 8 karakter"
                  className="h-12 w-full rounded-control border border-line-input bg-surface pr-12 pl-3.5 text-sm text-ink placeholder:text-ink-muted focus:border-action focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute right-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-control text-ink-soft hover:bg-hover hover:text-ink"
                  aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={isLoading}
              className="mt-2 flex h-12 w-full items-center justify-center rounded-control bg-action text-sm font-semibold text-nav-ink hover:bg-action-hover active:bg-action-press disabled:opacity-50"
            >
              {isLoading ? 'Memeriksa kredensial...' : 'Masuk'}
            </button>
          </form>

          <div className="mt-6 text-center text-xs text-ink-soft">
            {publicRegistrationEnabled ? (
              <>
                Belum punya akun?{' '}
                <button
                  type="button"
                  onClick={onNavigateToRegister}
                  className="font-semibold text-action underline underline-offset-4 hover:text-action-hover"
                >
                  Daftar
                </button>
              </>
            ) : (
              <p>
                Pembuatan akun staf baru dikelola oleh Pemilik Apotek. Hubungi pemilik bila Anda membutuhkan akses baru.
              </p>
            )}
          </div>

          {showDemoHelpers && (
            <div className="mt-8 rounded-panel border border-line bg-sunken p-4 text-xs">
              <div className="font-semibold text-ink">Akun contoh untuk pengujian</div>
              <p className="mt-0.5 text-xs text-ink-soft">
                Pilih satu peran untuk mengisi kolom email dan kata sandi secara otomatis:
              </p>

              <div className="mt-3 divide-y divide-line rounded-control border border-line bg-surface">
                {DEMO_ACCOUNTS.map((acc) => (
                  <button
                    key={acc.email}
                    type="button"
                    onClick={() => fillCredentials(acc.email, acc.pass)}
                    className="flex min-h-11 w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-hover active:bg-selected"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-ink">{acc.role}</div>
                      <div className="truncate font-mono text-[11px] text-ink-soft">
                        {acc.email}
                      </div>
                    </div>
                    <span className="shrink-0 text-xs font-semibold text-action">Pilih</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="mx-auto mt-8 w-full max-w-[400px] text-center font-mono text-[11px] text-ink-soft">
          Raddina Health Service v2.0
        </div>
      </div>

      <aside
        aria-label="Identitas klinis Raddina Health Service"
        className="relative isolate hidden flex-1 flex-col justify-between overflow-hidden border-l border-white/15 bg-nav p-12 text-nav-ink lg:flex xl:p-16"
      >
        <img
          src="/images/pharmacy-workbench.webp"
          alt=""
          aria-hidden="true"
          loading="lazy"
          decoding="async"
          className="absolute inset-0 h-full w-full object-cover brightness-[0.55] saturate-[0.75]"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-b from-[#234436]/40 via-[#234436]/65 to-[#234436]/75"
        />
        <div className="relative z-10 flex items-center gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-control bg-[#EFE3D0] text-[#234436]">
            <RaddinaMark className="h-7 w-7" />
          </span>
          <div>
            <div className="text-sm font-semibold text-nav-ink">Raddina Health Service</div>
            <div className="text-xs text-nav-ink/75">Ruang kerja operasional apotek</div>
          </div>
        </div>

        <div className="relative z-10 my-auto max-w-md space-y-8 py-12">
          <div>
            <h2 className="text-3xl font-semibold leading-tight tracking-tight text-nav-ink">
              Kasir, stok lot, dan pengadaan dalam satu ruang kerja
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-nav-ink/80">
              Dirancang untuk kasir, apoteker penanggung jawab, dan pemilik apotek agar setiap pengeluaran obat dan pesanan PBF dapat ditelusuri.
            </p>
          </div>

          <ul className="divide-y divide-white/15 border-y border-white/15">
            {CLINICAL_HIGHLIGHTS.map((item) => (
              <li key={item.title} className="py-4">
                <div className="text-sm font-semibold text-[#EFE3D0]">{item.title}</div>
                <p className="mt-1 text-xs leading-relaxed text-nav-ink/80">{item.detail}</p>
              </li>
            ))}
          </ul>
        </div>

        <div className="relative z-10 border-t border-white/15 pt-5">
          <div className="font-serif text-base italic tracking-wide text-[#EFE3D0]">
            Salus Aegroti Suprema Lex
          </div>
          <div className="mt-1 text-xs text-nav-ink/75">
            Kesehatan dan keselamatan pasien adalah hukum tertinggi
          </div>
        </div>
      </aside>
    </div>
  );
};

export default LoginPage;
