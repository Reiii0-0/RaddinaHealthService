import { sql } from 'drizzle-orm';
import { db, pgPool } from '../../src/db/index';
import { outletSchemaName } from '../../src/db/outlet-context';
import { pharmacies, workspaceAccounts } from '../../src/db/outlets.schema';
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
  await db.transaction(async (tx) => {
    const outlets = await tx.select({ id: pharmacies.id }).from(pharmacies);
    await tx.delete(workspaceAccounts);
    await tx.delete(pharmacies);
    for (const outlet of outlets) {
      await tx.execute(sql`DROP SCHEMA ${sql.identifier(outletSchemaName(outlet.id))} CASCADE`);
    }
  });
  await seedDatabase();
}

export async function closeDatabasePool(): Promise<void> {
  await pgPool.end();
}
