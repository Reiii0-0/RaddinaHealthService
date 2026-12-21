import { useState } from 'react';
import type { FefoItemPreviewDto } from '@shared/api-contracts';
import { Check, Minus, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { formatNumberId, formatRupiah } from '@/lib/formatters';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { ConfirmModal } from '@/components/shared/ConfirmModal';
import { FefoBatchStrip } from '@/components/pos/FefoBatchStrip';
import { usePosCartStore } from '@/stores/pos-cart.store';

interface CartTableProps {
  verifiedItems: FefoItemPreviewDto[];
  quotePending: boolean;
  onReviewSubstitute: (medicineId: string, alternativeId: string) => void;
}

export function CartTable({ verifiedItems, quotePending, onReviewSubstitute }: CartTableProps) {
  const [isConfirmClearOpen, setIsConfirmClearOpen] = useState(false);
  const {
    items,
    selectedIndex,
    pricingTier,
    setSelectedIndex,
    updateItemQty,
    setItemUom,
    cycleItemUom,
    removeItem,
    clearCart,
  } = usePosCartStore();

  return (
    <section className="rhs-pos-cart rounded-panel border border-line bg-surface" aria-labelledby="pos-cart-heading">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3 sm:px-5">
        <h2 id="pos-cart-heading" className="text-lg font-semibold text-ink">Keranjang</h2>
        {items.length > 0 && (
          <button
            type="button"
            onClick={() => setIsConfirmClearOpen(true)}
            className="pos-instant inline-flex min-h-10 items-center gap-2 rounded-control px-2 text-sm font-semibold text-danger-ink hover:bg-danger-soft"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            Kosongkan keranjang
          </button>
        )}
      </header>

      {items.length === 0 ? (
        <div className="px-4 py-9 sm:px-5 sm:py-12">
          <p className="text-base font-semibold text-ink">Keranjang masih kosong</p>
          <p className="mt-1 max-w-[46ch] text-sm text-ink-soft">
            Pilih obat dari hasil pencarian untuk menambahkannya ke keranjang.
          </p>
        </div>
      ) : (
        <>
          <div className="rhs-pos-cart-columns rhs-pos-cart-legend border-b border-line bg-sunken px-4 py-2 text-xs font-semibold text-ink-soft" aria-hidden="true">
            <span>Obat dan zat aktif</span>
            <span>Satuan</span>
            <span>Jumlah</span>
            <span className="text-right">Subtotal</span>
            <span />
          </div>
          <ul className="divide-y divide-line">
            {items.map((item, index) => {
              const selected = selectedIndex === index;
              const preview = verifiedItems.find(
                (entry) => entry.medicineId === item.medicineId && entry.uomUnitName === item.uomUnitName,
              );
              const shortage = preview && !preview.isSufficient ? preview : undefined;
              const shortageId = shortage ? `pos-shortage-${item.medicineId}` : undefined;
              const unitPrice =
                preview?.unitSellingPrice ??
                (pricingTier === 'PARTNER' ? item.sellingPricePartner : item.sellingPriceRegular);

              return (
                <li key={item.medicineId} className={selected ? 'bg-selected' : undefined}>
                  <div className="rhs-pos-cart-columns px-4 py-3">
                    <button
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setSelectedIndex(index)}
                      className="rhs-pos-cart-medicine pos-instant min-h-11 min-w-0 rounded-control text-left"
                    >
                      <span className="flex items-start gap-1.5 text-sm font-semibold text-ink">
                        {selected && <Check aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-action" />}
                        <span className="[overflow-wrap:anywhere]">{item.name}</span>
                      </span>
                      <span className="mt-0.5 block text-xs text-ink-soft [overflow-wrap:anywhere]">
                        {item.activeIngredient}
                      </span>
                      <span className="mt-1 block">
                        <StatusBadge kind="drug" classification={item.classification} compact />
                      </span>
                    </button>

                    <div className="rhs-pos-cart-uom min-w-0">
                      <label htmlFor={`pos-uom-${item.medicineId}`} className="rhs-pos-cart-field mb-1 block text-xs font-medium text-ink-soft">
                        Satuan<span className="sr-only"> untuk {item.name}</span>
                      </label>
                      <div className="flex gap-1">
                        <select
                          id={`pos-uom-${item.medicineId}`}
                          aria-describedby={item.multiplierToBase > 1 ? `pos-conversion-${item.medicineId}` : undefined}
                          value={item.uomUnitName}
                          onFocus={() => setSelectedIndex(index)}
                          onChange={(event) => setItemUom(index, event.target.value)}
                          className="h-11 min-w-0 flex-1 rounded-control border border-line-input bg-surface pl-2 text-sm text-ink"
                        >
                          {item.uomConversions.map((unit) => (
                            <option key={unit.unitName} value={unit.unitName}>
                              {unit.unitName}
                            </option>
                          ))}
                        </select>
                        {item.uomConversions.length > 1 && (
                          <button
                            type="button"
                            onFocus={() => setSelectedIndex(index)}
                            onClick={() => cycleItemUom(index)}
                            aria-label={`Ganti satuan ${item.name}`}
                            className="pos-instant flex h-11 w-9 shrink-0 items-center justify-center rounded-control border border-line-input bg-surface text-ink-soft hover:bg-hover"
                          >
                            <RefreshCw className="h-4 w-4" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                      {item.multiplierToBase > 1 && (
                        <p id={`pos-conversion-${item.medicineId}`} className="mt-1 text-xs leading-snug tabular-nums text-ink-soft">
                          1 {item.uomUnitName} = {formatNumberId(item.multiplierToBase)} {item.baseUnit}
                        </p>
                      )}
                    </div>

                    <div className="rhs-pos-cart-quantity min-w-0">
                      <label htmlFor={`pos-qty-${item.medicineId}`} className="rhs-pos-cart-field mb-1 block text-xs font-medium text-ink-soft">
                        Jumlah<span className="sr-only"> {item.name}</span>
                      </label>
                      <div className="flex h-11 items-center rounded-control border border-line-input bg-surface">
                        <button
                          type="button"
                          aria-label={`Kurangi ${item.name}`}
                          onFocus={() => setSelectedIndex(index)}
                          onClick={() => updateItemQty(index, item.qtyInUom - 1)}
                          className="pos-instant flex h-full w-8 shrink-0 items-center justify-center rounded-l-control text-ink hover:bg-hover"
                        >
                          <Minus className="h-4 w-4" aria-hidden="true" />
                        </button>
                        <input
                          id={`pos-qty-${item.medicineId}`}
                          type="number"
                          min="1"
                          step="1"
                          inputMode="numeric"
                          aria-describedby={shortageId}
                          value={item.qtyInUom}
                          onFocus={() => setSelectedIndex(index)}
                          onChange={(event) => {
                            const value = Number.parseInt(event.target.value, 10);
                            if (!Number.isNaN(value)) updateItemQty(index, value);
                          }}
                          className="rhs-pos-quantity-input h-full min-w-0 flex-1 bg-transparent text-center text-sm font-semibold tabular-nums text-ink"
                        />
                        <button
                          type="button"
                          aria-label={`Tambah ${item.name}`}
                          onFocus={() => setSelectedIndex(index)}
                          onClick={() => updateItemQty(index, item.qtyInUom + 1)}
                          className="pos-instant flex h-full w-8 shrink-0 items-center justify-center rounded-r-control text-ink hover:bg-hover"
                        >
                          <Plus className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    </div>

                    <div className="rhs-pos-cart-price min-w-0 text-right [overflow-wrap:anywhere]">
                      <span className="rhs-pos-cart-field sr-only">Subtotal</span>
                      <strong className="block text-base font-semibold tabular-nums text-ink">
                        {formatRupiah(preview?.subtotal ?? unitPrice * item.qtyInUom)}
                      </strong>
                      <span className="block text-xs tabular-nums text-ink-soft">
                        {formatRupiah(unitPrice)} / {item.uomUnitName}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => removeItem(index)}
                      aria-label={`Hapus ${item.name}`}
                      className="rhs-pos-cart-remove pos-instant flex h-11 w-11 shrink-0 items-center justify-center rounded-control text-ink-soft hover:bg-danger-soft hover:text-danger-ink"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>

                  {shortage && (
                    <div className="mx-4 mb-3 space-y-2 rounded-control bg-danger-soft px-3 py-2 text-sm text-danger-ink">
                      <p id={shortageId} role="alert">
                        <span className="font-semibold">
                          Stok kurang {formatNumberId(shortage.shortageBaseQty)} {item.baseUnit}.
                        </span>{' '}
                        Kurangi jumlah{shortage.substitutes.length > 0 ? ' atau tinjau pengganti bersama apoteker.' : '.'}
                      </p>
                      {shortage.substitutes.length > 0 && (
                        <div className="flex flex-wrap gap-2">
                          {shortage.substitutes.map((alternative) => (
                            <button
                              key={alternative.medicineId}
                              type="button"
                              onClick={() => onReviewSubstitute(item.medicineId, alternative.medicineId)}
                              className="min-h-11 rounded-control border border-line-input bg-surface px-3 py-2 text-xs font-semibold text-ink hover:bg-hover"
                            >
                              Tinjau {alternative.name}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {selected && (
                    <div className="border-t border-line bg-surface px-4 py-3">
                      <p className="mb-2 text-sm font-semibold text-ink">Alokasi FEFO</p>
                      {quotePending ? (
                        <p className="text-sm text-ink-soft">Memeriksa lot yang tersedia…</p>
                      ) : (
                        <FefoBatchStrip itemPreview={preview} baseUnit={item.baseUnit} />
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}

      <ConfirmModal
        isOpen={isConfirmClearOpen}
        title="Kosongkan keranjang?"
        description="Semua obat akan dihapus dari transaksi ini."
        confirmLabel="Kosongkan keranjang"
        cancelLabel="Pertahankan keranjang"
        variant="danger"
        onCancel={() => setIsConfirmClearOpen(false)}
        onConfirm={() => {
          clearCart();
          setIsConfirmClearOpen(false);
        }}
      />
    </section>
  );
}

export default CartTable;
