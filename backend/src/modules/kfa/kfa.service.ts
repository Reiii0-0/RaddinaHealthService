import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { KfaProductDto, KfaSearchResponseDto } from '@shared/api-contracts';

const HOST = 'https://api-satusehat-stg.dto.kemkes.go.id';
const PAGE_SIZE = 15;
const CODE = /^93\d{6}$/;
const FIXTURES: KfaProductDto[] = ['500 mg', '650 mg'].map((strength, index) => ({
  code: index === 0 ? '93999998' : '93999999',
  name: `Paracetamol ${strength} Tablet (Data uji)`,
  tradeName: 'Paracetamol',
  strength,
  dosageForm: 'Tablet',
  manufacturer: 'Produsen uji',
  registrationNumber: null,
}));

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? value as Record<string, unknown> : {};
const label = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value : null;

function mapProduct(value: unknown): KfaProductDto | null {
  const row = record(value);
  const code = label(row.kfa_code);
  const name = label(row.name);
  if (!code || !CODE.test(code) || !name || row.active !== true ||
      record(row.farmalkes_type).code !== 'medicine') return null;
  const ingredients = Array.isArray(row.active_ingredients) ? row.active_ingredients : [];
  return {
    code, name,
    tradeName: label(row.nama_dagang),
    strength: ingredients.map(i => label(record(i).kekuatan_zat_aktif)).filter(Boolean).join(' + ') || null,
    dosageForm: label(record(row.dosage_form).name),
    manufacturer: label(row.manufacturer),
    registrationNumber: label(row.nie),
  };
}

@Injectable()
export class KfaService {
  private token?: { value: string; expiresAt: number };
  private pending?: Promise<string>;
  private retryAt = 0;

  mode(): 'fixture' | 'sandbox' | 'disabled' {
    if (process.env.KFA_MODE === 'sandbox' && process.env.KFA_CLIENT_ID && process.env.KFA_CLIENT_SECRET) {
      return 'sandbox';
    }
    return process.env.KFA_MODE === 'fixture' && process.env.NODE_ENV !== 'production'
      ? 'fixture' : 'disabled';
  }

  private unavailable() {
    return new ServiceUnavailableException('KFA belum bisa diakses. Periksa konfigurasi sandbox atau lanjutkan isi obat secara manual.');
  }

  private async fetch(url: string, init?: RequestInit) {
    if (Date.now() < this.retryAt) throw this.unavailable();
    try {
      const response = await fetch(HOST + url, { ...init, redirect: 'error', signal: AbortSignal.timeout(5000) });
      if (response.status === 429) {
        const header = response.headers.get('Retry-After');
        const seconds = Number(header);
        const until = header && !Number.isFinite(seconds) ? Date.parse(header) : Date.now() + (seconds || 30) * 1000;
        this.retryAt = Number.isFinite(until) ? until : Date.now() + 30000;
      }
      return response;
    } catch {
      throw this.unavailable();
    }
  }

  private async json(response: Response) {
    try {
      return record(await response.json());
    } catch {
      throw this.unavailable();
    }
  }

  private accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now()) return Promise.resolve(this.token.value);
    this.pending ??= this.issueToken().finally(() => { this.pending = undefined; });
    return this.pending;
  }

  private async issueToken() {
    const response = await this.fetch('/oauth2/v1/accesstoken?grant_type=client_credentials', {
      method: 'POST',
      body: new URLSearchParams({
        client_id: process.env.KFA_CLIENT_ID ?? '',
        client_secret: process.env.KFA_CLIENT_SECRET ?? '',
      }),
    });
    if (!response.ok) throw this.unavailable();
    const body = await this.json(response);
    const value = label(body.access_token);
    const seconds = Number(body.expires_in);
    if (!value || !Number.isFinite(seconds) || seconds <= 0) throw this.unavailable();
    this.token = { value, expiresAt: Date.now() + Math.max(0, seconds - 30) * 1000 };
    return value;
  }

  private async get(path: string, query: URLSearchParams) {
    const send = (key: string) => this.fetch(`${path}?${query}`, { headers: { Authorization: `Bearer ${key}` } });
    const key = await this.accessToken();
    let response = await send(key);
    if (response.status === 401) {
      if (this.token?.value === key) this.token = undefined;
      response = await send(await this.accessToken());
    }
    if (response.status === 404) throw new NotFoundException('Produk KFA tidak ditemukan. Pilih ulang dari hasil pencarian.');
    if (!response.ok) throw this.unavailable();
    return this.json(response);
  }

  async search(q: unknown, pageValue: unknown): Promise<KfaSearchResponseDto> {
    const keyword = typeof q === 'string' ? q.trim() : '';
    const page = typeof pageValue === 'string' ? Number(pageValue) : 1;
    if (keyword.length < 2 || keyword.length > 100 || !Number.isInteger(page) || page < 1 || page > 100) {
      throw new BadRequestException('Isi kata kunci 2–100 karakter dan pilih halaman 1–100.');
    }
    const mode = this.mode();
    if (mode === 'disabled') throw this.unavailable();
    if (mode === 'fixture') {
      const items = FIXTURES.filter(row => `${row.name} ${row.code}`.toLowerCase().includes(keyword.toLowerCase()));
      return { items: items.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), page, hasMore: false, mode };
    }
    const result = await this.get('/kfa-v2/products/all', new URLSearchParams({
      keyword, page: String(page), size: String(PAGE_SIZE), product_type: 'farmasi',
    }));
    const rows = record(result.items).data;
    const total = Number(result.total);
    if (!Array.isArray(rows) || !Number.isFinite(total)) throw this.unavailable();
    return { items: rows.flatMap(row => { const item = mapProduct(row); return item ? [item] : []; }),
      page, hasMore: page < 100 && page * PAGE_SIZE < total, mode };
  }

  async detail(code: string) {
    if (!CODE.test(code)) throw new BadRequestException('Pilih kode produk obat aktual dari hasil pencarian KFA.');
    const mode = this.mode();
    if (mode === 'disabled') throw this.unavailable();
    const product = mode === 'fixture' ? FIXTURES.find(item => item.code === code) :
      mapProduct((await this.get('/kfa-v2/products', new URLSearchParams({ identifier: 'kfa', code }))).result);
    if (product?.code !== code) throw new NotFoundException('Produk KFA tidak aktif atau tidak ditemukan. Pilih ulang produknya.');
    return { product, mode };
  }
}
