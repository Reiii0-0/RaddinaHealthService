import React, { useEffect, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Lock,
  RefreshCw,
  ShieldCheck,
  UserCog,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import type { AuthUserDto, StaffRole, UserRole } from '@shared/api-contracts';
import { outletsApi, usersApi } from '@/lib/api-client';
import { formatDateId } from '@/lib/formatters';
import { applyWorstCaseUsers, useWorstCaseMode } from '@/lib/worst-case-fixtures';
import { useAuthStore } from '@/stores/auth.store';
import { AccessibleDialog } from '@/components/shared/AccessibleDialog';
import { StatusBadge } from '@/components/shared/StatusBadge';

function getJakartaTodayIso(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function computeJakartaDaysRemaining(dateInput: string | null | undefined): number | null {
  if (!dateInput) return null;
  const isoPart = dateInput.slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoPart);
  if (!match) return null;
  const [ty, tm, td] = getJakartaTodayIso().split('-').map(Number);
  const todayUtc = Date.UTC(ty, tm - 1, td);
  const targetUtc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Math.round((targetUtc - todayUtc) / 86400000);
}

function roleLabel(role: UserRole): string {
  switch (role) {
    case 'OWNER':
      return 'Pemilik';
    case 'PHARMACIST':
      return 'Apoteker';
    case 'CASHIER':
    default:
      return 'Kasir';
  }
}

export function UsersSipaPage() {
  const currentUser = useAuthStore((s) => s.user);
  const outletId = useAuthStore((s) => s.outletId);
  const updateUser = useAuthStore((s) => s.updateUser);
  const [isWorstCase] = useWorstCaseMode();

  const [users, setUsers] = useState<AuthUserDto[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [staffCreateError, setStaffCreateError] = useState('');
  const [creatingStaff, setCreatingStaff] = useState(false);
  const [newStaffRole, setNewStaffRole] = useState<StaffRole>('CASHIER');

  const [selectedUser, setSelectedUser] = useState<AuthUserDto | null>(null);
  const [editRole, setEditRole] = useState<UserRole>('CASHIER');
  const [editNoSipa, setEditNoSipa] = useState<string>('');
  const [editSipaExpiry, setEditSipaExpiry] = useState<string>('');
  const [isSaving, setIsSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [updatedRowFeedback, setUpdatedRowFeedback] = useState<{
    userId: string;
    message: string;
  } | null>(null);

  const isOwner = currentUser?.role === 'OWNER';
  const jakartaTodayIso = getJakartaTodayIso();

  async function createStaff(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!outletId || creatingStaff) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    setCreatingStaff(true);
    setStaffCreateError('');
    try {
      const invitation = await outletsApi.inviteStaff(outletId, {
        fullName: String(data.get('fullName') ?? '').trim(),
        email: String(data.get('email') ?? '').trim(),
        role: newStaffRole,
      });
      form.reset();
      setNewStaffRole('CASHIER');
      toast.success(`Undangan ${newStaffRole === 'PHARMACIST' ? 'apoteker' : 'kasir'} dikirim ke ${invitation.email}. Tautan berlaku 48 jam.`);
    } catch (failure) {
      setStaffCreateError(failure instanceof Error ? failure.message : 'Akun staf gagal dibuat. Coba lagi.');
    } finally {
      setCreatingStaff(false);
    }
  }

  const fetchUsers = async () => {
    if (!isOwner) return;
    setLoadError('');
    setIsLoading(true);
    try {
      const data = await usersApi.list();
      setUsers(applyWorstCaseUsers(data));
    } catch {
      setLoadError(
        'Daftar staf gagal dimuat karena server tidak dapat dihubungi. Segarkan pengguna untuk mencoba lagi.',
      );
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchUsers();
  }, [isWorstCase, isOwner]);

  const handleOpenEditDrawer = (targetUser: AuthUserDto) => {
    if (isWorstCase) {
      toast.info('Pratinjau data ekstrem tidak dapat mengubah peran staf.');
      return;
    }
    if (!isOwner) {
      toast.error('Peran Anda tidak memiliki akses untuk mengubah peran staf.');
      return;
    }
    setFormError('');
    setSelectedUser(targetUser);
    setEditRole(targetUser.role);
    setEditNoSipa(targetUser.noSipa || '');
    setEditSipaExpiry(
      targetUser.sipaExpiryDate ? targetUser.sipaExpiryDate.slice(0, 10) : '',
    );
  };

  const handleCloseEditDrawer = () => {
    if (!isSaving) {
      setSelectedUser(null);
      setFormError('');
    }
  };

  const handleSaveRole = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedUser || isWorstCase || isSaving) return;
    setFormError('');

    if (editRole === 'PHARMACIST' && !editNoSipa.trim()) {
      setFormError('Nomor SIPA wajib diisi untuk peran Apoteker.');
      return;
    }
    if (editRole === 'PHARMACIST' && !editSipaExpiry) {
      setFormError('Tanggal berakhir SIPA wajib diisi untuk peran Apoteker.');
      return;
    }

    setIsSaving(true);
    try {
      const payload = {
        role: editRole,
        noSipa: editRole === 'PHARMACIST' ? editNoSipa.trim() : null,
        sipaExpiryDate:
          editRole === 'PHARMACIST' && editSipaExpiry ? editSipaExpiry : null,
      };

      const updated = await usersApi.updateRoleSipa(selectedUser.id, payload);
      const summaryText =
        updated.role === 'PHARMACIST'
          ? `Peran diperbarui menjadi Apoteker (SIPA ${updated.noSipa || 'belum diisi'}, berlaku s/d ${updated.sipaExpiryDate ? formatDateId(updated.sipaExpiryDate) : 'belum diatur'}).`
          : `Peran diperbarui menjadi ${roleLabel(updated.role)}.`;

      setUpdatedRowFeedback({
        userId: updated.id,
        message: summaryText,
      });
      toast.success(`Peran ${updated.fullName} berhasil diperbarui.`);

      if (currentUser && currentUser.id === updated.id) {
        updateUser(updated);
      }

      handleCloseEditDrawer();
      await fetchUsers();
    } catch (err: unknown) {
      setFormError(
        err instanceof Error
          ? err.message
          : 'Gagal memperbarui peran pengguna. Periksa koneksi lalu coba lagi.',
      );
    } finally {
      setIsSaving(false);
    }
  };

  if (!isOwner) {
    return (
      <div className="flex min-h-[400px] flex-col items-center justify-center rounded-panel border border-line bg-surface p-8 text-center text-ink">
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-cream text-warn-ink">
          <Lock className="h-6 w-6" />
        </div>
        <h2 className="text-base font-semibold text-ink">Akses khusus Pemilik Apotek</h2>
        <p className="mt-1 max-w-md text-xs text-ink-muted">
          Peran Anda ({currentUser?.role}) tidak memiliki izin mengakses modul manajemen pengguna dan SIPA. Hubungi pemilik sarana bila perlu.
        </p>
      </div>
    );
  }

  // Ringkasan perubahan pra-simpan di modal
  const changeSummaryItems: string[] = [];
  if (selectedUser) {
    if (selectedUser.role !== editRole) {
      changeSummaryItems.push(
        `Peran: ${roleLabel(selectedUser.role)} menjadi ${roleLabel(editRole)}`,
      );
    }
    const prevSipa = selectedUser.noSipa || '';
    const nextSipa = editRole === 'PHARMACIST' ? editNoSipa.trim() : '';
    if (prevSipa !== nextSipa) {
      changeSummaryItems.push(
        `Nomor SIPA: ${prevSipa || 'kosong'} menjadi ${nextSipa || 'tidak berlaku'}`,
      );
    }
    const prevExpiry = selectedUser.sipaExpiryDate
      ? selectedUser.sipaExpiryDate.slice(0, 10)
      : '';
    const nextExpiry = editRole === 'PHARMACIST' ? editSipaExpiry : '';
    if (prevExpiry !== nextExpiry) {
      changeSummaryItems.push(
        `Masa berlaku SIPA: ${prevExpiry ? formatDateId(prevExpiry) : 'kosong'} menjadi ${nextExpiry ? formatDateId(nextExpiry) : 'tidak berlaku'}`,
      );
    }
  }

  const pendingSipaDays =
    editRole === 'PHARMACIST' ? computeJakartaDaysRemaining(editSipaExpiry) : null;

  return (
    <div className="space-y-6">
      {loadError && (
        <p
          role="alert"
          className="rounded-control border border-danger bg-danger-soft p-3 text-sm text-danger-ink"
        >
          {loadError}
        </p>
      )}

      <header className="rhs-page-heading">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Pengguna &amp; SIPA</h1>
          <p className="mt-1 text-sm text-ink-soft">
            Kelola peran staf dan masa berlaku SIPA. Tanggal bisnis WIB
            <span className="tabular-nums font-medium text-ink">
              {' '}{formatDateId(jakartaTodayIso)}
            </span>
          </p>
        </div>

        <button
          type="button"
          onClick={fetchUsers}
          disabled={isLoading}
          className="inline-flex min-h-10 items-center gap-2 rounded-control border border-line-input bg-surface px-4 text-xs font-semibold text-ink hover:bg-hover active:bg-selected disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin text-action' : ''}`} />
          <span>Segarkan pengguna</span>
        </button>
      </header>

      {outletId && <details className="rounded-panel border border-line bg-surface px-4 py-3">
        <summary className="cursor-pointer font-semibold text-action">Undang staf ke apotek ini</summary>
        <p className="mt-2 max-w-2xl text-sm text-ink-soft">Staf membuat kata sandinya sendiri melalui tautan email yang berlaku 48 jam. Apoteker dapat melengkapi nomor SIPA setelah menerima undangan.</p>
        <form className="mt-3 flex flex-wrap items-end gap-3" onSubmit={createStaff}>
          <label className="grid gap-1 text-sm">Nama lengkap<input name="fullName" className="min-h-11 rounded-control border border-line-input px-3" minLength={3} maxLength={255} required /></label>
          <label className="grid gap-1 text-sm">Email<input type="email" name="email" className="min-h-11 rounded-control border border-line-input px-3" maxLength={255} required /></label>
          <label className="grid gap-1 text-sm">Jenis akun<select name="role" value={newStaffRole} onChange={event => setNewStaffRole(event.currentTarget.value as StaffRole)} className="min-h-11 rounded-control border border-line-input bg-surface px-3"><option value="CASHIER">Kasir</option><option value="PHARMACIST">Apoteker</option></select></label>
          <button type="submit" disabled={creatingStaff} className="min-h-11 rounded-control bg-action px-4 text-sm font-semibold text-nav-ink hover:bg-action-hover disabled:opacity-50">{creatingStaff ? 'Mengirim undangan…' : 'Kirim undangan email'}</button>
          {staffCreateError && <p className="w-full text-sm text-danger-ink" role="alert">{staffCreateError}</p>}
        </form>
      </details>}

      {/* Tabel Pengguna */}
      <div className="overflow-hidden rounded-panel border border-line bg-surface">
        <div className="rhs-table-scroll" role="region" aria-label="Daftar staf dan status SIPA" tabIndex={0}>
          <table className="rhs-data-table w-full min-w-[720px] text-left">
            <thead className="sticky top-0 z-10 border-b border-line bg-sunken text-ink-soft">
              <tr className="h-10 text-xs font-semibold">
                <th scope="col" className="px-4 py-2">Nama staf</th>
                <th scope="col" className="px-3 py-2">Email</th>
                <th scope="col" className="px-3 py-2">Peran</th>
                <th scope="col" className="px-3 py-2">Izin SIPA (WIB)</th>
                <th scope="col" className="px-4 py-2 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line text-ink">
              {isLoading ? (
                <tr>
                  <td colSpan={5} className="py-16 text-center text-ink-muted">
                    <div className="flex items-center justify-center gap-2">
                      <RefreshCw className="h-4 w-4 animate-spin text-action" />
                      <span>Memuat daftar pengguna...</span>
                    </div>
                  </td>
                </tr>
              ) : users.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-16 text-center text-ink-muted">
                    Belum ada data staf apotek terdaftar.
                  </td>
                </tr>
              ) : (
                users.map((u) => {
                  const jakartaDays = computeJakartaDaysRemaining(u.sipaExpiryDate);
                  const isJakartaActive =
                    u.role === 'PHARMACIST' &&
                    Boolean(u.isSipaActive) &&
                    (jakartaDays === null || jakartaDays > 0);
                  const rowFeedback =
                    updatedRowFeedback?.userId === u.id ? updatedRowFeedback.message : null;

                  return (
                    <tr
                      key={u.id}
                      className={`transition-colors ${
                        rowFeedback ? 'bg-selected/60' : 'hover:bg-hover'
                      }`}
                    >
                      <td className="px-4 py-3">
                        <div className="flex items-start gap-2.5">
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-sunken font-mono text-xs font-bold text-ink">
                            {u.fullName.slice(0, 2).toUpperCase()}
                          </div>
                          <div>
                            <div className="text-sm font-semibold text-ink">{u.fullName}</div>
                            <div className="tabular-nums text-xs text-ink-muted">
                              Bergabung {formatDateId(u.createdAt)}
                            </div>
                            {rowFeedback && (
                              <p
                                role="status"
                                className="mt-1.5 inline-flex items-start gap-1.5 rounded-control border border-line-input bg-selected px-2.5 py-1 text-xs font-medium text-ink"
                              >
                                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-action" />
                                <span>{rowFeedback}</span>
                              </p>
                            )}
                          </div>
                        </div>
                      </td>

                      <td className="px-3 py-3 font-mono text-ink-soft">{u.email}</td>

                      <td className="px-3 py-3">
                        <StatusBadge kind="role" role={u.role} compact />
                      </td>

                      <td className="px-3 py-3">
                        {u.role === 'PHARMACIST' ? (
                          <div className="space-y-1">
                            <div className="font-mono text-xs font-semibold text-ink">
                              {u.noSipa || 'Belum diisi'}
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              {isJakartaActive ? (
                                <span className="inline-flex items-center gap-1 text-xs font-semibold text-action">
                                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span className="tabular-nums">
                                    Aktif (
                                    {jakartaDays !== null
                                      ? jakartaDays === 0
                                        ? 'berakhir hari ini'
                                        : `sisa ${jakartaDays} hr`
                                      : 'sah'}
                                    )
                                  </span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center rounded-full border border-danger bg-danger-soft px-2 py-0.5 text-[11px] font-semibold text-danger-ink">
                                  {u.sipaExpiryDate ? 'Kedaluwarsa' : 'Belum terdaftar'}
                                </span>
                              )}
                              {u.sipaExpiryDate && (
                                <span className="tabular-nums text-xs text-ink-muted">
                                  s/d {formatDateId(u.sipaExpiryDate)}
                                </span>
                              )}
                            </div>
                          </div>
                        ) : (
                          <span className="text-xs text-ink-muted">Tidak memerlukan SIPA</span>
                        )}
                      </td>

                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => handleOpenEditDrawer(u)}
                          disabled={isWorstCase || Boolean(outletId && u.role === 'OWNER')}
                          className="inline-flex min-h-9 items-center gap-1.5 rounded-control border border-line-input bg-surface px-3 py-1.5 text-xs font-semibold text-ink hover:bg-hover active:bg-selected disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <UserCog className="h-3.5 w-3.5 text-action" />
                          <span>Ubah peran &amp; SIPA</span>
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal Ubah Peran & SIPA dengan Ringkasan Perubahan Pra-Simpan */}
      {selectedUser && (
        <AccessibleDialog
          open={Boolean(selectedUser)}
          onClose={handleCloseEditDrawer}
          closeDisabled={isSaving}
          labelledBy="user-drawer-title"
          className="w-full max-w-[500px] rounded-panel bg-surface p-0 text-ink"
        >
          <div className="flex max-h-[90vh] w-full flex-col bg-surface">
            <div className="flex items-start justify-between gap-3 border-b border-line bg-sunken px-4 py-4 sm:px-6">
              <div className="min-w-0">
                <h2 id="user-drawer-title" className="text-lg font-semibold text-ink">
                  Ubah peran &amp; SIPA staf
                </h2>
                <p className="mt-2 wrap-anywhere text-sm font-semibold text-ink">{selectedUser.fullName}</p>
                <p className="wrap-anywhere text-xs text-ink-soft">{selectedUser.email}</p>
              </div>
              <button
                type="button"
                onClick={handleCloseEditDrawer}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-control text-ink-soft hover:bg-hover hover:text-ink"
                aria-label="Tutup dialog ubah peran"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={handleSaveRole}
              className="flex min-h-0 flex-1 flex-col justify-between space-y-5 overflow-y-auto p-4 text-xs text-ink sm:p-6"
            >
              <div className="space-y-5">
                {formError && (
                  <p
                    role="alert"
                    className="rounded-control border border-danger bg-danger-soft p-3 text-xs text-danger-ink"
                  >
                    {formError}
                  </p>
                )}

                <fieldset className="space-y-2">
                  <legend className="mb-2 text-sm font-semibold text-ink">
                    Pilih peran pengguna
                  </legend>
                  {(
                    [
                      {
                        value: 'CASHIER' as const,
                        title: 'Kasir Operasional',
                        desc: 'Akses modul penjualan POS kasir dan pencarian obat FEFO',
                      },
                      {
                        value: 'PHARMACIST' as const,
                        title: 'Apoteker Penanggung Jawab (APJ)',
                        desc: 'Otoritas verifikasi faktur PBF, buku defekta, dan penerbitan SP-el resmi',
                      },
                      {
                        value: 'OWNER' as const,
                        title: 'Pemilik Apotek',
                        desc: 'Akses penuh seluruh modul, analitik pendapatan, dan manajemen staf',
                      },
                    ]
                  ).filter(option => !outletId || option.value !== 'OWNER').map((option) => (
                    <label
                      key={option.value}
                      className={`flex cursor-pointer items-start gap-3 rounded-control border p-3 transition-colors ${
                        editRole === option.value
                          ? 'border-action bg-selected'
                          : 'border-line bg-surface hover:bg-hover'
                      }`}
                    >
                      <input
                        type="radio"
                        name="user-role"
                        value={option.value}
                        checked={editRole === option.value}
                        onChange={() => setEditRole(option.value)}
                        className="mt-0.5"
                      />
                      <div>
                        <div className="font-semibold text-ink">{option.title}</div>
                        <div className="mt-0.5 text-xs text-ink-soft">{option.desc}</div>
                      </div>
                    </label>
                  ))}
                </fieldset>

                {editRole === 'PHARMACIST' && (
                  <div className="space-y-4 rounded-panel border border-line bg-sunken p-4">
                    <div>
                      <div className="text-sm font-semibold text-ink">
                        Informasi SIPA kefarmasian
                      </div>
                      <p className="mt-0.5 text-xs text-ink-soft">
                        Apoteker tanpa SIPA aktif (berdasarkan tanggal WIB {formatDateId(jakartaTodayIso)}) tidak dapat menerbitkan Surat Pesanan Elektronik (SP-el).
                      </p>
                    </div>

                    <div>
                      <label htmlFor="edit-no-sipa" className="block text-xs font-medium text-ink">
                        Nomor SIPA resmi
                      </label>
                      <input
                        id="edit-no-sipa"
                        type="text"
                        required
                        value={editNoSipa}
                        onChange={(e) => setEditNoSipa(e.target.value)}
                        placeholder="Contoh: 19940815/SIPA_35.78/2023/2011"
                        className="mt-1 h-10 w-full rounded-control border border-line-input bg-surface px-3 font-mono text-xs text-ink focus:border-action focus:outline-none"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="edit-sipa-expiry"
                        className="block text-xs font-medium text-ink"
                      >
                        Tanggal berakhir SIPA (WIB)
                      </label>
                      <input
                        id="edit-sipa-expiry"
                        type="date"
                        required
                        value={editSipaExpiry}
                        onChange={(e) => setEditSipaExpiry(e.target.value)}
                        className="mt-1 h-10 w-full rounded-control border border-line-input bg-surface px-3 tabular-nums text-xs text-ink focus:border-action focus:outline-none"
                      />
                      {pendingSipaDays !== null && (
                        <p
                          className={`mt-1 text-xs font-medium ${
                            pendingSipaDays <= 0 ? 'text-danger-ink' : 'text-ink-soft'
                          }`}
                        >
                          {pendingSipaDays < 0
                            ? `Tanggal ini sudah lewat ${Math.abs(pendingSipaDays)} hari dari hari ini (WIB). Penerbitan SP-el akan terblokir.`
                            : pendingSipaDays === 0
                              ? 'Tanggal berakhir sama dengan hari ini (WIB). Sesuai kebijakan guard SIPA, tanggal harus lebih besar dari hari ini agar dapat menerbitkan SP-el.'
                              : `Sisa masa berlaku ${pendingSipaDays} hari dari tanggal bisnis WIB.`}
                        </p>
                      )}
                    </div>
                  </div>
                )}

                {/* Ringkasan Perubahan Pra-Simpan */}
                <div className="rounded-control border border-line bg-canvas p-3.5">
                  <p className="text-xs font-semibold text-ink">Ringkasan perubahan sebelum simpan</p>
                  {changeSummaryItems.length === 0 ? (
                    <p className="mt-1 text-xs text-ink-muted">
                      Belum ada perubahan dibandingkan data saat ini.
                    </p>
                  ) : (
                    <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-ink-soft">
                      {changeSummaryItems.map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 border-t border-line pt-4">
                <button
                  type="button"
                  onClick={handleCloseEditDrawer}
                  className="inline-flex min-h-10 items-center justify-center rounded-control border border-line-input bg-surface px-4 text-xs font-semibold text-ink hover:bg-hover active:bg-selected"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isSaving || isWorstCase}
                  className="inline-flex min-h-10 items-center justify-center rounded-control bg-action px-5 text-xs font-semibold text-nav-ink transition-colors hover:bg-action-hover active:bg-action-press disabled:opacity-50"
                >
                  {isSaving ? 'Menyimpan...' : 'Simpan perubahan'}
                </button>
              </div>
            </form>
          </div>
        </AccessibleDialog>
      )}
    </div>
  );
}

export default UsersSipaPage;
