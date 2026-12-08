import * as argon2 from 'argon2';
import { eq, sql } from 'drizzle-orm';
import { db, DrizzleDB, pgPool } from './index';
import { users } from './schema';

export interface BootstrapOwnerOptions {
  email?: string;
  password?: string;
  fullName?: string;
}

export interface BootstrapOwnerResult {
  created: boolean;
  email: string;
  reason: 'created' | 'already_exists' | 'skipped';
}

export async function bootstrapInitialOwner(
  dbInstance: DrizzleDB = db,
  options?: BootstrapOwnerOptions,
): Promise<BootstrapOwnerResult> {
  const rawEmail = (options?.email ?? process.env.BOOTSTRAP_OWNER_EMAIL ?? '').trim();
  const rawPassword = options?.password ?? process.env.BOOTSTRAP_OWNER_PASSWORD ?? '';
  const rawFullName = (
    options?.fullName ??
    process.env.BOOTSTRAP_OWNER_NAME ??
    'Pemilik Apotek Raddina'
  ).trim();

  if (!rawEmail && !rawPassword) {
    return { created: false, email: '', reason: 'skipped' };
  }

  if (!rawEmail || !rawEmail.includes('@')) {
    throw new Error(
      'Inisialisasi akun OWNER gagal karena BOOTSTRAP_OWNER_EMAIL kosong atau bukan alamat email yang sah. Isi variabel BOOTSTRAP_OWNER_EMAIL dengan alamat email valid lalu jalankan ulang proses.',
    );
  }

  if (rawPassword.length < 8) {
    throw new Error(
      'Inisialisasi akun OWNER gagal karena panjang BOOTSTRAP_OWNER_PASSWORD kurang dari 8 karakter. Gunakan kata sandi minimal 8 karakter lalu jalankan ulang proses.',
    );
  }

  const normalizedEmail = rawEmail.toLowerCase();
  const fullName = rawFullName || 'Pemilik Apotek Raddina';

  return dbInstance.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended('bootstrap-initial-owner', 0))`,
    );

    const [existing] = await tx
      .select({ id: users.id, role: users.role })
      .from(users)
      .where(eq(users.email, normalizedEmail))
      .limit(1);

    if (existing) {
      return {
        created: false,
        email: normalizedEmail,
        reason: 'already_exists',
      };
    }

    const passwordHash = await argon2.hash(rawPassword);

    const inserted = await tx
      .insert(users)
      .values({
        email: normalizedEmail,
        passwordHash,
        fullName,
        role: 'OWNER',
        noSipa: null,
        sipaExpiryDate: null,
        isActive: true,
      })
      .onConflictDoNothing({ target: users.email })
      .returning({ id: users.id });

    if (inserted.length === 0) {
      return {
        created: false,
        email: normalizedEmail,
        reason: 'already_exists',
      };
    }

    return {
      created: true,
      email: normalizedEmail,
      reason: 'created',
    };
  });
}

if (require.main === module) {
  bootstrapInitialOwner()
    .then((result) => {
      if (result.reason === 'created') {
        console.log(`Akun OWNER awal berhasil dibuat untuk ${result.email}.`);
      } else if (result.reason === 'already_exists') {
        console.log(
          `Akun untuk ${result.email} sudah ada; kata sandi dan peran tidak diubah.`,
        );
      } else {
        console.log(
          'Bootstrap OWNER dilewati karena BOOTSTRAP_OWNER_EMAIL dan BOOTSTRAP_OWNER_PASSWORD tidak disetel.',
        );
      }
      return pgPool.end();
    })
    .catch(async (error) => {
      console.error(
        error instanceof Error ? error.message : 'Bootstrap OWNER gagal dijalankan.',
      );
      await pgPool.end().catch(() => undefined);
      process.exit(1);
    });
}
