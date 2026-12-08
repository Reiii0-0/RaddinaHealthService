import { useState, type FormEvent } from 'react';
import type { SupplierDto } from '@shared/api-contracts';
import { suppliersApi } from '@/lib/api-client';
import { AccessibleDialog } from './AccessibleDialog';

const emptySupplier = { code: '', name: '', email: '', phone: '', izinPbfNo: '', address: '' };
const supplierFields = [
  { key: 'code', label: 'Kode PBF' },
  { key: 'name', label: 'Nama PBF' },
  { key: 'email', label: 'Email pemesanan' },
  { key: 'phone', label: 'Nomor telepon' },
  { key: 'izinPbfNo', label: 'Nomor izin PBF' },
  { key: 'address', label: 'Alamat' },
] satisfies Array<{ key: keyof typeof emptySupplier; label: string }>;

interface SupplierManagerProps {
  suppliers: SupplierDto[];
  onSaved: () => void;
  onClose: () => void;
}

export function SupplierManager({ suppliers, onSaved, onClose }: SupplierManagerProps) {
  const [editingId, setEditingId] = useState('');
  const [form, setForm] = useState(emptySupplier);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const selectSupplier = (id: string) => {
    const supplier = suppliers.find((item) => item.id === id);
    setEditingId(id);
    setError('');
    setForm(supplier ? {
      code: supplier.code,
      name: supplier.name,
      email: supplier.email,
      phone: supplier.phone,
      izinPbfNo: supplier.izinPbfNo,
      address: supplier.address,
    } : emptySupplier);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      if (editingId) await suppliersApi.update(editingId, form);
      else await suppliersApi.create(form);
      onSaved();
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message :
        'PBF gagal disimpan. Periksa kode, email, dan izin, lalu coba lagi.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AccessibleDialog open onClose={onClose} labelledBy="supplier-title"
      className="w-full max-w-xl" closeDisabled={busy}>
      <div className="bg-surface p-6 text-ink">
        <div className="mb-5 flex items-center justify-between gap-3 border-b border-line pb-4">
          <h2 id="supplier-title" className="text-xl font-semibold text-ink">Kelola pemasok PBF</h2>
          <button type="button" disabled={busy} onClick={onClose}
            className="min-h-10 rounded-control border border-line-input bg-surface px-3.5 py-2 text-sm font-semibold text-ink hover:bg-hover">Tutup</button>
        </div>
        <label className="block text-sm font-medium text-ink">
          Pemasok yang diubah
          <select disabled={busy} value={editingId}
            onChange={(event) => selectSupplier(event.target.value)}
            className="mt-1.5 min-h-10 w-full rounded-control border border-line-input bg-surface px-3 py-2 text-sm text-ink">
            <option value="">Tambah PBF baru</option>
            {suppliers.map((supplier) => <option key={supplier.id} value={supplier.id}>
              {supplier.name}
            </option>)}
          </select>
        </label>
        <form onSubmit={submit} className="mt-5 space-y-4">
          {error && <p role="alert" className="rounded-control border border-danger bg-danger-soft p-3 text-sm text-danger-ink">{error}</p>}
          {supplierFields.map(({ key, label }) => (
            <label key={key} className="block text-sm font-medium text-ink">
              {label}
              <input required disabled={busy} type={key === 'email' ? 'email' : 'text'}
                value={form[key]}
                onChange={(event) => setForm({ ...form, [key]: event.target.value })}
                className="mt-1.5 min-h-10 w-full rounded-control border border-line-input bg-surface px-3 py-2 text-sm text-ink" />
            </label>
          ))}
          <button type="submit" disabled={busy}
            className="min-h-11 w-full rounded-control bg-action px-4 py-3 text-sm font-semibold text-nav-ink hover:bg-action-hover active:bg-action-press">
            {busy ? 'Menyimpan PBF...' : 'Simpan pemasok PBF'}
          </button>
        </form>
      </div>
    </AccessibleDialog>
  );
}
