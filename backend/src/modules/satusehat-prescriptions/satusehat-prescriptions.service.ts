import {
  BadGatewayException,
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { DispensingConfigDto, PrescriptionLookupDto } from '@shared/api-contracts';
import { DRIZZLE_DB, type DrizzleDB } from '../../db';

const ERESEP_SANDBOX = 'https://api-stg.dto.kemkes.go.id/eresep/v2';
const DEMO_NUMBER = 'DEMO-RESEP-001';

type Token = { value: string; expiresAt: number };

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new BadGatewayException('Format data resep dari SATUSEHAT tidak dikenali. Muat ulang atau hubungi pengelola.');
  }
  return value as Record<string, unknown>;
}

function safeText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 255) : null;
}

@Injectable()
export class SatusehatPrescriptionsService {
  private token?: Token;
  private login?: Promise<Token>;

  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {}

  get mode(): DispensingConfigDto['mode'] {
    const configured = process.env.SATUSEHAT_PRESCRIPTIONS_MODE;
    if (process.env.NODE_ENV === 'production') return 'disabled';
    if (configured === 'fixture') return 'fixture';
    if (configured === 'sandbox' && process.env.SATUSEHAT_ERESEP_USER && process.env.SATUSEHAT_ERESEP_PASSWORD) {
      return 'sandbox';
    }
    return 'disabled';
  }

  async lookup(number: string, userId: string): Promise<PrescriptionLookupDto> {
    if (this.mode === 'fixture') {
      this.requireFixtureNumber(number);
      const confirmedAt = await this.getConfirmation(this.db, userId);
      return this.fixture(confirmedAt);
    }
    if (this.mode === 'sandbox') return this.lookupSandbox(number);
    throw new ServiceUnavailableException('Akses resep belum aktif. Hubungi pengelola Raddina untuk menyiapkan koneksi uji.');
  }

  async confirm(number: string, patientConfirmed: boolean, userId: string): Promise<PrescriptionLookupDto> {
    if (this.mode !== 'fixture') {
      throw new ForbiddenException('Konfirmasi di layar ini tersedia untuk resep simulasi lokal.');
    }
    if (patientConfirmed !== true) {
      throw new BadRequestException('Cocokkan pasien dan item resep sebelum mencatat simulasi.');
    }
    this.requireFixtureNumber(number);
    const confirmedAt = await this.db.transaction(async (tx) => {
      await tx.execute(sql`
        INSERT INTO prescription_simulations (user_id, prescription_number)
        VALUES (${userId}, ${DEMO_NUMBER})
        ON CONFLICT (user_id, prescription_number) DO NOTHING
      `);
      return this.getConfirmation(tx, userId);
    });
    return this.fixture(confirmedAt);
  }

  private requireFixtureNumber(number: string): void {
    if (number.toUpperCase() !== DEMO_NUMBER) {
      throw new NotFoundException('Resep simulasi tidak ditemukan. Masukkan nomor resep contoh.');
    }
  }

  private async getConfirmation(db: Pick<DrizzleDB, 'execute'>, userId: string): Promise<string | null> {
    const result = await db.execute<{ confirmed_at: string }>(sql`
      SELECT confirmed_at FROM prescription_simulations
      WHERE user_id = ${userId} AND prescription_number = ${DEMO_NUMBER}
    `);
    const confirmedAt = result.rows[0]?.confirmed_at;
    return confirmedAt ? new Date(confirmedAt).toISOString() : null;
  }

  private fixture(confirmedAt: string | null): PrescriptionLookupDto {
    return {
      number: DEMO_NUMBER,
      mode: 'fixture',
      patientName: 'Pasien Simulasi',
      facilityName: 'Klinik Simulasi Raddina',
      confirmedAt,
      items: [{
        id: 'demo-tablet-001',
        name: 'Tablet contoh 500 mg',
        kfaCode: null,
        quantity: 10,
        unit: 'Tablet',
        alreadyRedeemed: confirmedAt !== null,
      }],
    };
  }

  private async lookupSandbox(number: string): Promise<PrescriptionLookupDto> {
    const token = await this.accessToken();
    const url = `${ERESEP_SANDBOX}/prescriptions/${encodeURIComponent(number)}`;
    let response = await this.fetchSandbox(url, { headers: { Authorization: `Bearer ${token.value}` } });
    if (response.status === 401) {
      if (this.token === token) this.token = undefined;
      const refreshed = await this.accessToken();
      response = await this.fetchSandbox(url, { headers: { Authorization: `Bearer ${refreshed.value}` } });
    }
    if (response.status === 404) {
      throw new NotFoundException('Resep tidak ditemukan di sandbox. Periksa kembali nomor resep uji.');
    }
    if (!response.ok) this.remoteError(response.status);
    const envelope = await this.readObject(response);
    if (typeof envelope.status === 'number' && envelope.status !== 200) {
      if (envelope.status === 404) {
        throw new NotFoundException('Resep tidak ditemukan di sandbox. Periksa kembali nomor resep uji.');
      }
      this.remoteError(envelope.status);
    }
    const prescription = object(envelope.data);
    const patientName = safeText(object(prescription.patient).full_name);
    const facilityName = safeText(object(prescription.healthcare).name);
    const medicines = prescription.medicines;
    if (!patientName || !facilityName || !Array.isArray(medicines)) {
      throw new BadGatewayException('Data resep dari SATUSEHAT belum lengkap. Hubungi pengelola apotek.');
    }
    const items = medicines.map((value: unknown) => {
      const medicine = object(value);
      const id = safeText(medicine.id);
      if (!id || typeof medicine.has_redeemed !== 'boolean') {
        throw new BadGatewayException('Status item resep dari SATUSEHAT belum lengkap. Hubungi pengelola apotek.');
      }
      const name = safeText(medicine.name);
      const quantity = medicine.package_remain;
      return {
        id,
        name: name ?? 'Obat tanpa nama pada sumber resep',
        kfaCode: safeText(medicine.code),
        quantity: typeof quantity === 'number' && Number.isFinite(quantity) && quantity >= 0 ? quantity : null,
        unit: safeText(medicine.package_unit),
        alreadyRedeemed: medicine.has_redeemed,
      };
    });
    return { number, mode: 'sandbox', patientName, facilityName, items, confirmedAt: null };
  }

  private async accessToken(): Promise<Token> {
    if (this.token && this.token.expiresAt > Date.now() + 30_000) return this.token;
    if (this.login) return this.login;
    this.login = this.authenticate();
    try {
      this.token = await this.login;
      return this.token;
    } finally {
      this.login = undefined;
    }
  }

  private async authenticate(): Promise<Token> {
    const response = await this.fetchSandbox(`${ERESEP_SANDBOX}/sign/in`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        user: process.env.SATUSEHAT_ERESEP_USER,
        password: process.env.SATUSEHAT_ERESEP_PASSWORD,
      }),
    });
    if (!response.ok) this.remoteError(response.status);
    const envelope = await this.readObject(response);
    if (typeof envelope.status === 'number' && envelope.status !== 200) this.remoteError(envelope.status);
    const data = object(envelope.data);
    const expiresAt = typeof data.expired === 'number' ? data.expired * 1_000 : 0;
    if (typeof data.token !== 'string' || !data.token || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
      throw new BadGatewayException('Token dari sandbox SATUSEHAT tidak valid. Hubungi pengelola koneksi.');
    }
    return { value: data.token, expiresAt };
  }

  private async fetchSandbox(url: string, options: RequestInit): Promise<Response> {
    try {
      return await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(8_000) });
    } catch {
      throw new BadGatewayException('Sandbox SATUSEHAT tidak dapat dihubungi. Coba lagi beberapa saat.');
    }
  }

  private async readObject(response: Response): Promise<Record<string, unknown>> {
    const payload: unknown = await response.json().catch(() => null);
    return object(payload);
  }

  private remoteError(status: number): never {
    if (status === 401 || status === 403) {
      throw new BadGatewayException('Sandbox SATUSEHAT menolak kredensial akses. Hubungi pengelola koneksi.');
    }
    if (status === 429 || status >= 500) {
      throw new ServiceUnavailableException('Sandbox SATUSEHAT sedang sibuk. Coba lagi beberapa saat.');
    }
    throw new BadGatewayException('Sandbox SATUSEHAT menolak permintaan resep. Periksa nomor resep atau hubungi pengelola koneksi.');
  }
}
