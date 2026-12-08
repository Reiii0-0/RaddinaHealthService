import {
  Controller,
  Get,
  Inject,
  ServiceUnavailableException,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { BUSINESS_TIMEZONE, Public } from './common';
import { DRIZZLE_DB, DrizzleDB } from './db';

const REQUIRED_SCHEMA_COLUMNS: ReadonlyArray<{
  tableName: string;
  columnName: string;
}> = [
  { tableName: 'purchase_orders', columnName: 'idempotency_key' },
  { tableName: 'sales_transactions', columnName: 'idempotency_key' },
];

export interface HealthCheckResponse {
  status: 'ok';
  database: 'connected';
  timezone: typeof BUSINESS_TIMEZONE;
}

@Controller('api/v1/health')
export class HealthController {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {}

  @Public()
  @Get()
  async check(): Promise<HealthCheckResponse> {
    let result: { rows: Array<{ table_name: string; column_name: string }> };
    try {
      await this.db.execute(sql`SELECT 1`);
      result = await this.db.execute<{
        table_name: string;
        column_name: string;
      }>(sql`
        SELECT table_name, column_name
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND (
            (table_name = 'purchase_orders' AND column_name = 'idempotency_key')
            OR (table_name = 'sales_transactions' AND column_name = 'idempotency_key')
          )
      `);
    } catch {
      throw new ServiceUnavailableException(
        'Pemeriksaan kesiapan layanan gagal karena koneksi ke basis data PostgreSQL terputus. Pastikan kontainer PostgreSQL berjalan dan nilai DATABASE_URL sesuai sebelum mencoba lagi.',
      );
    }

    const foundColumns = new Set(
      result.rows.map((row) => `${row.table_name}.${row.column_name}`),
    );
    const missingColumns = REQUIRED_SCHEMA_COLUMNS.map(
      (col) => `${col.tableName}.${col.columnName}`,
    ).filter((qualified) => !foundColumns.has(qualified));

    if (missingColumns.length > 0) {
      throw new ServiceUnavailableException(
        `Pemeriksaan kesiapan skema gagal karena kolom wajib belum tersedia di basis data (${missingColumns.join(', ')}). Jalankan migrasi skema terbaru lalu ulangi pemeriksaan kesiapan.`,
      );
    }

    return {
      status: 'ok',
      database: 'connected',
      timezone: BUSINESS_TIMEZONE,
    };
  }
}
