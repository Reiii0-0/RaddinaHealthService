import { useEffect, useRef, useState, type FormEvent } from 'react';
import { FlaskConical, Search } from 'lucide-react';
import type { DispensingConfigDto, PrescriptionLookupDto } from '@shared/api-contracts';
import { ApiError } from '@/lib/api-client';
import { dispensingsApi } from '@/lib/dispensings-api';
import { useAuthStore } from '@/stores/auth.store';

const demoNumber = 'DEMO-RESEP-001';
const confirmationTime = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta',
  dateStyle: 'medium',
  timeStyle: 'short',
});
const primaryButton = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-control bg-action px-4 py-2 text-sm font-semibold text-nav-ink hover:bg-action-hover disabled:opacity-50';
const secondaryButton = 'inline-flex min-h-11 items-center justify-center rounded-control border border-line-input px-4 py-2 text-sm font-semibold hover:bg-hover disabled:opacity-50';

function problem(error: unknown, operation: 'config' | 'lookup' | 'confirm') {
  const code = error instanceof ApiError ? error.statusCode : 0;
  const action = operation === 'config' ? 'Status layanan belum terbaca'
    : operation === 'lookup' ? 'Resep belum dapat dibuka' : 'Status penyerahan belum dapat dipastikan';
  if (code === 403) return `${action}. Periksa izin akun dan masa berlaku SIPA bersama pemilik apotek.`;
  if (code === 400 && operation === 'lookup') return 'Nomor resep tidak diterima. Cocokkan nomor dengan dokumen resep lalu cari lagi.';
  if (code === 404) return 'Resep tidak ditemukan. Cocokkan nomor dengan dokumen resep lalu cari lagi.';
  if (code === 429) return `${action}. Batas permintaan tercapai. Tunggu sebentar, lalu coba lagi.`;
  if (operation === 'confirm') return `${action}. Cari kembali nomor resep yang sama untuk memeriksa hasilnya.`;
  return `${action}. Periksa koneksi atau konfigurasi layanan, lalu coba lagi.`;
}

export function PrescriptionsPage() {
  const sipaActive = useAuthStore((state) => state.user?.isSipaActive);
  const [config, setConfig] = useState<DispensingConfigDto | null>(null);
  const [configError, setConfigError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [number, setNumber] = useState('');
  const [prescription, setPrescription] = useState<PrescriptionLookupDto | null>(null);
  const [patientConfirmed, setPatientConfirmed] = useState(false);
  const [pending, setPending] = useState<'lookup' | 'confirm' | null>(null);
  const [error, setError] = useState('');
  const lookupController = useRef<AbortController | null>(null);
  const confirmationInFlight = useRef(false);
  const sessionEpoch = useAuthStore((state) => state.sessionEpoch);
  const lookupInput = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!sipaActive) return;
    const controller = new AbortController();
    dispensingsApi.config(controller.signal)
      .then((result) => { if (!controller.signal.aborted) setConfig(result); })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setConfigError(problem(failure, 'config'));
      });
    return () => {
      controller.abort();
      lookupController.current?.abort();
    };
  }, [refresh, sipaActive, sessionEpoch]);

  function changeNumber(value: string) {
    lookupController.current?.abort();
    setNumber(value);
    setPrescription(null);
    setPatientConfirmed(false);
    setError('');
    setPending(null);
  }

  async function lookup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!number.trim() || confirmationInFlight.current || lookupController.current) return;
    const controller = new AbortController();
    lookupController.current = controller;
    setPrescription(null);
    setPatientConfirmed(false);
    setPending('lookup');
    setError('');
    try {
      const result = await dispensingsApi.lookup(number.trim(), controller.signal);
      if (!controller.signal.aborted) setPrescription(result);
    } catch (failure) {
      if (!controller.signal.aborted) setError(problem(failure, 'lookup'));
    } finally {
      if (lookupController.current === controller) {
        lookupController.current = null;
        if (!controller.signal.aborted) setPending(null);
      }
    }
  }

  async function confirm() {
    if (!prescription || prescription.mode !== 'fixture' || prescription.confirmedAt ||
        !patientConfirmed || pending || confirmationInFlight.current) return;
    confirmationInFlight.current = true;
    setPending('confirm');
    setError('');
    try {
      const result = await dispensingsApi.confirm(prescription.number);
      if (useAuthStore.getState().sessionEpoch === sessionEpoch) setPrescription(result);
    } catch (failure) {
      if (useAuthStore.getState().sessionEpoch === sessionEpoch) {
        setError(problem(failure, 'confirm'));
        setPrescription(null);
        setPatientConfirmed(false);
      }
    } finally {
      confirmationInFlight.current = false;
      setPending(null);
    }
  }

  return (
    <div className="max-w-[880px] space-y-6">
      <header className="rhs-page-heading">
        <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Tebus resep</h1>
        <p className="mt-2 text-sm text-ink-soft">Cari nomor resep, lalu cocokkan identitas pasien dan daftar obat.</p>
        </div>
      </header>

      {!sipaActive ? (
        <p role="status" className="rounded-panel border border-line bg-surface p-5 text-sm">
          SIPA akun ini belum aktif. Minta pemilik apotek memperbarui data izin sebelum membuka resep.
        </p>
      ) : configError ? (
        <div className="space-y-3 rounded-panel border border-line bg-surface p-5">
          <p role="alert" className="text-sm">{configError}</p>
          <button type="button" className={secondaryButton} onClick={() => {
            setConfigError('');
            setRefresh((current) => current + 1);
          }}>Periksa status layanan</button>
        </div>
      ) : !config ? (
        <p role="status" className="text-sm text-ink-soft">Memeriksa layanan resep…</p>
      ) : config.mode === 'disabled' ? (
        <p role="status" className="rounded-panel border border-line bg-surface p-5 text-sm">
          Layanan resep belum diaktifkan. Hubungi pengelola sistem untuk menyiapkan akses sandbox.
        </p>
      ) : (
        <>
          <section aria-label="Lingkungan layanan" className="flex items-start gap-3 rounded-control bg-sunken px-4 py-4 text-sm sm:px-5">
            <FlaskConical aria-hidden="true" size={20} className="mt-0.5 shrink-0 text-action" />
            <div>
              <p className="font-semibold">{config.mode === 'fixture' ? 'Simulasi lokal' : 'Sandbox SATUSEHAT'}</p>
              <p className="mt-1 text-ink-soft">
                {config.mode === 'fixture'
                  ? 'Gunakan resep contoh. Simulasi mencatat hasil uji di Raddina tanpa mengurangi stok.'
                  : 'Pencarian resep uji tersedia. Pengiriman catatan penyerahan belum aktif.'}
              </p>
            </div>
          </section>

          <form onSubmit={lookup} className="space-y-3 rounded-panel border border-line bg-surface p-4 sm:p-5">
            <label htmlFor="prescription-number" className="block text-base font-semibold">
              {config.mode === 'fixture' ? 'Nomor resep uji' : 'Nomor resep nasional'}
            </label>
            <div className="grid gap-2 sm:grid-cols-[minmax(0,24rem)_auto] sm:justify-start">
              <input
                id="prescription-number"
                ref={lookupInput}
                value={number}
                onChange={(event) => changeNumber(event.currentTarget.value)}
                disabled={pending === 'confirm'}
                aria-describedby={config.mode === 'fixture' ? 'prescription-example' : undefined}
                autoComplete="off"
                maxLength={64}
                required
                className="min-h-11 w-full min-w-0 rounded-control border border-line-input bg-surface px-3 py-2 font-mono text-sm"
              />
              <button type="submit" className={`${primaryButton} justify-self-start`} disabled={!number.trim() || pending !== null}>
                <Search aria-hidden="true" size={16} />
                {pending === 'lookup' ? 'Mencari resep…' : 'Cari resep'}
              </button>
            </div>
            {config.mode === 'fixture' && (
              <div id="prescription-example" className="flex flex-wrap items-center gap-x-2 text-sm text-ink-soft">
                Contoh <code className="text-ink">{demoNumber}</code>
                <button type="button" disabled={pending === 'confirm'} className="min-h-11 rounded-control px-2 font-semibold text-action underline underline-offset-4 hover:bg-hover disabled:opacity-50" onClick={() => {
                  changeNumber(demoNumber);
                  lookupInput.current?.focus();
                }}>
                  Isi nomor contoh
                </button>
              </div>
            )}
          </form>

          {error && <p role="alert" className="rounded-control border border-danger bg-danger-soft p-3 text-sm text-danger-ink">{error}</p>}
          <p className="sr-only" role="status">
            {pending === 'lookup' ? 'Mencari resep.' : prescription ? `${prescription.items.length} item resep ditemukan.` : ''}
          </p>
          {prescription && (
            <section aria-labelledby="prescription-details" className="rounded-panel border border-line bg-surface">
              <header className="border-b border-line p-4 sm:px-5">
                <h2 id="prescription-details" className="text-lg font-semibold">Rincian resep</h2>
                <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
                  <div className="min-w-0"><dt className="text-ink-soft">Pasien</dt><dd className="wrap-anywhere font-semibold">{prescription.patientName}</dd></div>
                  <div className="min-w-0"><dt className="text-ink-soft">Fasilitas penerbit</dt><dd className="wrap-anywhere">{prescription.facilityName}</dd></div>
                </dl>
              </header>
              {prescription.items.length === 0 ? (
                <p className="px-4 py-4 text-sm text-ink-soft sm:px-5">Resep ini tidak memuat obat yang dapat ditampilkan.</p>
              ) : (
                <ul aria-label="Obat dalam resep" className="divide-y divide-line">
                  {prescription.items.map((item) => (
                    <li key={item.id} className="flex flex-wrap justify-between gap-x-5 gap-y-2 px-4 py-3 sm:px-5">
                      <div className="min-w-0 grow basis-56">
                        <p className="wrap-anywhere text-sm font-semibold">{item.name}</p>
                        <p className="wrap-anywhere text-xs text-ink-soft">
                          {item.kfaCode ? <>KFA <code>{item.kfaCode}</code></> : 'Kode KFA tidak tersedia'}
                        </p>
                      </div>
                      <div className="min-w-0 wrap-anywhere text-sm sm:text-right">
                        {item.quantity !== null && item.unit ? <><span className="font-mono">{item.quantity}</span> {item.unit}</> : 'Jumlah atau satuan belum lengkap'}
                        {item.alreadyRedeemed && (
                          <p className="text-xs font-semibold text-ink-soft">
                            {prescription.mode === 'fixture' ? 'Tercatat di simulasi' : 'Sudah ditebus'}
                          </p>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              {prescription.confirmedAt ? (
                <dl aria-live="polite" className="grid gap-3 border-t border-line p-4 text-sm sm:grid-cols-2 sm:px-5">
                  <div>
                    <dt className="text-ink-soft">Penyerahan</dt>
                    <dd className="font-semibold">Simulasi tercatat</dd>
                    <dd className="text-xs text-ink-soft"><time dateTime={prescription.confirmedAt}>{confirmationTime.format(new Date(prescription.confirmedAt))} WIB</time></dd>
                  </div>
                  <div><dt className="text-ink-soft">Pengiriman SATUSEHAT</dt><dd className="font-semibold">Tidak dikirim</dd></div>
                </dl>
              ) : prescription.mode === 'fixture' && prescription.items.length > 0 && prescription.items.every(
                (item) => !item.alreadyRedeemed && item.quantity !== null && item.quantity > 0 && item.unit,
              ) ? (
                <div className="space-y-3 border-t border-line p-4 sm:px-5">
                  <label className="flex min-h-11 items-center gap-3 text-sm">
                    <input type="checkbox" className="size-4 shrink-0 accent-action" checked={patientConfirmed} disabled={pending === 'confirm'} onChange={(event) => setPatientConfirmed(event.currentTarget.checked)} />
                    Identitas pasien uji dan daftar obat sudah saya cocokkan.
                  </label>
                  <button type="button" className={primaryButton} disabled={!patientConfirmed || pending !== null} onClick={confirm}>
                    {pending === 'confirm' ? 'Mencatat simulasi…' : 'Catat penyerahan simulasi'}
                  </button>
                </div>
              ) : (
                <p className="border-t border-line p-4 text-sm text-ink-soft sm:px-5">
                  {prescription.mode === 'sandbox'
                    ? 'Resep uji ini hanya dapat ditinjau. Penyerahan belum bisa dicatat dari sandbox.'
                    : 'Penyerahan tidak tersedia. Periksa jumlah, satuan, dan status tebus tiap item.'}
                </p>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}
