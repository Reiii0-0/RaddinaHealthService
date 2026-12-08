import { pgPool } from '../../src/db/index';
import { seedDatabase } from '../../src/db/seed';

export function assertTestDatabase(databaseUrl = process.env.DATABASE_URL): void {
  if (!databaseUrl) throw new Error('Pengujian membutuhkan DATABASE_URL database sementara. Jalankan pnpm test:e2e.');
  const name = new URL(databaseUrl).pathname.slice(1);
  if (process.env.NODE_ENV !== 'test' || !/^rhs_test_[a-z0-9_]+$/.test(name)) {
    throw new Error('Reset ditolak: hanya database rhs_test_* pada NODE_ENV=test yang boleh dihapus.');
  }
  if (!process.env.UPLOAD_DIR || !process.env.UPLOAD_DIR.includes('rhs-test-')) {
    throw new Error('Pengujian membutuhkan direktori unggahan sementara rhs-test-*.');
  }
}

export async function resetAndSeedDatabase(): Promise<void> {
  const connectedUrl = pgPool.options.connectionString;
  if (typeof connectedUrl !== 'string' || connectedUrl !== process.env.DATABASE_URL) {
    throw new Error('Reset ditolak: koneksi pool tidak sesuai dengan DATABASE_URL pengujian.');
  }
  assertTestDatabase(connectedUrl);
  await seedDatabase();
}

export async function closeDatabasePool(): Promise<void> {
  await pgPool.end();
}
