import { useEffect, useState } from 'react';
import { Pencil, X } from 'lucide-react';
import { toast } from 'sonner';
import { AccessibleDialog } from '@/components/shared/AccessibleDialog';
import { authApi } from '@/lib/api-client';
import { useAuthStore } from '@/stores/auth.store';

const BIO_LIMIT = 500;

export function EditBioDialog() {
  const user = useAuthStore((state) => state.user);
  const updateUser = useAuthStore((state) => state.updateUser);
  const [open, setOpen] = useState(false);
  const [bio, setBio] = useState(user?.bio ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setBio(user?.bio ?? '');
      setError('');
    }
  }, [open, user?.bio]);

  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      const updated = await authApi.updateBio(bio.trim() || null);
      updateUser(updated);
      setOpen(false);
      toast.success('Bio akun diperbarui');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Bio belum tersimpan. Coba lagi.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="mt-2 inline-flex min-h-9 items-center gap-1.5 rounded-control text-xs font-semibold text-nav-ink/90 hover:text-nav-ink focus-visible:outline-nav-ink">
        <Pencil className="h-3.5 w-3.5" /> {user?.bio ? 'Ubah bio' : 'Tambah bio'}
      </button>
      <AccessibleDialog open={open} onClose={() => !saving && setOpen(false)} closeDisabled={saving} labelledBy="edit-bio-title" className="w-full max-w-lg rounded-panel bg-surface p-0 text-ink">
        <header className="flex items-center justify-between gap-4 border-b border-line px-5 py-4">
          <div>
            <h2 id="edit-bio-title" className="text-lg font-semibold">Bio akun</h2>
            <p className="mt-1 text-sm text-ink-soft">Tambahkan keterangan singkat untuk profil staf Anda.</p>
          </div>
          <button type="button" onClick={() => setOpen(false)} disabled={saving} aria-label="Tutup edit bio" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-control text-ink-soft hover:bg-hover disabled:opacity-50"><X className="h-5 w-5" /></button>
        </header>
        <form onSubmit={save} className="space-y-4 p-5">
          {error && <p role="alert" className="rounded-control border border-danger bg-danger-soft p-3 text-sm text-danger-ink">{error}</p>}
          <label htmlFor="account-bio" className="block text-sm font-medium">Bio</label>
          <textarea id="account-bio" value={bio} onChange={(event) => setBio(event.target.value.slice(0, BIO_LIMIT))} maxLength={BIO_LIMIT} rows={5} placeholder="Contoh: Apoteker penanggung jawab" className="w-full resize-y rounded-control border border-line-input bg-surface px-3 py-2.5 text-sm text-ink placeholder:text-ink-muted focus:border-action focus:outline-none focus:ring-2 focus:ring-action/20" />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-ink-muted">Hanya teks bio yang terlihat pada akun Anda.</p>
            <span className="tabular-nums text-xs text-ink-soft">{bio.length}/{BIO_LIMIT}</span>
          </div>
          <footer className="flex justify-end gap-2 border-t border-line pt-4">
            <button type="button" onClick={() => setOpen(false)} disabled={saving} className="min-h-10 rounded-control border border-line-input px-4 text-sm font-semibold hover:bg-hover disabled:opacity-50">Batal</button>
            <button type="submit" disabled={saving || bio.length > BIO_LIMIT} className="min-h-10 rounded-control bg-action px-4 text-sm font-semibold text-nav-ink hover:bg-action-hover disabled:cursor-wait disabled:opacity-60">{saving ? 'Menyimpan...' : 'Simpan bio'}</button>
          </footer>
        </form>
      </AccessibleDialog>
    </>
  );
}
