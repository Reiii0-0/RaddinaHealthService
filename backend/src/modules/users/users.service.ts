import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, count, eq, notExists, sql } from 'drizzle-orm';
import { AuthUserDto } from '@shared/api-contracts';
import { isDateAfterJakartaToday } from '../../common/timezone';
import { DRIZZLE_DB, DrizzleDB } from '../../db';
import { UserRow, users } from '../../db/schema';
import { workspaceAccounts } from '../../db/outlets.schema';
import { outletContext } from '../../db/outlet-context';
import { UpdateRoleSipaDto } from './dto/update-role-sipa.dto';

@Injectable()
export class UsersService {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {}

  async findAll(): Promise<AuthUserDto[]> {
    const allUsers = await this.db
      .select()
      .from(users)
      .where(outletContext.getStore() ? undefined : this.legacyAccountOnly())
      .orderBy(asc(users.createdAt));

    return allUsers.map((u) => this.toAuthUserDto(u));
  }

  async updateRoleAndSipa(
    userId: string,
    dto: UpdateRoleSipaDto,
  ): Promise<AuthUserDto> {
    const isOutlet = Boolean(outletContext.getStore());
    const eligibleUser = and(eq(users.id, userId), isOutlet ? undefined : this.legacyAccountOnly());
    return this.db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('staff-role-management', 0))`);
    const [existingUser] = await tx
      .select()
      .from(users)
      .where(eligibleUser)
      .limit(1);

    if (!existingUser) {
      throw new NotFoundException(
        `Pembaruan peran pengguna gagal dilakukan. Pengguna dengan ID ${userId} tidak ditemukan pada basis data Raddina Health Service. Silakan muat ulang daftar pengguna dan pilih staf yang terdaftar.`,
      );
    }

    if (isOutlet && (existingUser.role === 'OWNER' || dto.role === 'OWNER')) {
      throw new BadRequestException('Apotek memiliki satu pemilik tetap. Gunakan pengaturan ini untuk peran apoteker atau kasir.');
    }

    if (existingUser.role === 'OWNER' && existingUser.isActive && dto.role !== 'OWNER') {
      const [owners] = await tx.select({ total: count() }).from(users).where(and(eq(users.role, 'OWNER'), eq(users.isActive, true), this.legacyAccountOnly()));
      if (owners.total <= 1) {
        throw new ConflictException('Perubahan peran dibatalkan. Akun ini adalah satu-satunya pemilik aktif. Tetapkan pemilik aktif lain sebelum mengganti peran akun ini.');
      }
    }

    const cleanedNoSipa =
      typeof dto.noSipa === 'string' && dto.noSipa.trim().length > 0
        ? dto.noSipa.trim()
        : null;

    const cleanedSipaExpiry =
      typeof dto.sipaExpiryDate === 'string' &&
      dto.sipaExpiryDate.trim().length > 0
        ? dto.sipaExpiryDate.trim().slice(0, 10)
        : null;

    if (dto.role === 'PHARMACIST') {
      const effectiveNoSipa = cleanedNoSipa ?? existingUser.noSipa;
      if (!effectiveNoSipa || effectiveNoSipa.trim().length === 0) {
        throw new BadRequestException(
          `Penetapan peran PHARMACIST untuk pengguna ${existingUser.fullName} ditolak karena nomor SIPA (noSipa) kosong. Regulasi kefarmasian mewajibkan setiap Apoteker memiliki nomor SIPA yang tercatat. Silakan isi nomor SIPA beserta tanggal masa berlakunya lalu simpan kembali.`,
        );
      }
    }

    const nextNoSipa =
      dto.role === 'PHARMACIST'
        ? (cleanedNoSipa ?? existingUser.noSipa)
        : cleanedNoSipa;

    const nextSipaExpiryDate =
      dto.role === 'PHARMACIST'
        ? (cleanedSipaExpiry ?? existingUser.sipaExpiryDate)
        : cleanedSipaExpiry;

    const [updatedUser] = await tx
      .update(users)
      .set({
        role: dto.role,
        noSipa: nextNoSipa,
        sipaExpiryDate: nextSipaExpiryDate,
        updatedAt: new Date(),
      })
      .where(eligibleUser)
      .returning();

    return this.toAuthUserDto(updatedUser);
    });
  }

  private legacyAccountOnly() {
    return notExists(this.db.select({ id: workspaceAccounts.userId }).from(workspaceAccounts).where(eq(workspaceAccounts.userId, users.id)));
  }

  private toAuthUserDto(user: UserRow): AuthUserDto {
    const hasNonEmptySipa =
      typeof user.noSipa === 'string' && user.noSipa.trim().length > 0;
    const isNotExpired =
      typeof user.sipaExpiryDate === 'string' &&
      isDateAfterJakartaToday(user.sipaExpiryDate);

    const isSipaActive =
      user.role === 'PHARMACIST' && hasNonEmptySipa && isNotExpired;

    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      bio: user.bio ?? null,
      role: user.role,
      noSipa: user.noSipa ?? null,
      sipaExpiryDate: user.sipaExpiryDate ?? null,
      isSipaActive,
      isActive: user.isActive,
      createdAt:
        user.createdAt instanceof Date
          ? user.createdAt.toISOString()
          : String(user.createdAt),
    };
  }
}
