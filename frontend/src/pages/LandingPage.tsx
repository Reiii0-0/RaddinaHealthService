import { useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Boxes,
  CalendarClock,
  ChartNoAxesCombined,
  Check,
  PackageCheck,
  Pill,
  ReceiptText,
  Truck,
} from 'lucide-react';
import { authApi } from '@/lib/api-client';
import './LandingPage.css';

type PreviewKind = 'cart' | 'fefo' | 'payment' | 'invoice' | 'defect' | 'order' | 'pareto' | 'staff' | 'stock';

interface PreviewRow {
  label: string;
  value: string;
  detail?: string;
  percent?: number;
}

interface PreviewData {
  title: string;
  tag: string;
  subtitle: string;
  rows: PreviewRow[];
  note?: string;
}

const previewData: Record<PreviewKind, PreviewData> = {
  cart: {
    title: 'Keranjang', tag: 'Kasir POS', subtitle: '2 item · 1 transaksi',
    rows: [
      { label: 'Sanmol 500 mg', value: 'Rp27.750', detail: '15 tablet' },
      { label: 'Amoxsan 500 mg', value: 'Rp18.000', detail: '1 strip' },
      { label: 'Total', value: 'Rp45.750' },
    ], note: 'Total diperiksa kembali sebelum pembayaran.',
  },
  fefo: {
    title: 'Alokasi batch FEFO', tag: '15 tablet', subtitle: 'Sanmol 500 mg · Urutan kedaluwarsa terdekat',
    rows: [
      { label: 'B2401', value: '10 tablet', detail: 'ED 12/2026 · Prioritas' },
      { label: 'B2409', value: '5 tablet', detail: 'ED 05/2027' },
    ], note: 'Batch paling dekat kedaluwarsa didahulukan.',
  },
  payment: {
    title: 'Ringkasan penjualan', tag: '2 item', subtitle: 'Rp45.750',
    rows: [
      { label: 'Dibayar', value: 'Rp50.000' },
      { label: 'Kembalian', value: 'Rp4.250' },
    ], note: 'Simulasi perhitungan. Tidak ada transaksi nyata.',
  },
  invoice: {
    title: 'Faktur PBF', tag: 'Batch B2401', subtitle: 'Penerimaan barang',
    rows: [
      { label: 'Saldo awal', value: '80 tablet' },
      { label: 'Barang masuk', value: '+12 tablet' },
      { label: 'Saldo akhir', value: '92 tablet' },
    ], note: 'Saldo batch dan kartu stok dicocokkan.',
  },
  defect: {
    title: 'Stok perlu dipesan', tag: 'Defekta', subtitle: 'Stok / batas pesan ulang',
    rows: [
      { label: 'Amoxsan 500 mg', value: '12 / 20', percent: 60 },
      { label: 'Cetirizine 10 mg', value: '8 / 15', percent: 53 },
    ], note: 'Saran pesan dikelompokkan per PBF.',
  },
  order: {
    title: 'Surat Pesanan per PBF', tag: '2 dokumen', subtitle: 'Surat Pesanan elektronik',
    rows: [
      { label: 'PBF Sehat Sentosa', value: '3 item' },
      { label: 'PBF Medika Jaya', value: '2 item' },
      { label: 'SIPA', value: 'Aktif', detail: '03/2028' },
    ], note: 'Status SIPA ditinjau sebelum Surat Pesanan diterbitkan.',
  },
  pareto: {
    title: 'Kontribusi omzet', tag: '30 hari', subtitle: 'Porsi kelompok produk · ilustrasi',
    rows: [
      { label: 'Kelas A', value: '80%', percent: 80 },
      { label: 'Kelas B', value: '15%', percent: 15 },
      { label: 'Kelas C', value: '5%', percent: 5 },
    ],
  },
  staff: {
    title: 'Staf dan peran', tag: '3 staf', subtitle: 'Hak akses sesuai peran',
    rows: [
      { label: 'Rina', value: 'Kasir' },
      { label: 'Dewi', value: 'Apoteker' },
      { label: 'Bagas', value: 'Pemilik' },
    ], note: 'Hak akses apoteker terkait validitas SIPA.',
  },
  stock: {
    title: 'Kartu stok', tag: 'Batch B2401', subtitle: 'Riwayat mutasi',
    rows: [
      { label: '18 Des · Faktur', value: '+12 tablet' },
      { label: '19 Des · Penjualan', value: '−10 tablet' },
      { label: 'Saldo batch', value: '82 tablet' },
    ], note: 'Lihat waktu, petugas, dan asal perubahan stok.',
  },
};

function Preview({ kind, className = '' }: { kind: PreviewKind; className?: string }) {
  const preview = previewData[kind];
  return (
    <div className={`mock ${className}`}>
      <div className="mock-header"><strong>{preview.title}</strong><span>{preview.tag}</span></div>
      <div className="mock-sub">{preview.subtitle}</div>
      {kind === 'fefo' && <div className="allocation"><span /><span /></div>}
      {preview.rows.map((row) => (
        <div className="mock-row-wrap" key={row.label}>
          <div className="mock-line">
            <span>{row.label}{row.detail && <small>{row.detail}</small>}</span>
            <strong className={row.value === 'Aktif' ? 'mock-badge' : undefined}>{row.value}</strong>
          </div>
          {row.percent !== undefined && <div className="progress-bar"><i style={{ width: `${row.percent}%` }} /></div>}
        </div>
      ))}
      {preview.note && <div className="mock-foot">{preview.note}</div>}
    </div>
  );
}

interface FeatureItem {
  title: string;
  description: string;
  preview: PreviewKind;
}

interface RoleItem {
  label: string;
  features: FeatureItem[];
}

const roles: RoleItem[] = [
  {
    label: 'Apoteker',
    features: [
      { preview: 'cart', title: 'Layani transaksi lebih praktis', description: 'Cari obat, pilih satuan, dan lanjut ke pembayaran dalam satu alur.' },
      { preview: 'fefo', title: 'Dahulukan obat yang tepat', description: 'Batch terdekat kedaluwarsa diprioritaskan dengan metode FEFO.' },
      { preview: 'payment', title: 'Rincian pembayaran yang jelas', description: 'Periksa total, kembalian, dan catatan batch pada transaksi.' },
    ],
  },
  {
    label: 'Pemilik',
    features: [
      { preview: 'pareto', title: 'Pahami kontribusi omzet', description: 'Tinjau kelompok produk untuk mendukung prioritas pembelian.' },
      { preview: 'staff', title: 'Kelola tim dengan jelas', description: 'Atur akses staf sesuai tanggung jawab dan perannya.' },
      { preview: 'stock', title: 'Telusuri perubahan stok', description: 'Tinjau barang masuk dan terjual beserta asal mutasi.' },
    ],
  },
  {
    label: 'Kasir',
    features: [
      { preview: 'cart', title: 'Cari obat dan satuan', description: 'Lihat pilihan obat dan satuan dalam satu transaksi.' },
      { preview: 'fefo', title: 'Periksa alokasi batch', description: 'Tinjau batch yang dialokasikan sebelum transaksi dicatat.' },
      { preview: 'payment', title: 'Tinjau pembayaran', description: 'Periksa total transaksi dan kembalian pada struk.' },
    ],
  },
];

interface WalkthroughStep {
  preview: PreviewKind;
  Icon: typeof Pill;
  title: string;
  description: string;
  shortTitle: string;
  detail: string;
}

const steps: WalkthroughStep[] = [
  {
    preview: 'fefo', Icon: Pill, title: 'Lindungi modal dari obat kedaluwarsa',
    description: 'FEFO mendahulukan batch terdekat kedaluwarsa. Bantu menjaga nilai persediaan dengan mengurangi risiko batch lama tertinggal di rak.',
    shortTitle: 'Prioritas batch otomatis', detail: 'Metode FEFO membantu memastikan batch terdekat kedaluwarsa mendapat prioritas.',
  },
  {
    preview: 'defect', Icon: Boxes, title: 'Jaga ketersediaan, jaga peluang jual',
    description: 'Kenali obat yang mendekati batas stok minimum, lalu siapkan pesan ulang. Obat yang tersedia membantu tim memenuhi permintaan pelanggan.',
    shortTitle: 'Stok perlu perhatian', detail: 'Bandingkan saldo saat ini dengan batas pesan ulang setiap obat.',
  },
  {
    preview: 'order', Icon: Truck, title: 'Belanja stok dengan lebih terarah',
    description: 'Susun kebutuhan per PBF dan periksa SIPA sebelum Surat Pesanan diterbitkan. Bantu tim mengelola pengadaan dengan alur yang jelas.',
    shortTitle: 'Pesanan dikelompokkan per pemasok', detail: 'Lihat kebutuhan per PBF dan status SIPA sebelum penerbitan.',
  },
  {
    preview: 'pareto', Icon: ChartNoAxesCombined, title: 'Fokuskan modal pada persediaan yang produktif',
    description: 'Pahami kelompok obat yang menyumbang omzet. Gunakan analisis penjualan dan riwayat stok untuk mempertimbangkan prioritas pembelian berikutnya.',
    shortTitle: 'Gambaran kontribusi omzet', detail: 'Laporan Pareto membantu pemilik mengenali kelompok produk dengan kontribusi terbesar.',
  },
];

const rupiah = (value: number) => `Rp${Math.round(value).toLocaleString('id-ID')}`;
const formatCompact = (value: number) => {
  if (value >= 1_000_000) return { amount: (value / 1_000_000).toLocaleString('id-ID', { maximumFractionDigits: 1 }), unit: 'jt' };
  if (value >= 1_000) return { amount: (value / 1_000).toLocaleString('id-ID', { maximumFractionDigits: 1 }), unit: 'rb' };
  return { amount: value.toLocaleString('id-ID'), unit: '' };
};

function Metric({ value, label, detail, id }: { value: number; label: string; detail: string; id: string }) {
  const compact = formatCompact(value);
  return (
    <div className="metric">
      <div className="metric-number" aria-label={rupiah(value)} id={id}>
        <span className="metric-currency">Rp</span><span className="metric-value">{compact.amount}</span><span className="metric-small unit">{compact.unit}</span>
      </div>
      <div>{label}</div><p>{detail}</p>
    </div>
  );
}

export function LandingPage() {
  const [activeRole, setActiveRole] = useState(0);
  const [activeStep, setActiveStep] = useState(0);
  const [publicRegistrationEnabled, setPublicRegistrationEnabled] = useState(true);
  const [units, setUnits] = useState(20);
  const [unitCost, setUnitCost] = useState(25_000);
  const [target, setTarget] = useState(25);
  const [annualBilling, setAnnualBilling] = useState(false);
  const role = roles[activeRole];
  const monthlyLoss = units * unitCost;
  const yearlyLoss = monthlyLoss * 12;
  const annualSaving = yearlyLoss * target / 100;
  const prices = useMemo(() => [99_000, 199_000].map((price) => price * (annualBilling ? 10 : 1)), [annualBilling]);

  useEffect(() => {
    let cancelled = false;
    authApi.getConfig().then((config) => {
      if (!cancelled) setPublicRegistrationEnabled(config.publicRegistrationEnabled);
    }).catch(() => {
      // Keep landing navigation useful if the auth configuration is temporarily unavailable.
    });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    const cards = document.querySelectorAll<HTMLElement>('.rhs-landing .step');
    if (!('IntersectionObserver' in window) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let observer: IntersectionObserver | undefined;
    const observeViewport = () => {
      observer?.disconnect();
      // Percentage root margins are based on viewport width.
      const inset = Math.max(0, Math.floor(window.innerHeight / 2) - 1);
      const nextObserver = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) setActiveStep(Number((entry.target as HTMLElement).dataset.step ?? 0));
        }
      }, { rootMargin: `-${inset}px 0px -${inset}px 0px` });
      cards.forEach((card) => nextObserver.observe(card));
      observer = nextObserver;
    };
    observeViewport();
    window.addEventListener('resize', observeViewport);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', observeViewport);
    };
  }, []);

  useEffect(() => {
    const root = document.querySelector<HTMLElement>('.rhs-landing');
    const targets = root?.querySelectorAll<HTMLElement>('[data-reveal]');
    if (!root || !targets?.length || !('IntersectionObserver' in window) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    root.classList.add('motion-ready');
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('is-visible');
        observer.unobserve(entry.target);
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.12 });

    targets.forEach((target) => observer.observe(target));
    return () => {
      observer.disconnect();
      root.classList.remove('motion-ready');
    };
  }, []);

  const updateWholeNumber = (value: string, max: number, setter: (next: number) => void) => {
    const parsed = Number(value);
    setter(Number.isFinite(parsed) ? Math.max(0, Math.min(max, Math.floor(parsed))) : 0);
  };

  const heroPanel = (
    <div className="glass glass-fefo">
      <div className="glass-head"><span className="glass-icon"><CalendarClock aria-hidden="true" /></span><span>Prioritas kedaluwarsa</span><span className="ellipsis">···</span></div>
      <div className="glass-med">Sanmol 500 mg</div><div className="glass-sub">15 tablet · 2 batch</div>
      <div className="allocation"><span /><span /></div>
      <div className="glass-row"><span><i className="dot dot-mint" />B2401 <small>ED 12/2026</small></span><strong>10 tab</strong></div>
      <div className="glass-row"><span><i className="dot dot-muted" />B2409 <small>ED 05/2027</small></span><strong>5 tab</strong></div>
    </div>
  );

  return (
    <div className="rhs-landing">
      <a className="skip" href="#peran">Lewati ke konten</a>
      <div className="hero" id="top">
        <div className="hero-texture" aria-hidden="true" />
        <nav className="nav shell" aria-label="Navigasi utama">
          <a className="brand" href="#top" aria-label="Raddina Health Service, beranda">
            <img className="brand-wordmark" src="/brand/raddina-approved-navbar.png" width={769} height={223} alt="" />
          </a>
          <div className="nav-links"><a href="#peran">Fitur</a><a href="#alasan">Keunggulan</a><a href="#bukti">Kalkulator</a><a href="#harga">Harga</a></div>
          <div className="nav-actions"><a className="btn btn-login" href="/login">Masuk</a>{publicRegistrationEnabled && <a className="btn btn-white" href="/register">Daftar <ArrowUpRight aria-hidden="true" /></a>}</div>
        </nav>
        <header className="hero-inner shell">
          <div className="hero-stage" aria-label="Ilustrasi kapsul obat dan preview transaksi">
            <div className="stage-orbit" aria-hidden="true"><div className="ring ring-outer" /><div className="ring ring-inner" /><div className="ring ring-ticks" /><span className="orbit-dot" /></div>
            <div className="capsule-glow" aria-hidden="true" />
            <div className="capsule-wrap" aria-hidden="true"><img src="/brand/capsule.webp" alt="" className="capsule" width="640" height="800" /></div>
            {heroPanel}
            <div className="glass glass-pay">
              <div className="glass-head"><span className="glass-icon"><ReceiptText aria-hidden="true" /></span><span>Ringkasan penjualan</span><span className="ellipsis">···</span></div>
              <div className="glass-amount">Rp45.750</div><div className="glass-status"><Check aria-hidden="true" />Total terhitung</div>
              <div className="glass-row"><span>Dibayar</span><strong>Rp50.000</strong></div>
              <div className="glass-row"><span>Kembalian</span><strong>Rp4.250</strong></div>
            </div>
            <span className="stage-caption"><span className="mini-dot" />Data transaksi sintetis</span>
          </div>
          <div className="hero-copy">
            <h1>Stok siap saat dicari.<br /><em>Modal tak tertahan di rak.</em></h1>
            <p>Ketahui obat yang perlu dipesan hari ini, dahulukan batch yang mendekati kedaluwarsa, dan arahkan belanja ke produk penyumbang omzet terbesar.</p>
            <div className="cta"><a className="btn btn-dark" href="/login">Masuk ke ruang kerja <ArrowUpRight aria-hidden="true" /></a><a className="btn btn-outline" href="#harga">Lihat paket harga ↓</a></div>
            <p className="demo-note">Pratinjau fitur memakai data contoh. Tidak ada transaksi nyata.</p>
          </div>
        </header>
      </div>

      <main>
        <section className="features section" id="peran">
          <div className="shell">
            <div className="section-head" data-reveal="heading">
              <h2>Kebutuhan setiap peran,<br /><em>satu alur kerja.</em></h2>
              <p>Apoteker mengelola obat, pemilik memantau usaha, dan kasir melayani transaksi. Data tetap terhubung sesuai peran masing-masing.</p>
            </div>
            <div className="tabs" role="tablist" aria-label="Pilih peran" onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
              const offset = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
              const last = roles.length - 1;
              let next: number;
              if (event.key === 'Home') next = 0;
              else if (event.key === 'End') next = last;
              else if (offset) next = (activeRole + offset + roles.length) % roles.length;
              else return;

              event.preventDefault();
              setActiveRole(next);
              event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
            }}>
              {roles.map((item, index) => <button key={item.label} type="button" role="tab" id={`tab-${index}`} aria-controls="role-panel" aria-selected={activeRole === index} tabIndex={activeRole === index ? 0 : -1} onClick={() => setActiveRole(index)}>{item.label}</button>)}
            </div>
            <div id="role-panel" className="feature-grid" data-reveal="surface" role="tabpanel" tabIndex={0} aria-labelledby={`tab-${activeRole}`}>
              {role.features.map((feature, index) => (
                <article className="feature-card" key={`${role.label}-${feature.title}`}>
                  <div className="tile"><Preview kind={feature.preview} /></div>
                  <div className="card-caption"><h3>{feature.title}</h3><p>{feature.description}</p></div>
                </article>
              ))}
            </div>
            <div className="feature-bottom"><span>Pratinjau fitur menggunakan data contoh.</span><a className="text-button" href="/login">Jelajahi fitur {role.label.toLowerCase()} <ArrowUpRight aria-hidden="true" /></a></div>
          </div>
        </section>

        <section className="why section" id="alasan">
          <div className="why-texture" aria-hidden="true" />
          <div className="shell">
            <div className="section-head" data-reveal="heading"><h2>Jaga aset apotek.<br /><em>Perbesar peluang penjualan.</em></h2><p>Obat yang tepat di rak, pengadaan yang terencana, dan data penjualan yang bisa dijadikan dasar keputusan. Semua mendukung operasional apotek yang lebih efisien.</p></div>
            <div className="walkthrough">
              <div className="sticky-visual" id="sticky-visual" aria-hidden="true">
                <div className="sticky-top"><span>Raddina / Pengelolaan apotek</span><span className="live-indicator"><i />Pratinjau</span></div>
                <div className="sticky-art"><Preview kind={steps[activeStep].preview} /></div>
                <div className="sticky-description"><h3>{steps[activeStep].shortTitle}</h3><p>{steps[activeStep].detail}</p></div>
                <div className="progress-lines" aria-hidden="true">{steps.map((step, index) => <span key={step.shortTitle} className={index === activeStep ? 'active' : ''} />)}</div>
              </div>
              <div className="steps" data-reveal="surface">
                {steps.map(({ preview, Icon, title, description }, index) => (
                  <article className={`step ${index === activeStep ? 'active' : ''}`} data-step={index} key={title} onFocus={() => setActiveStep(index)} onMouseEnter={() => setActiveStep(index)}>
                    <div className="mobile-preview"><Preview kind={preview} /></div>
                    <div className="step-icon"><Icon aria-hidden="true" /></div><h3>{title}</h3><p>{description}</p>
                  </article>
                ))}
              </div>
            </div>
          </div>
        </section>

        <section className="proof section" id="bukti">
          <div className="proof-texture" aria-hidden="true" />
          <div className="shell proof-inner">
            <div className="section-head" data-reveal="heading"><h2>Jangan biarkan margin apotek<br /><em>berakhir di rak.</em></h2><p>Setiap obat yang kedaluwarsa adalah modal yang berisiko hilang. Raddina membantu Anda memprioritaskan batch, mengenali stok menipis, dan merencanakan pembelian agar persediaan lebih terarah.</p></div>
            <div className="roi-context"><span>Simulasi biaya stok kedaluwarsa</span><span>{units.toLocaleString('id-ID')} unit/bulan · {rupiah(unitCost)} per unit</span></div>
            <div className="metrics roi-metrics" data-reveal="metrics" aria-label="Ilustrasi biaya stok dan skenario penghematan">
              <Metric id="roi-monthly" value={monthlyLoss} label="Biaya per bulan" detail="Modal barang yang tidak terjual." />
              <Metric id="roi-yearly" value={yearlyLoss} label="Biaya dalam setahun" detail="Jika pola kehilangan stok berulang." />
              <Metric id="roi-saving" value={annualSaving} label="Potensi modal terselamatkan/tahun" detail={`Ilustrasi bila biaya berkurang ${target}%.`} />
            </div>
            <p className="measurement">Ilustrasi berdasarkan asumsi di atas, bukan hasil pelanggan atau jaminan penghematan dari RHS.</p>
            <div className="roi-card" data-reveal="surface">
              <div className="roi-copy"><h3>Berapa nilai stok yang berisiko di apotek Anda?</h3><p>Masukkan perkiraan kehilangan obat dan harga pokoknya. Lihat besarnya modal yang dapat dijaga jika Anda mencapai target pengurangan kasus kedaluwarsa.</p><div className="roi-price"><span>Potensi penghematan per tahun</span><strong>{rupiah(annualSaving)}</strong><small>Di luar biaya langganan dan implementasi.</small></div><a className="btn btn-dark" href="#harga">Bandingkan biaya paket <ArrowUpRight aria-hidden="true" /></a></div>
              <div className="roi-fields" role="group" aria-label="Kalkulator biaya stok">
                <div className="field"><label htmlFor="roi-units">Obat kedaluwarsa per bulan</label><div className="roi-input"><input id="roi-units" type="number" min="0" max="100000" step="1" value={units} onChange={(event) => updateWholeNumber(event.target.value, 100_000, setUnits)} /><span>unit</span></div></div>
                <div className="field"><label htmlFor="roi-cost">Harga pokok rata-rata per unit</label><div className="roi-input"><span>Rp</span><input id="roi-cost" type="number" min="0" max="10000000" step="500" value={unitCost} onChange={(event) => updateWholeNumber(event.target.value, 10_000_000, setUnitCost)} /></div></div>
                <div className="field"><div className="range-head"><label htmlFor="roi-target">Target penurunan kerugian</label><output id="roi-target-value" htmlFor="roi-target">{target}%</output></div><input type="range" id="roi-target" min="0" max="100" step="5" value={target} onChange={(event) => setTarget(Number(event.target.value))} /><div className="range-ends"><span>0%</span><span>100%</span></div></div>
                <div className="roi-mini"><span>Dasar hitung</span><p>Unit × harga pokok × 12 bulan × target pengurangan.</p><button className="text-button" type="button" onClick={() => { setUnits(20); setUnitCost(25_000); setTarget(25); }}>Reset ke contoh awal</button></div>
              </div>
              <p className="sr-only" aria-live="polite">Biaya tahunan {rupiah(yearlyLoss)}. Simulasi penghematan {rupiah(annualSaving)}.</p>
            </div>
          </div>
        </section>

        <section id="harga" className="pricing section"><div className="shell">
          <div className="section-head" data-reveal="heading"><h2>Dari kasir hingga pengadaan,<br /><em>pilih sesuai kebutuhan.</em></h2><p>Harga ilustratif per apotek. Pilih sesuai cara tim Anda bekerja.</p></div>
          <div className="billing" role="group" aria-label="Periode pembayaran"><button type="button" aria-pressed={!annualBilling} onClick={() => setAnnualBilling(false)}>Bulanan</button><button type="button" aria-pressed={annualBilling} onClick={() => setAnnualBilling(true)}>Tahunan <small>Hemat 2 bulan</small></button></div>
          <div className="plans" data-reveal="surface">
            {[{ name: 'Esensial', desc: 'Untuk apotek yang ingin menata transaksi dan stok harian dalam satu tempat.', features: ['Kasir dan struk dengan rincian batch', 'Prioritas batch terdekat kedaluwarsa', 'Kartu stok dan riwayat mutasi', 'Pencatatan faktur pemasok'] }, { name: 'Pro', desc: 'Untuk pemilik yang ingin menentukan prioritas belanja dari stok dan omzet.', features: ['Semua fitur Esensial', 'Daftar stok menipis dan saran pesan ulang', 'Surat Pesanan per pemasok', 'Analisis kontribusi omzet per kelompok obat'] }].map((plan, index) => (
              <article className={`plan ${index === 1 ? 'plus' : ''}`} key={plan.name}>
                <h3>{plan.name}</h3><p>{plan.desc}</p><div className="price">{rupiah(prices[index])} <span>/ {annualBilling ? 'tahun' : 'bulan'}</span></div><small className="cost">{annualBilling ? `Hemat ${rupiah([99_000, 199_000][index] * 2)} dibandingkan 12 bulan.` : 'Tagihan bulanan untuk satu apotek.'}</small>
                <ul>{plan.features.map((feature) => <li key={feature}><Check aria-hidden="true" />{feature}</li>)}</ul>
                {publicRegistrationEnabled && <a className={`btn ${index === 1 ? 'btn-white' : 'btn-outline'}`} href="/register">Buat akun <ArrowUpRight aria-hidden="true" /></a>}
              </article>
            ))}
          </div><p className="price-note">Simulasi paket dan harga. Pendaftaran tidak berarti pembelian atau pembayaran.</p>
        </div></section>
      </main>

      <footer className="footer">
        <div className="footer-grain" aria-hidden="true" />
        <div className="shell">
          <div className="footer-call" data-reveal="heading"><h2>Obat apa yang perlu<br /><em>Anda pesan hari ini?</em></h2><div className="footer-ctas"><a className="btn btn-white" href={publicRegistrationEnabled ? '/register' : '/login'}>{publicRegistrationEnabled ? 'Buat akun' : 'Masuk ke Raddina'} <ArrowUpRight aria-hidden="true" /></a><a className="btn btn-outline" href="/login">Lihat ruang kerja <ArrowRight aria-hidden="true" /></a></div></div>
          <div className="wordmark" aria-hidden="true">Raddina</div>
          <div className="footer-card">
            <div className="footer-cols">
              <div className="footer-about">
                <a className="brand brand-dark" href="#top" aria-label="Raddina Health Service, kembali ke beranda">
                  <img className="brand-wordmark" src="/brand/raddina-approved-footer.png" width={769} height={223} alt="" />
                </a>
                <p>Satu tempat untuk membantu tim apotek mengelola obat, transaksi, dan penjualan.</p>
                <a className="text-button" href="#top">Kembali ke atas ↑</a>
              </div>
              <div><h4>Modul</h4><a href="/pos">Kasir POS</a><a href="/medicines">Katalog obat</a><a href="/invoices">Faktur PBF</a><a href="/stock-cards">Kartu stok</a><a href="/pareto-defekta">Pareto dan Defekta</a></div>
              <div><h4>Untuk Anda</h4><a href="#peran" onClick={() => setActiveRole(0)}>Apoteker</a><a href="#peran" onClick={() => setActiveRole(1)}>Pemilik apotek</a><a href="#peran" onClick={() => setActiveRole(2)}>Kasir</a></div>
              <div><h4>Raddina</h4><a href="#harga">Paket harga</a><a href="/login">Masuk</a>{publicRegistrationEnabled && <a href="/register">Daftar</a>}<a href="#bukti">Kalkulator stok</a></div>
            </div>
            <div className="footer-bottom"><span>© 2026 Raddina Health Service</span><span>Pratinjau antarmuka · Data ilustratif</span></div>
          </div>
        </div>
      </footer>
    </div>
  );
}
