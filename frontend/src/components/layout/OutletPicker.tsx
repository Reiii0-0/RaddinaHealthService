import { useState, type FormEvent } from 'react';
import type { OutletListDto } from '@shared/api-contracts';
import { ArrowLeft, LogOut } from 'lucide-react';
import { RaddinaMark } from '@/components/shared/RaddinaMark';

type Outlet = OutletListDto['outlets'][number];

interface OutletPickerProps {
  userName: string;
  outlets: Outlet[];
  selectedOutletId: string | null;
  currentOutletId: string | null;
  currentOutletName: string | null;
  cartItemCount: number;
  error: string;
  notice: string;
  creating: boolean;
  onSelectOutlet: (id: string) => void;
  onContinue: () => void;
  onCreateOutlet: (name: string) => Promise<boolean>;
  onReturnToWorkspace: () => void;
  onSignOut: () => void | Promise<void>;
}

const fieldStyle = 'min-h-11 w-full rounded-control border border-line-input bg-surface px-3 py-2 text-sm text-ink';
const secondaryButtonStyle = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-control border border-line-input bg-surface px-3 text-sm font-semibold text-ink hover:bg-hover';
const primaryButtonStyle = 'inline-flex min-h-11 w-full items-center justify-center rounded-control bg-action px-4 py-2 text-sm font-semibold text-nav-ink hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto';

export function OutletPicker({
  userName,
  outlets,
  selectedOutletId,
  currentOutletId,
  currentOutletName,
  cartItemCount,
  error,
  notice,
  creating,
  onSelectOutlet,
  onContinue,
  onCreateOutlet,
  onReturnToWorkspace,
  onSignOut,
}: OutletPickerProps) {
  const [name, setName] = useState('');
  const selectedOutlet = outlets.find(outlet => outlet.id === selectedOutletId);

  async function submitOutlet(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName || creating) return;
    if (await onCreateOutlet(trimmedName)) setName('');
  }

  return (
    <div className="min-h-dvh bg-canvas text-ink">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex min-h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <RaddinaMark className="h-9 w-auto" alt="Raddina Health Service" />
          <div className="flex flex-wrap items-center justify-end gap-2">
            {currentOutletName && (
              <button className={secondaryButtonStyle} type="button" onClick={onReturnToWorkspace}>
                <ArrowLeft aria-hidden="true" className="size-4" />
                Kembali ke ruang kerja
              </button>
            )}
            <button className={secondaryButtonStyle} type="button" onClick={onSignOut}>
              <LogOut aria-hidden="true" className="size-4" />
              Keluar
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto grid w-full max-w-6xl gap-10 px-4 py-8 sm:px-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:gap-12 lg:py-12">
        <section className="min-w-0">
          <header className="mb-7">
            <h1 className="text-[1.75rem] font-semibold leading-tight tracking-tight text-ink">Pilih apotek</h1>
            <p className="mt-2 max-w-[68ch] text-sm leading-relaxed text-ink-soft">
              Masuk sebagai <strong className="font-semibold text-ink">{userName}</strong>. Pilih apotek aktif untuk membuka ruang kerja.
            </p>
          </header>

          {error && <p className="mb-5 rounded-panel border border-danger bg-danger-soft px-4 py-3 text-sm leading-relaxed text-danger-ink" role="alert">{error}</p>}

          <fieldset className="min-w-0">
            <legend className="mb-2 text-base font-semibold text-ink">Apotek tersedia</legend>
            {outlets.length > 0 ? (
              <ol className="divide-y divide-line border-y border-line">
                {outlets.map(outlet => {
                  const isSelected = outlet.id === selectedOutletId;
                  const isCurrent = outlet.id === currentOutletId;
                  const isLockedByCart = cartItemCount > 0 && !isCurrent;
                  return (
                    <li key={outlet.id}>
                      <label className={`flex min-h-[68px] cursor-pointer items-center gap-3 px-3 py-3 ${isSelected ? 'bg-selected' : 'bg-surface hover:bg-hover'} ${isLockedByCart ? 'cursor-not-allowed opacity-65' : ''}`}>
                        <input
                          className="size-4 shrink-0 accent-action"
                          type="radio"
                          name="activeOutlet"
                          value={outlet.id}
                          checked={isSelected}
                          disabled={isLockedByCart}
                          onChange={() => onSelectOutlet(outlet.id)}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block break-words text-sm font-semibold text-ink">{outlet.name}</span>
                          <span className="mt-0.5 block text-xs leading-relaxed text-ink-soft">
                            {isCurrent ? 'Apotek aktif' : 'Terdaftar untuk akun ini'}
                          </span>
                        </span>
                        {isSelected && <span className="shrink-0 text-sm font-semibold text-action">Dipilih</span>}
                      </label>
                    </li>
                  );
                })}
              </ol>
            ) : (
              <p className="border-y border-line py-5 text-sm leading-relaxed text-ink-soft">
                Belum ada apotek terdaftar. Gunakan formulir untuk mendaftarkan apotek pertama.
              </p>
            )}
          </fieldset>

          {cartItemCount > 0 && (
            <p className="mt-4 text-sm leading-relaxed text-ink-soft">
              Keranjang POS berisi <strong className="font-semibold text-ink">{cartItemCount} barang</strong>. Pilihan apotek lain dikunci sampai keranjang ini diselesaikan agar barang tetap berada pada apotek asal.
            </p>
          )}

          <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
            <button className={primaryButtonStyle} type="button" disabled={!selectedOutlet} onClick={onContinue}>
              {selectedOutlet ? `Masuk ke ${selectedOutlet.name}` : 'Pilih apotek untuk melanjutkan'}
            </button>
            {currentOutletName && (
              <p className="text-sm text-ink-soft">Apotek aktif saat ini: <strong className="font-semibold text-ink">{currentOutletName}</strong></p>
            )}
          </div>
        </section>

        <section aria-labelledby="new-outlet-title" className="min-w-0 border-t border-line pt-6 lg:border-l lg:border-t-0 lg:pl-8 lg:pt-0">
          <h2 id="new-outlet-title" className="text-lg font-semibold text-ink">Daftarkan apotek baru</h2>
          <p className="mt-2 text-sm leading-relaxed text-ink-soft">Tambahkan lokasi apotek ke ruang kerja Anda.</p>
          <form className="mt-5 grid gap-3" onSubmit={submitOutlet}>
            <label className="grid gap-1.5 text-sm font-semibold text-ink" htmlFor="new-outlet-name">
              Nama apotek
              <input
                id="new-outlet-name"
                className={fieldStyle}
                type="text"
                name="name"
                autoComplete="organization"
                required
                maxLength={120}
                value={name}
                onChange={event => setName(event.currentTarget.value)}
                placeholder="Contoh: Apotek Raddina Cabang Timur"
              />
            </label>
            <p className="text-xs leading-relaxed text-ink-soft">Gunakan nama lokasi yang mudah dikenali. Maksimal 120 karakter.</p>
            <button className={primaryButtonStyle} type="submit" disabled={creating || !name.trim()}>
              {creating ? 'Mendaftarkan apotek…' : 'Daftarkan apotek'}
            </button>
          </form>
          {notice && <p className="mt-4 text-sm leading-relaxed text-action" role="status">{notice}</p>}
        </section>
      </main>
    </div>
  );
}
