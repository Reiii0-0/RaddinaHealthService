import { AccessibleDialog } from '@/components/shared/AccessibleDialog';
import { KfaProductPicker } from './KfaProductPicker';
import React, { useEffect, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import type {
  CreateMedicineRequestDto,
  DrugClassification,
  MedicineSummaryDto,
  UomConversionInputDto,
} from '@shared/api-contracts';
import type { CategoryDto } from '@/lib/api-client';

export interface MedicineFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialMedicine?: MedicineSummaryDto | null;
  categories: CategoryDto[];
  onUpdateCategory?: (id: string, name: string) => Promise<CategoryDto>;
  onCreateCategory?: (name: string) => Promise<CategoryDto>;
  onSubmit: (dto: CreateMedicineRequestDto, editingId?: string) => Promise<void>;
  isSubmitting?: boolean;
}

const DRUG_CLASS_OPTIONS: Array<{ value: DrugClassification; label: string }> = [
  { value: 'BEBAS', label: 'Bebas (lingkaran hijau)' },
  { value: 'BEBAS_TERBATAS', label: 'Bebas terbatas (lingkaran biru)' },
  { value: 'KERAS', label: 'Keras (lingkaran merah K)' },
  { value: 'PSIKOTROPIKA', label: 'Psikotropika (SP khusus)' },
  { value: 'NARKOTIKA', label: 'Narkotika (pengawasan ketat)' },
];

export function MedicineFormModal({
  isOpen,
  onClose,
  initialMedicine = null,
  categories,
  onCreateCategory,
  onUpdateCategory,
  onSubmit,
  isSubmitting = false,
}: MedicineFormModalProps) {
  const isEditing = Boolean(initialMedicine);

  const [categoryName, setCategoryName] = useState('');
  const [creatingCategory, setCreatingCategory] = useState(false);
  const [sku, setSku] = useState('');
  const [name, setName] = useState('');
  const [kfaCode, setKfaCode] = useState<string | null>(null);
  const [kfaMode, setKfaMode] = useState<'fixture' | 'sandbox' | null>(null);
  const [categoryId, setCategoryId] = useState('');
  const [activeIngredient, setActiveIngredient] = useState('');
  const [baseUnit, setBaseUnit] = useState('Tablet');
  const [classification, setClassification] = useState<DrugClassification>('BEBAS');
  const [minStockBaseUnit, setMinStockBaseUnit] = useState<number>(0);
  const [uomRows, setUomRows] = useState<UomConversionInputDto[]>([
    {unitName: 'Tablet', multiplierToBase: 1, sellingPriceRegular: 0, sellingPricePartner: 0, barcode: ''},
  ]);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setFormError(null);
    setCategoryName('');
    setKfaCode(initialMedicine?.kfaCode ?? null);
    setKfaMode(initialMedicine?.kfaMode ?? null);
    if (initialMedicine) {
      setSku(initialMedicine.sku);
      setName(initialMedicine.name);
      setCategoryId(initialMedicine.categoryId);
      setActiveIngredient(initialMedicine.activeIngredient);
      setBaseUnit(initialMedicine.baseUnit);
      setClassification(initialMedicine.classification);
      setMinStockBaseUnit(initialMedicine.minStockBaseUnit);
      setUomRows(
        initialMedicine.uomConversions.length > 0
          ? initialMedicine.uomConversions.map((u) => ({
              unitName: u.unitName,
              multiplierToBase: u.multiplierToBase,
              sellingPriceRegular: u.sellingPriceRegular,
              sellingPricePartner: u.sellingPricePartner,
              barcode: u.barcode ?? '',
            }))
          : [
              {
                unitName: initialMedicine.baseUnit,
                multiplierToBase: 1,
                sellingPriceRegular: 0,
                sellingPricePartner: 0,
                barcode: '',
              },
            ],
      );
    } else {
      setSku('');
      setName('');
      setCategoryId('');
      setActiveIngredient('');
      setBaseUnit('Tablet');
      setClassification('BEBAS');
      setMinStockBaseUnit(0);
      setUomRows([
        {unitName: 'Tablet', multiplierToBase: 1, sellingPriceRegular: 0, sellingPricePartner: 0, barcode: ''},
      ]);
    }
  }, [isOpen, initialMedicine]);

  if (!isOpen) return null;

  const handleAddUomRow = () => {
    setUomRows((prev) => [
      ...prev,
      {
        unitName: '',
        multiplierToBase: 1,
        sellingPriceRegular: 0,
        sellingPricePartner: 0,
        barcode: '',
      },
    ]);
  };

  const handleRemoveUomRow = (index: number) => {
    if (uomRows.length <= 1) {
      setFormError('Setiap obat wajib memiliki minimal satu satuan penjualan.');
      return;
    }
    setUomRows((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleUpdateUomRow = (
    index: number,
    field: keyof UomConversionInputDto,
    value: string | number,
  ) => {
    setUomRows((prev) =>
      prev.map((row, idx) => (idx === index ? { ...row, [field]: value } : row)),
    );
  };

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!sku.trim() || !name.trim() || !activeIngredient.trim() || !baseUnit.trim()) {
      setFormError('Semua field identitas obat wajib diisi sebelum menyimpan.');
      return;
    }

    if (!categoryId) {
      setFormError('Pilih kategori obat terlebih dahulu.');
      return;
    }

    const cleanedUoms = uomRows.map((row) => ({
      unitName: row.unitName.trim(),
      multiplierToBase: Math.max(1, Math.trunc(Number(row.multiplierToBase) || 1)),
      sellingPriceRegular: Math.max(0, Math.trunc(Number(row.sellingPriceRegular) || 0)),
      sellingPricePartner: Math.max(0, Math.trunc(Number(row.sellingPricePartner) || 0)),
      barcode: row.barcode && row.barcode.trim().length > 0 ? row.barcode.trim() : null,
    }));

    if (cleanedUoms.some((u) => !u.unitName)) {
      setFormError('Setiap baris satuan UOM wajib memiliki nama satuan.');
      return;
    }

    const hasBaseMultiplier = cleanedUoms.some((u) => u.multiplierToBase === 1);
    if (!hasBaseMultiplier) {
      setFormError(`Wajib ada minimal satu satuan dengan pengali = 1 untuk satuan dasar (${baseUnit}).`);
      return;
    }

    const payload: CreateMedicineRequestDto = {
      sku: sku.trim(),
      name: name.trim(),
      ...(kfaCode !== (initialMedicine?.kfaCode ?? null) ? { kfaCode } : {}),
      categoryId,
      activeIngredient: activeIngredient.trim(),
      baseUnit: baseUnit.trim(),
      classification,
      minStockBaseUnit: Math.max(0, Math.trunc(Number(minStockBaseUnit) || 0)),
      uomConversions: cleanedUoms,
    };

    try {
      await onSubmit(payload, initialMedicine?.id);
    } catch (err: any) {
      setFormError(err.message || 'Penyimpanan obat ditolak oleh server. Periksa keunikan SKU.');
    }
  };

  return (
    <AccessibleDialog open={isOpen} onClose={onClose} labelledBy="medicine-form-title" className="w-full max-w-[760px] overflow-clip!" closeDisabled={isSubmitting}>
      <div className="flex max-h-[90dvh] w-full flex-col bg-surface">
        {/* Kepala Dialog */}
        <div className="flex shrink-0 items-center justify-between border-b border-line px-4 py-4 sm:px-6">
          <div>
            <h2 id="medicine-form-title" className="text-lg font-semibold text-ink">
              {isEditing ? `Ubah obat ${initialMedicine?.name}` : 'Tambah obat baru'}
            </h2>
            <p className="mt-0.5 text-xs text-ink-muted">
              Identitas zat aktif dan konversi satuan multi-UOM
            </p>
          </div>
          <button
            type="button"
            disabled={isSubmitting} onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-control text-ink-soft hover:bg-hover hover:text-ink"
            aria-label="Tutup form obat"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Isi Form: 3 Bagian Dipisah Garis Tipis (Tanpa Kartu di Dalam Kartu) */}
        <form onSubmit={handleSubmitForm} className="flex min-h-0 flex-1 flex-col text-xs text-ink">
          <div className="min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain px-4 py-5 sm:px-6">
          {formError && (
            <div
              role="alert"
              className="rounded-control border border-danger-ink/30 bg-danger-soft p-3 text-xs text-danger-ink"
            >
              {formError}
            </div>
          )}

          {/* Bagian 1: Identitas */}
          <div className="space-y-4">
            <h3 className="text-sm font-semibold text-ink-soft">
              Identitas obat
            </h3>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="form-med-sku" className="block text-xs font-medium text-ink">
                  Kode SKU
                </label>
                <input
                  id="form-med-sku"
                  type="text"
                  required
                  value={sku}
                  onChange={(e) => setSku(e.target.value)}
                  placeholder="Contoh: AMX-500-GEN"
                  className="mt-1 h-10 w-full rounded-control border border-line-input bg-surface px-3 text-xs font-mono text-ink placeholder:text-ink-muted focus:border-action focus:ring-2 focus:ring-focus/30 focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="form-med-name" className="block text-xs font-medium text-ink">
                  Nama dagang obat
                </label>
                <input
                  id="form-med-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Contoh: Amoxicillin Trihydrate 500 mg"
                  className="mt-1 h-10 w-full rounded-control border border-line-input bg-surface px-3 text-xs font-semibold text-ink placeholder:text-ink-muted focus:border-action focus:ring-2 focus:ring-focus/30 focus:outline-none"
                />
              </div>
            </div>

            <KfaProductPicker
              key={initialMedicine?.id ?? 'new'}
              code={kfaCode}
              mode={kfaMode}
              medicineName={name}
              disabled={isSubmitting}
              onChoose={(product, mode) => {
                setKfaCode(product.code);
                setKfaMode(mode);
                if (!name.trim()) setName(product.name);
              }}
              onRemove={() => { setKfaCode(null); setKfaMode(null); }}
            />

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label htmlFor="form-med-cat" className="block text-xs font-medium text-ink">
                  Kategori
                </label>
                <select
                  id="form-med-cat"
                  required
                  value={categoryId}
                  onChange={(e) => setCategoryId(e.target.value)}
                  className="mt-1 h-10 w-full rounded-control border border-line-input bg-surface px-3 text-xs text-ink focus:border-action focus:ring-2 focus:ring-focus/30 focus:outline-none"
                >
                  <option value="">Pilih kategori...</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                {(onCreateCategory || (onUpdateCategory && categoryId)) && (
                  <details className="mt-2">
                    <summary className="w-fit cursor-pointer font-semibold text-action underline underline-offset-2 focus-visible:outline-focus">
                      Tambah atau ubah kategori
                    </summary>
                    <div className="mt-2 space-y-2">
                      <label htmlFor="form-med-category-name" className="block font-medium text-ink">Nama kategori</label>
                      <input id="form-med-category-name" value={categoryName} onChange={(e) => setCategoryName(e.target.value)} placeholder="Contoh: Obat bebas" className="h-10 w-full rounded-control border border-line-input bg-surface px-3 text-sm text-ink placeholder:text-ink-muted focus:border-action focus:ring-2 focus:ring-focus/30 focus:outline-none" />
                      <div className="flex flex-wrap gap-2">
                        {onCreateCategory && <button type="button" disabled={creatingCategory || !categoryName.trim()} onClick={async () => { setCreatingCategory(true); try {const category = await onCreateCategory(categoryName.trim()); setCategoryId(category.id); setCategoryName(''); document.getElementById('form-med-cat')?.focus();} catch (error) {setFormError(error instanceof Error ? error.message : 'Kategori gagal disimpan. Periksa namanya lalu coba lagi.');} finally {setCreatingCategory(false);} }} className="min-h-9 rounded-control border border-line-input px-3 text-xs font-semibold hover:bg-hover">Tambah kategori</button>}
                        {onUpdateCategory && categoryId && <button type="button" disabled={creatingCategory || !categoryName.trim()} onClick={async () => {
                          setCreatingCategory(true);
                          try { await onUpdateCategory(categoryId, categoryName.trim()); setCategoryName(''); document.getElementById('form-med-cat')?.focus(); }
                          catch (error) {setFormError(error instanceof Error ? error.message : 'Kategori gagal diubah. Periksa nama lalu coba lagi.');}
                          finally {setCreatingCategory(false);}
                        }} className="min-h-9 rounded-control border border-line-input px-3 text-xs font-semibold hover:bg-hover">Ubah kategori terpilih</button>}
                      </div>
                    </div>
                  </details>
                )}
              </div>

              <div>
                <label htmlFor="form-med-active" className="block text-xs font-medium text-ink">
                  Zat aktif
                </label>
                <input
                  id="form-med-active"
                  type="text"
                  required
                  value={activeIngredient}
                  onChange={(e) => setActiveIngredient(e.target.value)}
                  placeholder="Contoh: Amoxicillin"
                  className="mt-1 h-10 w-full rounded-control border border-line-input bg-surface px-3 text-xs text-ink placeholder:text-ink-muted focus:border-action focus:ring-2 focus:ring-focus/30 focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="form-med-class" className="block text-xs font-medium text-ink">
                  Golongan obat
                </label>
                <select
                  id="form-med-class"
                  value={classification}
                  onChange={(e) => setClassification(e.target.value as DrugClassification)}
                  className="mt-1 h-10 w-full rounded-control border border-line-input bg-surface px-3 text-xs text-ink focus:border-action focus:ring-2 focus:ring-focus/30 focus:outline-none"
                >
                  {DRUG_CLASS_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="form-med-base" className="block text-xs font-medium text-ink">
                  Satuan terkecil (dasar)
                </label>
                <input
                  id="form-med-base"
                  type="text"
                  required
                  disabled={Boolean(initialMedicine)} value={baseUnit}
                  onChange={(e) => setBaseUnit(e.target.value)}
                  placeholder="Contoh: Tablet, Kapsul, Botol"
                  className="mt-1 h-10 w-full rounded-control border border-line-input bg-surface px-3 text-xs text-ink placeholder:text-ink-muted focus:border-action focus:ring-2 focus:ring-focus/30 focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="form-med-min" className="block text-xs font-medium text-ink">
                  Batas stok minimum (ROP)
                </label>
                <input
                  id="form-med-min"
                  type="number"
                  min={0}
                  required
                  value={minStockBaseUnit}
                  onChange={(e) => setMinStockBaseUnit(Number(e.target.value))}
                  className="mt-1 h-10 w-full rounded-control border border-line-input bg-surface px-3 text-xs font-mono text-ink text-right placeholder:text-ink-muted focus:border-action focus:ring-2 focus:ring-focus/30 focus:outline-none"
                />
              </div>
            </div>
          </div>

          <hr className="border-t border-line" />

          {/* Bagian 2: Satuan dan Harga Multi-UOM */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-ink-soft">
                  Satuan dan harga jual
                </h3>
                <p className="text-[11px] text-ink-muted">
                  Konversi satuan dasar ke kemasan Strip, Box, atau Botol beserta harga Reguler dan Mitra
                </p>
              </div>
              <button
                type="button"
                onClick={handleAddUomRow}
                className="flex h-9 items-center gap-1 rounded-control border border-line-input bg-selected px-3 text-xs font-semibold text-ink hover:bg-hover"
              >
                <Plus className="h-3.5 w-3.5 text-action" />
                <span>Tambah kemasan</span>
              </button>
            </div>

            <div className="hidden overflow-x-auto rounded-control border border-line sm:block">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-line bg-sunken text-xs text-ink-soft">
                  <tr>
                    <th scope="col" className="px-3 py-2 font-semibold">Nama kemasan</th>
                    <th scope="col" className="px-3 py-2 text-right font-semibold">Pengali ke dasar</th>
                    <th scope="col" className="px-3 py-2 text-right font-semibold">Harga reguler</th>
                    <th scope="col" className="px-3 py-2 text-right font-semibold">Harga mitra</th>
                    <th scope="col" className="w-10 px-2 py-2 text-center"><span className="sr-only">Aksi kemasan</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line bg-surface">
                  {uomRows.map((uom, idx) => (
                    <tr key={idx} className="hover:bg-hover">
                      <td className="p-2">
                        <input
                          type="text"
                          required
                          aria-label={`Nama kemasan baris ${idx + 1}`}
                          value={uom.unitName}
                          onChange={(e) => handleUpdateUomRow(idx, 'unitName', e.target.value)}
                          placeholder="Misal: Strip"
                          className="h-9 w-full rounded-control border border-line-input bg-surface px-2 text-xs text-ink focus:border-action focus:outline-none"
                        />
                      </td>

                      <td className="p-2">
                        <input
                          type="number"
                          min={1}
                          required
                          aria-label={`Pengali ke satuan dasar baris ${idx + 1}`}
                          value={uom.multiplierToBase}
                          onChange={(e) =>
                            handleUpdateUomRow(idx, 'multiplierToBase', Number(e.target.value))
                          }
                          className="h-9 w-20 rounded-control border border-line-input bg-surface px-2 text-right tabular-nums text-xs text-ink focus:border-action focus:outline-none"
                        />
                      </td>

                      <td className="p-2">
                        <input
                          type="number"
                          min={0}
                          required
                          aria-label={`Harga reguler baris ${idx + 1}`}
                          value={uom.sellingPriceRegular}
                          onChange={(e) =>
                            handleUpdateUomRow(idx, 'sellingPriceRegular', Number(e.target.value))
                          }
                          className="h-9 w-28 rounded-control border border-line-input bg-surface px-2 text-right tabular-nums text-xs text-ink focus:border-action focus:outline-none"
                        />
                      </td>

                      <td className="p-2">
                        <input
                          type="number"
                          min={0}
                          required
                          aria-label={`Harga mitra baris ${idx + 1}`}
                          value={uom.sellingPricePartner}
                          onChange={(e) =>
                            handleUpdateUomRow(idx, 'sellingPricePartner', Number(e.target.value))
                          }
                          className="h-9 w-28 rounded-control border border-line-input bg-surface px-2 text-right tabular-nums text-xs text-ink focus:border-action focus:outline-none"
                        />
                      </td>

                      <td className="p-2 text-center">
                        <button
                          type="button"
                          onClick={() => handleRemoveUomRow(idx)}
                          className="flex h-8 w-8 items-center justify-center rounded-control text-ink-muted hover:bg-danger-soft hover:text-danger-ink"
                          title="Hapus kemasan"
                          aria-label="Hapus kemasan"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="divide-y divide-line sm:hidden">
              {uomRows.map((uom, idx) => (
                <div key={idx} className="min-w-0 space-y-3 py-3 first:pt-0 last:pb-0">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-ink">Kemasan {idx + 1}</span>
                    <button
                      type="button"
                      disabled={uomRows.length <= 1}
                      onClick={() => handleRemoveUomRow(idx)}
                      className="flex h-10 w-10 items-center justify-center rounded-control text-ink-muted hover:bg-danger-soft hover:text-danger-ink disabled:text-ink-muted"
                      title={uomRows.length <= 1 ? 'Obat harus memiliki satu satuan' : 'Hapus kemasan'}
                      aria-label={`Hapus kemasan ${idx + 1}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                  <label className="block space-y-1">
                    <span className="block text-ink-soft">Nama kemasan</span>
                    <input
                      type="text"
                      required
                      value={uom.unitName}
                      onChange={(e) => handleUpdateUomRow(idx, 'unitName', e.target.value)}
                      placeholder="Misal: Strip"
                      className="h-10 w-full min-w-0 rounded-control border border-line-input bg-surface px-3 text-sm text-ink focus:border-action focus:outline-none"
                    />
                  </label>
                  <div className="grid grid-cols-2 gap-3">
                    <label className="block space-y-1">
                      <span className="block text-ink-soft">Pengali ke dasar</span>
                      <input
                        type="number"
                        min={1}
                        required
                        value={uom.multiplierToBase}
                        onChange={(e) => handleUpdateUomRow(idx, 'multiplierToBase', Number(e.target.value))}
                        className="h-10 w-full min-w-0 rounded-control border border-line-input bg-surface px-3 text-right tabular-nums text-sm text-ink focus:border-action focus:outline-none"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="block text-ink-soft">Harga reguler</span>
                      <input
                        type="number"
                        min={0}
                        required
                        value={uom.sellingPriceRegular}
                        onChange={(e) => handleUpdateUomRow(idx, 'sellingPriceRegular', Number(e.target.value))}
                        className="h-10 w-full min-w-0 rounded-control border border-line-input bg-surface px-3 text-right tabular-nums text-sm text-ink focus:border-action focus:outline-none"
                      />
                    </label>
                    <label className="col-span-2 block space-y-1">
                      <span className="block text-ink-soft">Harga mitra</span>
                      <input
                        type="number"
                        min={0}
                        required
                        value={uom.sellingPricePartner}
                        onChange={(e) => handleUpdateUomRow(idx, 'sellingPricePartner', Number(e.target.value))}
                        className="h-10 w-full min-w-0 rounded-control border border-line-input bg-surface px-3 text-right tabular-nums text-sm text-ink focus:border-action focus:outline-none"
                      />
                    </label>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <hr className="border-t border-line" />

          {/* Bagian 3: Keterangan Berkas Gambar */}
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-ink-soft">
              Foto kemasan obat
            </h3>
            <p className="text-xs text-ink-muted">
              Foto kemasan bisa diunggah lewat laci inspeksi setelah obat tersimpan.
            </p>
          </div>

          </div>

          <div className="flex shrink-0 items-center justify-end gap-3 border-t border-line bg-surface px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:px-6 sm:py-4">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={onClose}
              className="flex h-10 items-center justify-center rounded-control border border-line-input bg-surface px-4 text-xs font-semibold text-ink hover:bg-hover active:bg-selected"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="flex h-10 items-center justify-center rounded-control bg-action px-5 text-xs font-semibold text-nav-ink transition-colors hover:bg-action-hover active:bg-action-press disabled:opacity-50"
            >
              {isSubmitting ? 'Menyimpan...' : isEditing ? 'Simpan perubahan' : 'Simpan obat'}
            </button>
          </div>
        </form>
      </div>
    </AccessibleDialog>
  );
}

export default MedicineFormModal;
