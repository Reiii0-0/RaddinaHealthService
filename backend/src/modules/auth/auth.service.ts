import {
  ConflictException,
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { createHash, randomUUID } from 'crypto';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import {
  AuthConfigDto,
  AuthTokenResponseDto,
  AuthUserDto,
} from '@shared/api-contracts';
import { jwtSecret } from '../../common/auth-config';
import {
  BUSINESS_TIMEZONE,
  isDateAfterJakartaToday,
  toJakartaDateIso,
} from '../../common/timezone';
import { DRIZZLE_DB, DrizzleDB, operationalDatabase } from '../../db';
import { refreshTokens, UserRow, users } from '../../db/schema';
import { pharmacies, staffInvitations, workspaceAccounts } from '../../db/outlets.schema';
import { copyOperationalUser, provisionOutlet, workspaceAccount } from '../outlets/outlet-access';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';

const ACCESS_TOKEN_EXPIRES_IN_SECONDS = 15 * 60; // 15 menit (900 detik)
const REFRESH_TOKEN_EXPIRES_IN_SECONDS = 7 * 24 * 60 * 60; // 7 hari (604.800 detik)

@Injectable()
export class AuthService {
  constructor(
    @Inject(DRIZZLE_DB) private readonly db: DrizzleDB,
    private readonly jwtService: JwtService,
  ) {
    jwtSecret('access');
    jwtSecret('refresh');
  }

  private resolveRegistrationMode(): 'demo_open' | 'owner_managed' {
    if (
      process.env.PUBLIC_REGISTRATION_MODE === 'owner_managed' ||
      (process.env.NODE_ENV === 'production' &&
        process.env.PUBLIC_REGISTRATION_MODE !== 'demo_open')
    ) {
      return 'owner_managed';
    }
    return 'demo_open';
  }

  getAuthConfig(): AuthConfigDto {
    const registrationMode = this.resolveRegistrationMode();
    const isDemoMode = registrationMode === 'demo_open';

    return {
      registrationMode,
      publicRegistrationEnabled: true,
      isDemoMode,
      businessTimezone: BUSINESS_TIMEZONE,
      businessDate: toJakartaDateIso(),
    };
  }

  async register(dto: RegisterDto): Promise<AuthTokenResponseDto> {
    const pharmacyName = dto.pharmacyName?.trim();
    if (!pharmacyName) {
      throw new BadRequestException(
        'Pendaftaran staf ditolak (kode 400) karena akun Apoteker dan Kasir hanya dapat dibuat melalui undangan pemilik. Pilih Pemilik Apotek untuk mendaftarkan apotek, atau minta pemilik mengirim tautan undangan.',
      );
    }

    const normalizedEmail = dto.email.trim().toLowerCase();

    const [existingUser] = await this.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, normalizedEmail))
      .limit(1);

    if (existingUser) {
      throw new ConflictException(
        `Pendaftaran akun ditolak karena alamat email ${normalizedEmail} sudah terdaftar di sistem Raddina Health Service. Satu alamat email hanya dapat dipakai untuk satu akun staf. Silakan masuk menggunakan email tersebut atau daftar dengan alamat email lain.`,
      );
    }

    const passwordHash = await argon2.hash(dto.password);

    const createdUser = await this.db.transaction(async tx => {
      const [created] = await tx.insert(users).values({
        email: normalizedEmail,
        passwordHash,
        fullName: dto.fullName.trim(),
        role: 'OWNER',
        noSipa: null,
        sipaExpiryDate: null,
        isActive: true,
      }).onConflictDoNothing({ target: users.email }).returning();
      if (!created) throw new ConflictException('Email ini sudah terdaftar. Masuk menggunakan akun tersebut.');
      await tx.insert(workspaceAccounts).values({ userId: created.id });
      const [outlet] = await tx.insert(pharmacies)
        .values({ name: pharmacyName, ownerId: created.id }).returning({ id: pharmacies.id });
      await provisionOutlet(tx, outlet.id);
      await copyOperationalUser(tx, outlet.id, created);
      return created;
    });

    return this.issueTokenPair(createdUser);
  }

  async getStaffInvitation(token: string) {
    const tokenHash = this.hashToken(token);
    const [invitation] = await this.db
      .select({
        email: staffInvitations.email,
        fullName: staffInvitations.fullName,
        role: staffInvitations.role,
        pharmacyName: pharmacies.name,
        expiresAt: staffInvitations.expiresAt,
      })
      .from(staffInvitations)
      .innerJoin(pharmacies, eq(staffInvitations.pharmacyId, pharmacies.id))
      .where(and(
        eq(staffInvitations.tokenHash, tokenHash),
        isNull(staffInvitations.acceptedAt),
        isNull(staffInvitations.revokedAt),
        gt(staffInvitations.expiresAt, new Date()),
      ))
      .limit(1);

    if (!invitation || invitation.role === 'OWNER') {
      throw new BadRequestException(
        'Undangan ditolak (kode 400) karena tautan sudah dipakai, dicabut, atau melewati masa berlaku 48 jam. Minta pemilik apotek mengirim undangan baru ke email Anda.',
      );
    }

    return {
      email: invitation.email,
      fullName: invitation.fullName,
      role: invitation.role,
      pharmacyName: invitation.pharmacyName,
      expiresAt: invitation.expiresAt.toISOString(),
    };
  }

  async acceptStaffInvitation(token: string, password: string): Promise<AuthTokenResponseDto> {
    const tokenHash = this.hashToken(token);
    await this.getStaffInvitation(token);
    const passwordHash = await argon2.hash(password);
    const createdUser = await this.db.transaction(async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${'staff-invitation:' + tokenHash}, 0))`);
      const [invitation] = await tx
        .select({
          id: staffInvitations.id,
          pharmacyId: staffInvitations.pharmacyId,
          email: staffInvitations.email,
          fullName: staffInvitations.fullName,
          role: staffInvitations.role,
        })
        .from(staffInvitations)
        .where(and(
          eq(staffInvitations.tokenHash, tokenHash),
          isNull(staffInvitations.acceptedAt),
          isNull(staffInvitations.revokedAt),
          gt(staffInvitations.expiresAt, new Date()),
        ))
        .limit(1);

      if (!invitation || invitation.role === 'OWNER') {
        throw new BadRequestException(
          'Undangan ditolak (kode 400) karena tautan sudah dipakai, dicabut, atau melewati masa berlaku 48 jam. Minta pemilik apotek mengirim undangan baru ke email Anda.',
        );
      }

      const [staff] = await tx.insert(users).values({
        email: invitation.email,
        fullName: invitation.fullName,
        passwordHash,
        role: invitation.role,
        noSipa: null,
        sipaExpiryDate: null,
        isActive: true,
      }).onConflictDoNothing({ target: users.email }).returning();
      if (!staff) {
        throw new ConflictException(
          'Undangan tidak dapat diterima karena email ini sudah terdaftar. Masuk dengan akun yang ada atau hubungi pemilik apotek untuk bantuan.',
        );
      }

      await tx.insert(workspaceAccounts).values({
        userId: staff.id,
        staffPharmacyId: invitation.pharmacyId,
      });
      await copyOperationalUser(tx, invitation.pharmacyId, staff);
      await tx.update(staffInvitations)
        .set({ acceptedAt: new Date() })
        .where(eq(staffInvitations.id, invitation.id));
      return staff;
    });

    return this.issueTokenPair(createdUser);
  }

  async login(dto: LoginDto): Promise<AuthTokenResponseDto> {
    const normalizedEmail = dto.email.trim().toLowerCase();

    const [user] = await this.db
      .select()
      .from(users)
      .where(eq(users.email, normalizedEmail))
      .limit(1);

    if (!user) {
      throw new UnauthorizedException(
        `Otentikasi gagal dilakukan. Kombinasi email ${normalizedEmail} dan kata sandi tidak cocok dengan akun staf mana pun. Silakan periksa kembali ejaan email serta kata sandi Anda lalu coba lagi.`,
      );
    }

    if (!user.isActive) {
      throw new UnauthorizedException(
        `Otentikasi ditolak karena akun ${normalizedEmail} berstatus nonaktif. Staf dengan akun nonaktif tidak dapat mengakses sistem apotek. Silakan hubungi Pemilik Apotek (OWNER) untuk mengaktifkan kembali akun Anda.`,
      );
    }

    const isPasswordValid = await argon2.verify(
      user.passwordHash,
      dto.password,
    );

    if (!isPasswordValid) {
      throw new UnauthorizedException(
        `Otentikasi gagal dilakukan. Kombinasi email ${normalizedEmail} dan kata sandi tidak cocok dengan catatan keamanan kami. Silakan ketik ulang kata sandi Anda dengan benar atau hubungi Pemilik Apotek jika lupa kata sandi.`,
      );
    }

    return this.issueTokenPair(user);
  }

  async refresh(refreshTokenRaw: string): Promise<AuthTokenResponseDto> {
    let decoded: { sub?: string; email?: string; jti?: string };
    try {
      decoded = await this.jwtService.verifyAsync<{
        sub?: string;
        email?: string;
        jti?: string;
      }>(refreshTokenRaw, {
        secret: jwtSecret('refresh'),
      });
    } catch {
      throw new UnauthorizedException(
        'Pembaruan sesi gagal dilakukan. Refresh token yang dikirim tidak sah atau masa berlakunya (7 hari) telah berakhir. Silakan masuk kembali melalui halaman login.',
      );
    }

    if (!decoded?.sub) {
      throw new UnauthorizedException(
        'Pembaruan sesi gagal dilakukan. Struktur payload refresh token tidak memuat pengenal pengguna (sub). Silakan masuk kembali untuk menerbitkan sesi baru.',
      );
    }

    const tokenHash = this.hashToken(refreshTokenRaw);
    const subject = decoded.sub;
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${'auth-session:' + subject}, 0))`);
      const now = new Date();
      const [storedToken] = await tx.update(refreshTokens).set({ revokedAt: now }).where(and(
        eq(refreshTokens.tokenHash, tokenHash),
        eq(refreshTokens.userId, subject),
        isNull(refreshTokens.revokedAt),
        gt(refreshTokens.expiresAt, now),
      )).returning();
      if (!storedToken) {
        throw new UnauthorizedException('Pembaruan sesi ditolak. Refresh token tidak aktif, sudah digunakan, atau kedaluwarsa. Masuk kembali untuk memulai sesi baru.');
      }
      const [user] = await tx.select().from(users).where(eq(users.id, storedToken.userId)).limit(1);
      if (!user || !user.isActive) {
        throw new UnauthorizedException('Pembaruan sesi ditolak. Akun tidak aktif atau tidak terdaftar. Hubungi pemilik apotek.');
      }
      return this.issueTokenPair(user, tx);
    });
  }

  async logout(
    userId: string,
    refreshTokenRaw?: string,
  ): Promise<{ message: string }> {
    await this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${'auth-session:' + userId}, 0))`);
      await tx.update(refreshTokens).set({ revokedAt: new Date() }).where(and(
        eq(refreshTokens.userId, userId),
        isNull(refreshTokens.revokedAt),
      ));
    });

    return {
      message: 'Sesi pengguna berhasil diakhiri dan refresh token telah dicabut.',
    };
  }

  async getMe(userId: string): Promise<AuthUserDto> {
    const [user] = await this.db
      .select()
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (!user) {
      throw new UnauthorizedException(
        `Pengambilan profil gagal dilakukan. Pengguna dengan ID ${userId} tidak ditemukan di basis data. Silakan masuk kembali ke aplikasi.`,
      );
    }

    return this.toAuthUserDto(await this.operationalUser(user));
  }

  async updateMyBio(userId: string, bio: string | null): Promise<AuthUserDto> {
    const trimmedBio = bio?.trim() ?? '';
    const normalizedBio = trimmedBio.length > 0 ? trimmedBio : null;
    const [updatedUser] = await this.db
      .update(users)
      .set({ bio: normalizedBio, updatedAt: new Date() })
      .where(eq(users.id, userId))
      .returning();

    if (!updatedUser) {
      throw new UnauthorizedException(
        'Pembaruan bio gagal karena akun staf tidak lagi tersedia. Masuk kembali ke aplikasi.',
      );
    }

    return this.toAuthUserDto(updatedUser);
  }

  toAuthUserDto(user: UserRow): AuthUserDto {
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

  private async issueTokenPair(
    user: UserRow,
    executor: DrizzleDB | Parameters<Parameters<DrizzleDB['transaction']>[0]>[0] = this.db,
  ): Promise<AuthTokenResponseDto> {
    user = await this.operationalUser(user);
    const accessPayload = {
      sub: user.id,
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
      noSipa: user.noSipa ?? null,
      sipaExpiryDate: user.sipaExpiryDate ?? null,
    };

    const refreshJti = randomUUID();
    const refreshPayload = {
      sub: user.id,
      email: user.email,
      jti: refreshJti,
    };

    const [accessToken, refreshToken] = await Promise.all([
      this.jwtService.signAsync(accessPayload, {
        secret: jwtSecret('access'),
        expiresIn: ACCESS_TOKEN_EXPIRES_IN_SECONDS,
      }),
      this.jwtService.signAsync(refreshPayload, {
        secret: jwtSecret('refresh'),
        expiresIn: REFRESH_TOKEN_EXPIRES_IN_SECONDS,
      }),
    ]);

    const tokenHash = this.hashToken(refreshToken);
    const expiresAt = new Date(
      Date.now() + REFRESH_TOKEN_EXPIRES_IN_SECONDS * 1000,
    );

    await executor.insert(refreshTokens).values({
      userId: user.id,
      tokenHash,
      expiresAt,
      revokedAt: null,
    });

    return {
      accessToken,
      refreshToken,
      user: this.toAuthUserDto(user),
    };
  }

  private async operationalUser(registered: UserRow): Promise<UserRow> {
    const [account] = await workspaceAccount(this.db, registered.id);
    if (!account?.staffPharmacyId) return registered;
    const [staff] = await operationalDatabase(account.staffPharmacyId)
      .select().from(users).where(eq(users.id, registered.id)).limit(1);
    if (!staff?.isActive) throw new ForbiddenException('Akun tidak aktif di apotek. Hubungi pemilik apotek.');
    return { ...staff, bio: registered.bio };
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }
}
