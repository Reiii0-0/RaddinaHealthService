import React, { useEffect, useState } from 'react';
import { AlertCircle, Eye, EyeOff } from 'lucide-react';
import { RaddinaMark } from '@/components/shared/RaddinaMark';
import { toast } from 'sonner';
import type { AuthConfigDto } from '@shared/api-contracts';
import { ApiError, authApi } from '@/lib/api-client';
import { useAuthStore } from '@/stores/auth.store';

interface RegisterPageProps {
  onNavigateToLogin: () => void;
  onRegisterSuccess?: () => void;
}

const ENROLLMENT_NOTES = [
  {
    title: 'Hak akses mengikuti peran apotek',
    detail: 'Pendaftaran demo membuat akun Kasir. Pemilik Apotek menetapkan peran Apoteker beserta nomor SIPA.',
  },
  {
    title: 'Pemisahan data operasional dan demo',
    detail: 'Pada mode operasional, hanya Pemilik Apotek yang berwenang membuka akses staf baru.',
  },
  {
    title: 'Jejak aktivitas per akun staf',
    detail: 'Setiap struk penjualan, faktur PBF, dan kartu stok tercatat atas nama akun yang bertugas.',
  },
];

export const RegisterPage: React.FC<RegisterPageProps> = ({
  onNavigateToLogin,
  onRegisterSuccess,
}) => {
  const [authConfig, setAuthConfig] = useState<AuthConfigDto | null>(null);
  const [isConfigLoading, setIsConfigLoading] = useState(true);
  const [fullName, setFullName] = useState('');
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
        // Jika konfigurasi gagal dimuat, biarkan formulir menampilkan galat dari API saat dikirim
      })
      .finally(() => {
        if (!cancelled) {
          setIsConfigLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage('');

    const trimmedName = fullName.trim();
    const trimmedEmail = email.trim();

    if (!trimmedName || !trimmedEmail || !password) {
      setErrorMessage(
        'Nama lengkap, email, dan kata sandi wajib diisi. Lengkapi semua kolom sebelum mendaftar.',
      );
      return;
    }

    if (!trimmedEmail.includes('@')) {
      setErrorMessage('Format email belum benar. Sertakan tanda @ pada alamat email Anda.');
      return;
    }

    if (password.length < 8) {
      setErrorMessage('Kata sandi minimal 8 karakter. Tambahkan karakter agar akun lebih aman.');
      return;
    }

    setIsLoading(true);
    try {
      const response = await authApi.register({
        fullName: trimmedName,
        email: trimmedEmail,
        password,
      });

      if ('accessToken' in response && response.accessToken) {
        setSession(response);
      }
      toast.success('Pendaftaran akun berhasil. Selamat datang di Raddina Health Service.');

      if (onRegisterSuccess) {
        onRegisterSuccess();
      }
    } catch (err: unknown) {
      const message =
        err instanceof ApiError && err.statusCode === 403
          ? 'Pendaftaran mandiri sedang ditutup. Hubungi Pemilik Apotek untuk membuatkan akun staf Anda.'
          : err instanceof ApiError && err.statusCode === 409
            ? 'Email ini sudah terdaftar. Masuk dengan akun tersebut atau gunakan alamat email lain.'
            : err instanceof Error
              ? err.message
              : 'Pendaftaran akun gagal. Periksa koneksi jaringan lalu coba lagi.';
      setErrorMessage(message);
      toast.error(message);
    } finally {
      setIsLoading(false);
    }
  };

  const isOwnerManaged = authConfig !== null && !authConfig.publicRegistrationEnabled;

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

          {isConfigLoading ? (
            <div role="status" className="rounded-panel border border-line bg-surface p-5 text-sm text-ink-soft">
              Memeriksa kebijakan pendaftaran akun...
            </div>
          ) : isOwnerManaged ? (
            <section
              aria-label="Kebijakan pendaftaran staf"
              className="rounded-panel border border-line bg-surface p-6"
            >
              <h1 className="text-xl font-semibold tracking-tight text-ink">
                Pendaftaran mandiri tidak aktif
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-ink-soft">
                Apotek ini memakai mode pengelolaan akun oleh Pemilik Apotek. Staf baru tidak mendaftar sendiri agar peran Kasir, Apoteker, dan masa berlaku SIPA terverifikasi sebelum akses dibuka.
              </p>
              <div className="mt-4 rounded-control bg-sunken p-3.5 text-xs leading-relaxed text-ink">
                Langkah berikutnya: minta Pemilik Apotek menyiapkan akun dan peran Anda melalui menu Pengguna, lalu masuk memakai email yang terdaftar.
              </div>
              <button
                type="button"
                onClick={onNavigateToLogin}
                className="mt-5 flex h-12 w-full items-center justify-center rounded-control bg-action text-sm font-semibold text-nav-ink hover:bg-action-hover active:bg-action-press"
              >
                Kembali ke halaman masuk
              </button>
            </section>
          ) : (
            <>
              <div>
                <h1 className="text-2xl font-semibold tracking-tight text-ink">Daftar akun</h1>
                <p className="mt-1 text-sm text-ink-soft">
                  {authConfig?.isDemoMode
                    ? 'Mode demo aktif. Akun baru berperan sebagai Kasir dengan data contoh.'
                    : 'Akun baru berperan sebagai Kasir. Pemilik Apotek dapat mengubah peran bila diperlukan.'}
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

              <form onSubmit={handleRegister} noValidate className="mt-6 space-y-4">
                <div>
                  <label htmlFor="reg-name" className="block text-xs font-semibold text-ink">
                    Nama lengkap
                  </label>
                  <input
                    id="reg-name"
                    type="text"
                    autoComplete="name"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Nama staf apotek"
                    className="mt-1.5 h-12 w-full rounded-control border border-line-input bg-surface px-3.5 text-sm text-ink placeholder:text-ink-muted focus:border-action focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="reg-email" className="block text-xs font-semibold text-ink">
                    Email
                  </label>
                  <input
                    id="reg-email"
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
                  <label htmlFor="reg-password" className="block text-xs font-semibold text-ink">
                    Kata sandi
                  </label>
                  <div className="relative mt-1.5">
                    <input
                      id="reg-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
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
                  {isLoading ? 'Mendaftarkan akun...' : 'Daftar sekarang'}
                </button>
              </form>

              <div className="mt-6 text-center text-xs text-ink-soft">
                Sudah memiliki akun?{' '}
                <button
                  type="button"
                  onClick={onNavigateToLogin}
                  className="font-semibold text-action underline underline-offset-4 hover:text-action-hover"
                >
                  Masuk
                </button>
              </div>
            </>
          )}
        </div>

        <div className="mx-auto mt-8 w-full max-w-[400px] text-center font-mono text-[11px] text-ink-soft">
          Raddina Health Service v2.0
        </div>
      </div>

      <aside
        aria-label="Informasi pengelolaan akun Raddina Health Service"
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
            <div className="text-xs text-nav-ink/75">Pengelolaan akses staf apotek</div>
          </div>
        </div>

        <div className="relative z-10 my-auto max-w-md space-y-8 py-12">
          <div>
            <h2 className="text-3xl font-semibold leading-tight tracking-tight text-nav-ink">
              Akses terpisah sesuai tanggung jawab klinis
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-nav-ink/80">
              Setiap peran melihat menu yang dibutuhkan pekerjaannya, dari kasir hingga pengesahan faktur dan pengadaan PBF.
            </p>
          </div>

          <ul className="divide-y divide-white/15 border-y border-white/15">
            {ENROLLMENT_NOTES.map((item) => (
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

export default RegisterPage;
