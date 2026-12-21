import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Link2, Search } from 'lucide-react';
import { API_ROUTES, type KfaProductDto, type KfaSearchResponseDto } from '@shared/api-contracts';
import { apiRequest } from '@/lib/api-client';

interface KfaProductPickerProps {
  code: string | null;
  mode: 'fixture' | 'sandbox' | null;
  medicineName: string;
  disabled: boolean;
  onChoose: (product: KfaProductDto, mode: 'fixture' | 'sandbox') => void;
  onRemove: () => void;
}

type SearchState =
  | { kind: 'idle' | 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'results'; response: KfaSearchResponseDto };

const buttonStyle =
  'inline-flex min-h-10 items-center justify-center gap-2 rounded-control border border-line-input px-3 text-xs font-semibold text-action hover:bg-hover focus-visible:outline-focus disabled:opacity-50';

export function KfaProductPicker({ code, mode, medicineName, disabled, onChoose, onRemove }: KfaProductPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [state, setState] = useState<SearchState>({ kind: 'idle' });
  const request = useRef<AbortController | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLUListElement>(null);

  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => { if (open) input.current?.focus(); }, [open]);

  function close() {
    request.current?.abort();
    setOpen(false);
    setState({ kind: 'idle' });
    trigger.current?.focus();
  }

  async function search(page = 1) {
    const term = query.trim();
    if (disabled || term.length < 2) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setState({ kind: 'loading' });

    try {
      const response = await apiRequest<KfaSearchResponseDto>(API_ROUTES.KFA.PRODUCTS, {
        params: { q: term, page },
        signal: controller.signal,
      });
      if (!controller.signal.aborted) setState({ kind: 'results', response });
    } catch (error) {
      if (!controller.signal.aborted) {
        setState({
          kind: 'error',
          message: error instanceof Error
            ? error.message
            : 'Pencarian KFA gagal. Coba lagi atau lanjutkan pengisian manual.',
        });
      }
    }
  }

  function moveFocus(event: KeyboardEvent<HTMLElement>) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const buttons = Array.from(results.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []);
    if (buttons.length === 0) return;
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    event.preventDefault();
    const next = current + (event.key === 'ArrowDown' ? 1 : -1);
    if (next < 0) input.current?.focus();
    else buttons[Math.min(next, buttons.length - 1)]?.focus();
  }

  const response = state.kind === 'results' ? state.response : null;
  return (
    <section aria-labelledby="medicine-kfa-title" className="space-y-3 border-y border-line py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h4 id="medicine-kfa-title" className="font-semibold text-ink">Referensi produk KFA</h4>
          <p className="mt-1 flex items-center gap-1.5 text-ink-soft" aria-live="polite">
            {code ? <><Link2 aria-hidden="true" className="size-4" /> <span>Kode KFA <span className="font-mono">{code}</span>{mode === 'fixture' ? ' · Data simulasi lokal' : mode === 'sandbox' ? ' · Sandbox Kemenkes' : ''}</span></> : 'Opsional. Cocokkan obat dengan katalog Kemenkes.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" ref={trigger} className={buttonStyle} aria-expanded={open} aria-controls="medicine-kfa-search" disabled={disabled}
            onClick={() => {
              if (open) close();
              else {
                setQuery(medicineName.slice(0, 100));
                setOpen(true);
              }
            }}>
            <Search aria-hidden="true" className="size-4" />
            {open ? 'Tutup pencarian' : code ? 'Ganti produk KFA' : 'Cari dari KFA'}
          </button>
          {code && <button type="button" className={buttonStyle} disabled={disabled} onClick={onRemove}>Lepas kode</button>}
        </div>
      </div>

      <div id="medicine-kfa-search" hidden={!open} onKeyDown={moveFocus} className="space-y-3">
        <div>
          <label htmlFor="medicine-kfa-query" className="mb-1 block font-medium text-ink">Nama obat di katalog KFA</label>
          <div className="flex gap-2">
            <input id="medicine-kfa-query" ref={input} type="search" maxLength={100} autoComplete="off"
              value={query} readOnly={disabled}
              onChange={(event) => {
                request.current?.abort();
                setQuery(event.target.value);
                setState({ kind: 'idle' });
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void search();
                }
              }}
              className="h-10 min-w-0 flex-1 rounded-control border border-line-input bg-surface px-3 text-sm text-ink focus:border-action focus:ring-2 focus:ring-focus/30 focus:outline-none"
            />
            <button type="button" className={buttonStyle} disabled={disabled || query.trim().length < 2 || state.kind === 'loading'} onClick={() => void search()}>Cari obat</button>
          </div>
        </div>

        <div role="status" className="text-ink-soft">
          {state.kind === 'loading' && 'Mencari produk KFA…'}
          {response?.mode === 'fixture' && <span className="mr-2 font-semibold">Data simulasi lokal.</span>}
          {response?.mode === 'sandbox' && <span className="mr-2 font-semibold">Sandbox Kemenkes.</span>}
          {response && (response.items.length ? `${response.items.length} hasil di halaman ${response.page}.` : 'Produk tidak ditemukan. Coba nama yang lebih pendek.')}
        </div>
        {state.kind === 'error' && <p role="alert" className="text-danger-ink">{state.message}</p>}

        {response && response.items.length > 0 && (
          <ul ref={results} className="max-h-64 divide-y divide-line overflow-y-auto overscroll-contain rounded-control border border-line">
            {response.items.map((product) => (
              <li key={product.code} className="flex flex-col items-start justify-between gap-2 p-3 sm:flex-row sm:items-center">
                <div className="min-w-0">
                  <p className="break-words text-sm font-semibold text-ink">{product.name}</p>
                  <p className="mt-0.5 text-ink-soft">
                    {[product.tradeName && product.tradeName !== product.name ? product.tradeName : null, product.strength, product.dosageForm, product.manufacturer].filter(Boolean).join(' · ')}
                  </p>
                  <p className="mt-1 text-ink-soft">
                    KFA <span className="font-mono">{product.code}</span>
                    {product.registrationNumber && <> · NIE <span className="font-mono">{product.registrationNumber}</span></>}
                  </p>
                </div>
                <button type="button" className={`${buttonStyle} shrink-0`} disabled={disabled}
                  aria-label={`Gunakan ${product.name}, KFA ${product.code}`}
                  onClick={() => { onChoose(product, response.mode); close(); }}>
                  Gunakan produk ini
                </button>
              </li>
            ))}
          </ul>
        )}

        {response && (response.page > 1 || response.hasMore) && (
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={buttonStyle} disabled={disabled || response.page === 1} onClick={() => { input.current?.focus(); void search(response.page - 1); }}>Halaman sebelumnya</button>
            <button type="button" className={buttonStyle} disabled={disabled || !response.hasMore} onClick={() => { input.current?.focus(); void search(response.page + 1); }}>Halaman berikutnya</button>
          </div>
        )}
      </div>
    </section>
  );
}
