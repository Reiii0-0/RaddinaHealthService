import * as argon2 from 'argon2';
import { eq, sql } from 'drizzle-orm';
import { db, pgPool } from '../src/db';
import { pharmacies, workspaceAccounts } from '../src/db/outlets.schema';
import { users } from '../src/db/schema';
import { copyOperationalUser, outletTable, provisionOutlet } from '../src/modules/outlets/outlet-access';
import { outletSchemaName } from '../src/db/outlet-context';

const DEMO_STAFF_ACCOUNTS = [
  {
    email: 'apoteker.aktif@apotek-tes.local',
    fullName: 'Apoteker Demo SIPA Aktif',
    role: 'PHARMACIST' as const,
    noSipa: 'SIPA-APOTEK-TES-AKTIF',
    sipaExpiryDate: '2028-12-31',
  },
  {
    email: 'apoteker.kedaluwarsa@apotek-tes.local',
    fullName: 'Apoteker Demo SIPA Kedaluwarsa',
    role: 'PHARMACIST' as const,
    noSipa: 'SIPA-APOTEK-TES-KEDALUWARSA',
    sipaExpiryDate: '2024-01-01',
  },
  {
    email: 'kasir@apotek-tes.local',
    fullName: 'Kasir Demo Apotek Tes',
    role: 'CASHIER' as const,
    noSipa: null,
    sipaExpiryDate: null,
  },
] as const;

async function main() {
  const databaseUrl = new URL(process.env.DATABASE_URL ?? 'postgresql://invalid');
  if (!['localhost', '127.0.0.1', '::1'].includes(databaseUrl.hostname) || databaseUrl.pathname.slice(1) !== 'rhs_apotek_tes') {
    throw new Error('Provisioner hanya dapat berjalan pada database rhs_apotek_tes di PostgreSQL lokal.');
  }
  const email = process.env.APOTEK_TES_EMAIL;
  const password = process.env.APOTEK_TES_PASSWORD;
  const demoPassword = process.env.APOTEK_TES_DEMO_PASSWORD;
  if (!email || !password || password.length < 16 || !demoPassword || demoPassword.length < 16) {
    throw new Error('Kredensial lokal Apotek Tes belum lengkap. Jalankan provisioner lokal yang menyiapkan konfigurasi demo.');
  }
  const demoPasswordHash = await argon2.hash(demoPassword);

  await db.transaction(async (tx) => {
    let [owner] = await tx.select().from(users).where(eq(users.email, email)).limit(1);
    if (!owner) {
      [owner] = await tx.insert(users).values({
        email,
        passwordHash: await argon2.hash(password),
        fullName: 'Pemilik Apotek Tes',
        role: 'OWNER',
        isActive: true,
      }).returning();
    }
    if (!owner || owner.role !== 'OWNER' || !owner.isActive) throw new Error('Akun lokal dengan email tujuan bukan OWNER aktif.');

    const [workspace] = await tx.select().from(workspaceAccounts).where(eq(workspaceAccounts.userId, owner.id)).limit(1);
    if (!workspace) await tx.insert(workspaceAccounts).values({ userId: owner.id });

    let [outlet] = await tx.select().from(pharmacies).where(eq(pharmacies.ownerId, owner.id)).limit(1);
    if (!outlet) [outlet] = await tx.insert(pharmacies).values({ ownerId: owner.id, name: 'Apotek Tes' }).returning();
    if (!outlet || outlet.name !== 'Apotek Tes') throw new Error('Akun pengujian sudah memiliki apotek dengan nama berbeda.');

    const schema = outletSchemaName(outlet.id);
    const check = await tx.execute<{ schema_name: string | null }>(sql`SELECT to_regnamespace(${schema})::text AS schema_name`);
    if (!check.rows[0]?.schema_name) {
      await provisionOutlet(tx, outlet.id);
    }
    const existingOwnerCopy = await tx.execute(sql`SELECT id FROM ${outletTable(outlet.id, 'users')} WHERE id = ${owner.id} LIMIT 1`);
    if (!existingOwnerCopy.rows.length) await copyOperationalUser(tx, outlet.id, owner);

    for (const account of DEMO_STAFF_ACCOUNTS) {
      let [staff] = await tx.select().from(users).where(eq(users.email, account.email)).limit(1);
      if (staff && staff.role !== account.role) {
        throw new Error(`Akun tes ${account.role} sudah terdaftar dengan peran yang berbeda.`);
      }
      if (!staff) {
        [staff] = await tx.insert(users).values({
          email: account.email,
          passwordHash: demoPasswordHash,
          fullName: account.fullName,
          role: account.role,
          noSipa: account.noSipa,
          sipaExpiryDate: account.sipaExpiryDate,
          isActive: true,
        }).returning();
      } else {
        [staff] = await tx.update(users).set({
          passwordHash: demoPasswordHash,
          fullName: account.fullName,
          noSipa: account.noSipa,
          sipaExpiryDate: account.sipaExpiryDate,
          isActive: true,
          updatedAt: new Date(),
        }).where(eq(users.id, staff.id)).returning();
      }
      if (!staff) throw new Error(`Akun tes ${account.role} gagal disiapkan.`);

      const [staffWorkspace] = await tx.select().from(workspaceAccounts).where(eq(workspaceAccounts.userId, staff.id)).limit(1);
      if (staffWorkspace && staffWorkspace.staffPharmacyId !== outlet.id) {
        throw new Error(`Akun tes ${account.role} sudah tertaut ke apotek lokal yang berbeda.`);
      }
      if (!staffWorkspace) await tx.insert(workspaceAccounts).values({ userId: staff.id, staffPharmacyId: outlet.id });

      const staffCopy = await tx.execute(sql`SELECT id FROM ${outletTable(outlet.id, 'users')} WHERE id = ${staff.id} LIMIT 1`);
      if (!staffCopy.rows.length) await copyOperationalUser(tx, outlet.id, staff);
    }
    console.log(`Outlet siap: ${outlet.name} (${outlet.id})`);
    console.log('Akun demo lokal siap untuk 4 peran; tidak ada pesanan atau transaksi yang dibuat.');
  });
}

main().catch((error: unknown) => {
  console.error('Provision Apotek Tes gagal:', error instanceof Error ? error.message : 'Kesalahan tidak dikenal.');
  process.exitCode = 1;
}).finally(async () => {
  await pgPool.end();
});
