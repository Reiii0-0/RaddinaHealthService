import { useEffect, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import type { AuthConfigDto, StaffInvitationDetailsDto, UserRole } from '@shared/api-contracts';
import { ApiError, authApi } from '@/lib/api-client';
import { useAuthStore } from '@/stores/auth.store';
import { AuthError, AuthPageLayout, AuthPasswordField } from './AuthPageLayout';

interface RegisterPageProps {
  onNavigateToLogin: () => void;
  onRegisterSuccess?: () => void;
}

const ENROLLMENT_NOTES = [
  {
    title: 'Akun pemilik',
    detail: 'Pemilik mendaftarkan apotek pertama dan mengatur akses tim.',
  },
  {
    title: 'Akun staf',
    detail: 'Apoteker dan kasir mengaktifkan akun melalui undangan email.',
  },
  {
    title: 'Peran dan aktivitas',
    detail: 'Akses mengikuti peran. Aktivitas tercatat pada akun masing-masing.',
  },
];

type RegisterIssue = { field?: 'fullName' | 'email' | 'password' | 'pharmacyName'; message: string };
type RegistrationConfig =
  | { state: 'loading' }
  | { state: 'ready'; config: AuthConfigDto }
  | { state: 'unavailable' };
type InvitationState =
  | { state: 'none' }
  | { state: 'loading' }
  | { state: 'ready'; details: StaffInvitationDetailsDto }
  | { state: 'invalid' };

const roleLabels: Record<UserRole, string> = {
  OWNER: 'Pemilik apotek',
  PHARMACIST: 'Apoteker',
  CASHIER: 'Kasir',
};

export function RegisterPage({ onNavigateToLogin, onRegisterSuccess }: RegisterPageProps) {
  const invitationToken = new URLSearchParams(window.location.search).get('invitation')?.trim() ?? '';
  const [registration, setRegistration] = useState<RegistrationConfig>({ state: 'loading' });
  const [configAttempt, setConfigAttempt] = useState(0);
  const [invitation, setInvitation] = useState<InvitationState>(
    invitationToken ? { state: 'loading' } : { state: 'none' },
  );
  const [role, setRole] = useState<UserRole>(invitationToken ? 'CASHIER' : 'OWNER');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [pharmacyName, setPharmacyName] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [issue, setIssue] = useState<RegisterIssue | null>(null);
  const setSession = useAuthStore((store) => store.setSession);

  useEffect(() => {
    let cancelled = false;
    authApi
      .getConfig()
      .then((config) => {
        if (!cancelled) setRegistration({ state: 'ready', config });
      })
      .catch(() => {
        if (!cancelled) setRegistration({ state: 'unavailable' });
      });
    return () => {
      cancelled = true;
    };
  }, [configAttempt]);

  useEffect(() => {
    if (!invitationToken) return;
    let cancelled = false;
    authApi
      .getStaffInvitation(invitationToken)
      .then((details) => {
        if (cancelled) return;
        setFullName(details.fullName);
        setEmail(details.email);
        setRole(details.role);
        setInvitation({ state: 'ready', details });
      })
      .catch(() => {
        if (!cancelled) setInvitation({ state: 'invalid' });
      });
    return () => {
      cancelled = true;
    };
  }, [invitationToken]);

  const handleRegister = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isLoading) return;

    const form = event.currentTarget;
    if (role !== 'OWNER' && invitation.state !== 'ready') return;

    if (role === 'OWNER' && !fullName.trim()) {
      setIssue({ field: 'fullName', message: 'Isi nama lengkap pemilik apotek.' });
      form.querySelector<HTMLInputElement>('input[name="fullName"]')?.focus();
      return;
    }
    if (role === 'OWNER' && !email.trim().includes('@')) {
      setIssue({ field: 'email', message: 'Isi email dengan format seperti nama@raddina.id.' });
      form.querySelector<HTMLInputElement>('input[name="email"]')?.focus();
      return;
    }
    if (password.length < 8) {
      setIssue({
        field: 'password',
        message: `Kata sandi berisi ${password.length} karakter. Tambah hingga mencapai minimal 8 karakter.`,
      });
      form.querySelector<HTMLInputElement>('input[name="password"]')?.focus();
      return;
    }
    if (role === 'OWNER' && !pharmacyName.trim()) {
      setIssue({ field: 'pharmacyName', message: 'Isi nama apotek pertama untuk membuat akun pemilik.' });
      form.querySelector<HTMLInputElement>('input[name="pharmacyName"]')?.focus();
      return;
    }

    setIssue(null);
    setIsLoading(true);
    try {
      const response = role === 'OWNER'
        ? await authApi.register({
            fullName: fullName.trim(),
            email: email.trim(),
            password,
            pharmacyName: pharmacyName.trim(),
          })
        : await authApi.acceptStaffInvitation(invitationToken, password);

      if ('accessToken' in response && response.accessToken) setSession(response);
      toast.success(role === 'OWNER' ? 'Akun pemilik dan apotek berhasil dibuat.' : 'Undangan diterima. Akun staf siap digunakan.');
      onRegisterSuccess?.();
    } catch (error: unknown) {
      const message =
        error instanceof ApiError && error.statusCode === 409
          ? 'Email ini sudah terdaftar. Masuk dengan akun tersebut atau hubungi pemilik apotek.'
          : error instanceof ApiError && error.statusCode === 0
            ? 'Server tidak dapat dihubungi. Periksa koneksi jaringan, lalu coba lagi.'
            : error instanceof Error
              ? error.message
              : 'Pembuatan akun gagal. Periksa koneksi jaringan, lalu coba lagi.';
      setIssue({ message });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <AuthPageLayout
      panelTitle="Akses staf sesuai"
      panelAccent="tanggung jawab di apotek."
      notes={ENROLLMENT_NOTES}
    >
      {registration.state === 'loading' ? (
        <>
          <h1 id="auth-title">Daftar akun</h1>
          <p className="rhs-auth__intro" role="status">Memeriksa status pendaftaran…</p>
        </>
      ) : registration.state === 'unavailable' ? (
        <>
          <h1 id="auth-title">Daftar akun</h1>
          <AuthError message="Status pendaftaran belum dapat diperiksa. Periksa koneksi server, lalu muat ulang status pendaftaran." />
          <div className="rhs-auth__form">
            <button
              className="rhs-auth__submit"
              type="button"
              onClick={() => {
                setRegistration({ state: 'loading' });
                setConfigAttempt((attempt) => attempt + 1);
              }}
            >
              Periksa status pendaftaran
            </button>
          </div>
          <div className="rhs-auth__alternate">
            <button type="button" onClick={onNavigateToLogin}>Kembali ke halaman masuk</button>
          </div>
        </>
      ) : (
        <>
          <h1 id="auth-title">Daftar akun</h1>
          <p className="rhs-auth__intro">
            Pemilik mendaftarkan apotek. Apoteker dan kasir bergabung melalui undangan email.
          </p>

          {issue && <AuthError message={issue.message} />}

          <form className="rhs-auth__form" onSubmit={handleRegister} noValidate aria-busy={isLoading}>
            <div className="rhs-auth__field">
              <label htmlFor="reg-role">Jenis akun</label>
              <select
                id="reg-role"
                name="role"
                value={role}
                disabled={invitation.state === 'ready'}
                onChange={(event) => {
                  setRole(event.currentTarget.value as UserRole);
                  setIssue(null);
                }}
              >
                <option value="PHARMACIST">Apoteker</option>
                <option value="CASHIER">Kasir</option>
                <option value="OWNER">Pemilik apotek</option>
              </select>
            </div>

            {role === 'OWNER' ? (
              <>
                <div className="rhs-auth__field">
                  <label htmlFor="reg-pharmacy">Nama apotek pertama</label>
                  <input id="reg-pharmacy" name="pharmacyName" required maxLength={120} value={pharmacyName} onChange={(event) => setPharmacyName(event.currentTarget.value)} aria-invalid={issue?.field === 'pharmacyName' || undefined} aria-describedby={issue?.field === 'pharmacyName' ? 'auth-error' : undefined} />
                </div>
                <div className="rhs-auth__field">
                  <label htmlFor="reg-name">Nama lengkap</label>
                  <input id="reg-name" name="fullName" type="text" autoComplete="name" required maxLength={255} value={fullName} onChange={(event) => { setFullName(event.currentTarget.value); if (issue?.field === 'fullName') setIssue(null); }} aria-invalid={issue?.field === 'fullName' || undefined} aria-describedby={issue?.field === 'fullName' ? 'auth-error' : undefined} />
                </div>
                <div className="rhs-auth__field">
                  <label htmlFor="reg-email">Email</label>
                  <input id="reg-email" name="email" type="email" autoComplete="username" required maxLength={255} value={email} onChange={(event) => { setEmail(event.currentTarget.value); if (issue?.field === 'email') setIssue(null); }} placeholder="nama@raddina.id" aria-invalid={issue?.field === 'email' || undefined} aria-describedby={issue?.field === 'email' ? 'auth-error' : undefined} />
                </div>
                <AuthPasswordField id="reg-password" autoComplete="new-password" value={password} onChange={(value) => { setPassword(value); if (issue?.field === 'password') setIssue(null); }} invalid={issue?.field === 'password'} hint="Minimal 8 karakter." />
                <button className="rhs-auth__submit" type="submit" disabled={isLoading}>
                  {isLoading ? 'Mendaftarkan apotek…' : 'Daftarkan akun dan apotek'}
                </button>
              </>
            ) : invitation.state === 'loading' ? (
              <p className="rhs-auth__intro" role="status">Memeriksa undangan email…</p>
            ) : invitation.state === 'ready' ? (
              <>
                <p className="rhs-auth__intro" role="status">
                  Undangan sebagai {roleLabels[invitation.details.role]} untuk {invitation.details.pharmacyName}. Email akun: {invitation.details.email}.
                </p>
                <AuthPasswordField id="reg-password" autoComplete="new-password" value={password} onChange={(value) => { setPassword(value); if (issue?.field === 'password') setIssue(null); }} invalid={issue?.field === 'password'} hint="Buat kata sandi minimal 8 karakter." />
                <button className="rhs-auth__submit" type="submit" disabled={isLoading}>
                  {isLoading ? 'Mengaktifkan akun…' : 'Terima undangan dan buat akun'}
                </button>
              </>
            ) : invitation.state === 'invalid' ? (
              <AuthError message="Undangan tidak dapat digunakan karena tautan hanya berlaku 48 jam dan hanya bisa dipakai sekali. Minta pemilik apotek mengirim tautan baru, atau pilih Pemilik apotek untuk mendaftar." />
            ) : (
              <p className="rhs-auth__intro" role="status">
                Akun {roleLabels[role].toLowerCase()} hanya dapat dibuat melalui undangan email. Minta pemilik apotek mengirim tautan undangan ke alamat email Anda.
              </p>
            )}
          </form>

          <div className="rhs-auth__alternate">
            Sudah punya akun?{' '}
            <button type="button" onClick={onNavigateToLogin}>Masuk</button>
          </div>
        </>
      )}
    </AuthPageLayout>
  );
}

export default RegisterPage;
