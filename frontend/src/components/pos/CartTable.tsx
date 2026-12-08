import React from 'react';
import type { FefoItemPreviewDto } from '@shared/api-contracts';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Minus,
  Plus,
  RefreshCw,
  ShoppingCart,
  Trash2,
} from 'lucide-react';
import { formatNumberId, formatRupiah } from '@/lib/formatters';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { ConfirmModal } from '@/components/shared/ConfirmModal';
import { FefoBatchStrip } from '@/components/pos/FefoBatchStrip';
import { type PosCartItem, usePosCartStore } from '@/stores/pos-cart.store';

export interface CartTableProps {
  verifiedItems?: FefoItemPreviewDto[];
  onRowSelect?: (index: number) => void;
  className?: string;
}

export function CartTable({ onRowSelect, verifiedItems = [], className = '' }: CartTableProps) {
  const [isConfirmClearOpen, setIsConfirmClearOpen] = React.useState(false);
  const [expandedLotKey, setExpandedLotKey] = React.useState<string | null>(null);
  const items = usePosCartStore((s) => s.items);
  const selectedIndex = usePosCartStore((s) => s.selectedIndex);
  const pricingTier = usePosCartStore((s) => s.pricingTier);

  const setSelectedIndex = usePosCartStore((s) => s.setSelectedIndex);
  const updateItemQty = usePosCartStore((s) => s.updateItemQty);
  const setItemUom = usePosCartStore((s) => s.setItemUom);
  const cycleItemUom = usePosCartStore((s) => s.cycleItemUom);
  const removeItem = usePosCartStore((s) => s.removeItem);
  const clearCart = usePosCartStore((s) => s.clearCart);

  const handleRowClick = (idx: number) => {
    setSelectedIndex(idx);
    if (onRowSelect) {
      onRowSelect(idx);
    }
  };

  if (items.length === 0) {
    return (
      <div
        className={`flex flex-col items-center justify-center rounded-panel border border-line bg-surface px-6 py-10 text-center ${className}`}
      >
        <div className="flex h-12 w-12 items-center justify-center rounded-full bg-selected text-action">
          <ShoppingCart className="h-5 w-5" strokeWidth={1.75} />
        </div>
        <p className="mt-3 text-sm font-semibold text-ink">Keranjang masih kosong</p>
        <p className="mt-1 max-w-sm text-xs leading-relaxed text-ink-soft">
          Ketik nama obat, zat aktif, atau SKU pada kolom pencarian di atas (atau tekan F1) untuk menambah baris transaksi.
        </p>
      </div>
    );
  }

  return (
    <div className={`overflow-hidden rounded-panel border border-line bg-surface ${className}`}>
      <div className="flex items-center justify-between border-b border-line bg-surface px-4 py-2.5">
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold text-ink">
            Daftar belanja ({items.length} baris)
          </span>
          {pricingTier === 'PARTNER' && (
            <span className="rounded-full border border-line-input bg-selected px-2 py-0.5 text-xs font-semibold text-ink">
              Harga mitra
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => setIsConfirmClearOpen(true)}
          className="pos-instant flex min-h-10 items-center gap-1 rounded-control px-2.5 py-1 text-xs font-semibold text-danger-ink hover:bg-danger-soft"
        >
          <Trash2 className="h-3.5 w-3.5" />
          <span>Kosongkan</span>
        </button>
      </div>

      {/* Baris keranjang ringkas satu alur untuk ponsel */}
      <div className="divide-y divide-line sm:hidden">
        {items.map((item, idx) => {
          const rowKey = `${item.medicineId}-${item.uomUnitName}`;
          const preview = verifiedItems.find(
            (entry) =>
              entry.medicineId === item.medicineId && entry.uomUnitName === item.uomUnitName,
          );
          const unitPrice =
            preview?.unitSellingPrice ??
            (pricingTier === 'PARTNER' ? item.sellingPricePartner : item.sellingPriceRegular);
          const isLotExpanded = expandedLotKey === rowKey;
          const lotCount = preview?.allocations.length ?? 0;

          return (
            <section
              key={rowKey}
              className={`space-y-2.5 p-3.5 ${selectedIndex === idx ? 'bg-selected' : 'bg-surface'}`}
              aria-label={`Baris ${idx + 1}: ${item.name}`}
            >
              <div className="flex items-start justify-between gap-2">
                <button
                  type="button"
                  aria-pressed={selectedIndex === idx}
                  onClick={() => handleRowClick(idx)}
                  className="min-w-0 flex-1 text-left"
                >
                  <span className="flex items-start gap-1.5 text-sm font-semibold text-ink">
                    {selectedIndex === idx && (
                      <Check aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-action" />
                    )}
                    <span className="break-words">{item.name}</span>
                  </span>
                  <span className="mt-0.5 block truncate text-xs text-ink-soft">
                    {item.activeIngredient}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => removeItem(idx)}
                  aria-label={`Hapus ${item.name}`}
                  className="pos-instant flex h-11 w-11 shrink-0 items-center justify-center rounded-control text-ink-soft hover:bg-danger-soft hover:text-danger-ink"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>

              <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-2.5">
                <label className="text-xs font-medium text-ink-soft">
                  Satuan
                  <select
                    value={item.uomUnitName}
                    onChange={(event) => setItemUom(idx, event.target.value)}
                    className="mt-1 h-11 w-full rounded-control border border-line-input bg-surface px-2 text-sm text-ink"
                  >
                    {item.uomConversions.map((uom) => (
                      <option key={uom.unitName} value={uom.unitName}>
                        {uom.unitName}
                      </option>
                    ))}
                  </select>
                </label>

                <div>
                  <label htmlFor={`mobile-cart-qty-${idx}`} className="text-xs font-medium text-ink-soft">
                    Jumlah
                  </label>
                  <div className="mt-1 flex h-11 items-center rounded-control border border-line-input bg-surface">
                    <button
                      type="button"
                      aria-label={`Kurangi ${item.name}`}
                      onClick={() => updateItemQty(idx, item.qtyInUom - 1)}
                      className="pos-instant flex h-full w-10 shrink-0 items-center justify-center text-ink hover:bg-hover"
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                    <input
                      id={`mobile-cart-qty-${idx}`}
                      type="number"
                      min="1"
                      step="1"
                      inputMode="numeric"
                      value={item.qtyInUom}
                      onChange={(event) => {
                        const value = Number.parseInt(event.target.value, 10);
                        if (!Number.isNaN(value)) updateItemQty(idx, value);
                      }}
                      className="h-full min-w-0 flex-1 bg-transparent text-center text-sm font-semibold tabular-nums text-ink"
                    />
                    <button
                      type="button"
                      aria-label={`Tambah ${item.name}`}
                      onClick={() => updateItemQty(idx, item.qtyInUom + 1)}
                      className="pos-instant flex h-full w-10 shrink-0 items-center justify-center text-ink hover:bg-hover"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="tabular-nums text-xs text-ink-soft">
                  {formatRupiah(unitPrice)} / {item.uomUnitName}
                </span>
                <strong className="whitespace-nowrap tabular-nums text-ink">
                  {formatRupiah(unitPrice * item.qtyInUom)}
                </strong>
              </div>

              {preview && !preview.isSufficient && (
                <p className="rounded-control bg-danger-soft px-2.5 py-1.5 text-xs font-semibold text-danger-ink">
                  Stok kurang {formatNumberId(preview.shortageBaseQty)} {item.baseUnit}
                </p>
              )}

              <div className="border-t border-line/70 pt-2">
                <button
                  type="button"
                  aria-expanded={isLotExpanded}
                  aria-controls={`mobile-lot-${idx}`}
                  onClick={() => {
                    handleRowClick(idx);
                    setExpandedLotKey(isLotExpanded ? null : rowKey);
                  }}
                  className="inline-flex min-h-9 items-center gap-1.5 text-xs font-semibold text-action hover:text-action-hover"
                >
                  {isLotExpanded ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {isLotExpanded
                      ? 'Tutup rincian lot'
                      : lotCount > 0
                        ? `Rincian lot (${lotCount} batch FEFO)`
                        : 'Rincian lot FEFO'}
                  </span>
                </button>
                {isLotExpanded && (
                  <div id={`mobile-lot-${idx}`} className="mt-2">
                    <FefoBatchStrip itemPreview={preview} baseUnit={item.baseUnit} compact />
                  </div>
                )}
              </div>
            </section>
          );
        })}
      </div>

      {/* Tabel Keranjang */}
      <div className="hidden overflow-x-auto sm:block">
        <table className="w-full border-collapse text-left text-sm text-ink">
          <thead>
            <tr className="border-b border-line bg-surface text-xs font-semibold text-ink-muted">
              <th className="py-2.5 pr-2 pl-4 w-12 text-center">No</th>
              <th className="py-2.5 pr-4 pl-2">Obat dan zat aktif</th>
              <th className="py-2.5 px-3 w-36">Satuan</th>
              <th className="py-2.5 px-3 w-32 text-center">Jumlah</th>
              <th className="py-2.5 px-3 w-28 text-right">Harga satuan</th>
              <th className="py-2.5 px-3 w-32 text-right">Subtotal</th>
              <th className="py-2.5 pr-4 pl-2 w-12 text-center">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {items.map((item: PosCartItem, idx: number) => {
              const isSelected = idx === selectedIndex;
              const verifiedPrice = verifiedItems.find((preview) => preview.medicineId === item.medicineId && preview.uomUnitName === item.uomUnitName)?.unitSellingPrice;
              const unitPrice = verifiedPrice ?? (pricingTier === 'PARTNER'
                  ? item.sellingPricePartner
                  : item.sellingPriceRegular);
              const lineSubtotal = unitPrice * item.qtyInUom;
              const conversions = item.uomConversions ?? [];

              return (
                <tr
                  key={`${item.medicineId}-${item.uomUnitName}`}
                  onClick={() => handleRowClick(idx)}
                  className={`pos-instant cursor-pointer transition-colors ${
                    isSelected
                      ? 'bg-selected'
                      : 'hover:bg-hover'
                  }`}
                >
                  {/* Nomor Baris */}
                  <td className="py-3 pr-2 pl-4 text-center">
                    <span className="tabular-nums text-xs text-ink-muted">
                      {idx + 1}
                    </span>
                  </td>

                  {/* Nama Obat & Zat Aktif */}
                  <td className="py-3 pr-4 pl-2 min-w-[200px]">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-ink">
                        {item.name}
                      </span>
                      <StatusBadge
                        kind="drug"
                        classification={item.classification}
                        compact
                      />
                    </div>
                    <div className="mt-0.5 text-xs text-ink-muted truncate max-w-[280px]">
                      {item.activeIngredient}
                    </div>
                  </td>

                  {/* Pemilih Satuan UOM */}
                  <td className="py-3 px-3">
                    <div className="flex items-center gap-1">
                      <select
                        value={item.uomUnitName}
                        onChange={(e) => setItemUom(idx, e.target.value)}
                        onClick={(e) => e.stopPropagation()}
                        aria-label={`Ubah satuan untuk ${item.name}`}
                        className="w-full rounded-control border border-line-input bg-surface py-1 pr-6 pl-2 text-xs text-ink focus:border-action focus:outline-none"
                      >
                        {conversions.map((u) => (
                          <option key={u.unitName} value={u.unitName}>
                            {u.unitName} (×{u.multiplierToBase})
                          </option>
                        ))}
                      </select>

                      {conversions.length > 1 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            cycleItemUom(idx);
                          }}
                          className="pos-instant flex h-7 w-7 items-center justify-center rounded-control border border-line-input bg-surface text-ink-soft hover:bg-hover"
                          title="Putar satuan [F4]"
                          aria-label="Putar satuan"
                        >
                          <RefreshCw className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  </td>

                  {/* Stepper Jumlah */}
                  <td className="py-3 px-3">
                    <div className="flex items-center justify-center gap-1">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          updateItemQty(idx, item.qtyInUom - 1);
                        }}
                        className="pos-instant flex h-7 w-7 items-center justify-center rounded-control border border-line-input bg-surface text-ink-soft hover:bg-hover"
                        aria-label="Kurangi jumlah"
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </button>

                      <input
                        type="number"
                        min="1"
                        value={item.qtyInUom}
                        onChange={(e) => {
                          const val = Number.parseInt(e.target.value, 10);
                          if (!Number.isNaN(val)) {
                            updateItemQty(idx, val);
                          }
                        }}
                        onClick={(e) => e.stopPropagation()}
                        className="tabular-nums h-7 w-12 rounded-control border border-line-input bg-surface text-center text-xs font-semibold text-ink focus:border-action focus:outline-none"
                        aria-label={`Jumlah ${item.name}`}
                      />

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          updateItemQty(idx, item.qtyInUom + 1);
                        }}
                        className="pos-instant flex h-7 w-7 items-center justify-center rounded-control border border-line-input bg-surface text-ink-soft hover:bg-hover"
                        aria-label="Tambah jumlah"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>

                  {/* Harga Satuan */}
                  <td className="py-3 px-3 text-right">
                    <div className="tabular-nums whitespace-nowrap text-ink-soft">
                      {formatRupiah(unitPrice)}
                    </div>
                  </td>

                  {/* Subtotal */}
                  <td className="py-3 px-3 text-right">
                    <div className="tabular-nums whitespace-nowrap font-semibold text-ink">
                      {formatRupiah(lineSubtotal)}
                    </div>
                  </td>

                  {/* Tombol Hapus */}
                  <td className="py-3 pr-4 pl-2 text-center">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        removeItem(idx);
                      }}
                      className="pos-instant rounded-control p-1 text-ink-muted hover:bg-danger-soft hover:text-danger"
                      title="Hapus baris"
                      aria-label="Hapus baris obat"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <ConfirmModal
        isOpen={isConfirmClearOpen}
        title="Kosongkan keranjang belanja"
        description={`Hapus semua ${items.length} baris obat dari keranjang? Daftar belanja akan dikosongkan dan perlu dipilih ulang bila ingin dilanjutkan.`}
        confirmLabel="Kosongkan keranjang"
        cancelLabel="Kembali"
        variant="danger"
        onConfirm={() => {
          clearCart();
          setIsConfirmClearOpen(false);
        }}
        onCancel={() => setIsConfirmClearOpen(false)}
      />
    </div>
  );
}

export default CartTable;
