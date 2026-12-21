import { createHash, randomBytes } from 'crypto';
import {
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { IsEmail, IsIn, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import * as argon2 from 'argon2';
import type {
  CreateOutletStaffDto,
  CreateStaffInvitationDto,
  OutletListDto,
  StaffInvitationCreatedDto,
} from '@shared/api-contracts';
import { CurrentUser, JwtAuthGuard, JwtUserPayload } from '../../common';
import { CentralWorkspace } from '../../common/decorators/central-workspace.decorator';
import { db } from '../../db';
import { users } from '../../db/schema';
import { pharmacies, staffInvitations, workspaceAccounts } from '../../db/outlets.schema';
import { MailService } from '../mail/mail.service';
import {
  copyOperationalUser,
  outletSelection,
  ownedOutlet,
  provisionOutlet,
  workspaceAccount,
} from './outlet-access';

const STAFF_INVITATION_TTL_HOURS = 48;

class OutletNameDto {
  @IsString()
  @Matches(/\S/)
  @MaxLength(120)
  name!: string;
}

class NewStaffDto implements CreateOutletStaffDto {
  @IsEmail()
  @MaxLength(255)
  email!: string;

  @IsString()
  @Matches(/\S/)
  @MinLength(3)
  @MaxLength(255)
  fullName!: string;

  @IsString()
  @MinLength(8)
  @MaxLength(128)
  password!: string;
}

class InviteStaffDto implements CreateStaffInvitationDto {
  @IsEmail()
  @MaxLength(255)
  email!: string;

  @IsString()
  @Matches(/\S/)
  @MinLength(3)
  @MaxLength(255)
  fullName!: string;

  @IsIn(['PHARMACIST', 'CASHIER'])
  role!: 'PHARMACIST' | 'CASHIER';
}

@Controller('api/v1/outlets')
@CentralWorkspace()
@UseGuards(JwtAuthGuard)
export class OutletsController {
  constructor(private readonly mailService: MailService) {}

  @Get()
  async list(@CurrentUser() user: JwtUserPayload): Promise<OutletListDto> {
    const [account] = await workspaceAccount(db, user.id);
    if (!account) return { mode: 'legacy', outlets: [] };
    return {
      mode: account.staffPharmacyId ? 'staff' : 'owner',
      outlets: await outletSelection(db, user.id, account.staffPharmacyId),
    };
  }

  @Post()
  async create(@CurrentUser() user: JwtUserPayload, @Body() dto: OutletNameDto) {
    const [account] = await workspaceAccount(db, user.id);
    if (user.role !== 'OWNER' || !account || account.staffPharmacyId !== null) {
      throw new ForbiddenException('Hanya pemilik ruang kerja baru yang dapat menambahkan apotek.');
    }
    return db.transaction(async tx => {
      const [outlet] = await tx.insert(pharmacies)
        .values({ ownerId: user.id, name: dto.name.trim() })
        .returning({ id: pharmacies.id, name: pharmacies.name });
      await provisionOutlet(tx, outlet.id);
      await copyOperationalUser(tx, outlet.id, user);
      return outlet;
    });
  }

  @Post(':id/staff')
  async createStaff(
    @CurrentUser() user: JwtUserPayload,
    @Param('id', new ParseUUIDPipe()) outletId: string,
    @Body() dto: NewStaffDto,
  ) {
    if (user.role !== 'OWNER' || !(await ownedOutlet(db, outletId, user.id)).length) {
      throw new ForbiddenException('Anda tidak memiliki izin menambah staf di apotek ini.');
    }
    const passwordHash = await argon2.hash(dto.password);
    return db.transaction(async tx => {
      const [staff] = await tx.insert(users).values({
        email: dto.email.trim().toLowerCase(),
        fullName: dto.fullName.trim(),
        passwordHash,
        role: 'CASHIER',
      }).onConflictDoNothing({ target: users.email }).returning();
      if (!staff) throw new ConflictException('Email staf sudah terdaftar. Gunakan akun baru yang belum bekerja di apotek lain.');
      await tx.insert(workspaceAccounts).values({ userId: staff.id, staffPharmacyId: outletId });
      await copyOperationalUser(tx, outletId, staff);
      return { id: staff.id };
    });
  }

  @Post(':id/staff-invitations')
  async inviteStaff(
    @CurrentUser() user: JwtUserPayload,
    @Param('id', new ParseUUIDPipe()) outletId: string,
    @Body() dto: InviteStaffDto,
  ): Promise<StaffInvitationCreatedDto> {
    if (user.role !== 'OWNER' || !(await ownedOutlet(db, outletId, user.id)).length) {
      throw new ForbiddenException('Undangan ditolak (kode 403) karena akun Anda bukan pemilik apotek ini. Masuk dengan akun pemilik apotek yang sesuai, lalu kirim undangan kembali.');
    }

    const email = dto.email.trim().toLowerCase();
    const [existingUser] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);
    if (existingUser) {
      throw new ConflictException('Undangan ditolak (kode 409) karena email ini sudah memiliki akun. Minta staf masuk dengan akun tersebut atau gunakan email lain yang belum terdaftar.');
    }
    const [outlet] = await db
      .select({ name: pharmacies.name })
      .from(pharmacies)
      .where(eq(pharmacies.id, outletId))
      .limit(1);
    if (!outlet) {
      throw new ConflictException('Undangan ditolak (kode 409) karena apotek tidak lagi tersedia. Muat ulang halaman, pilih apotek aktif, lalu kirim kembali.');
    }

    const token = randomBytes(32).toString('base64url');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const expiresAt = new Date(Date.now() + STAFF_INVITATION_TTL_HOURS * 60 * 60 * 1000);
    const publicAppUrl = process.env.PUBLIC_APP_URL || (
      process.env.NODE_ENV === 'production'
        ? 'https://raddina.arrete.me'
        : 'http://localhost:5173'
    );
    const invitationUrl = new URL(
      '/register',
      publicAppUrl,
    );
    invitationUrl.searchParams.set('invitation', token);
    const now = new Date();

    const [invitation] = await db.transaction(async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${'staff-invite:' + outletId + ':' + email}, 0))`);
      await tx.update(staffInvitations)
        .set({ revokedAt: now })
        .where(and(
          eq(staffInvitations.pharmacyId, outletId),
          eq(staffInvitations.email, email),
          isNull(staffInvitations.acceptedAt),
          isNull(staffInvitations.revokedAt),
        ));
      return tx
        .insert(staffInvitations)
        .values({
          pharmacyId: outletId,
          invitedBy: user.id,
          email,
          fullName: dto.fullName.trim(),
          role: dto.role,
          tokenHash,
          expiresAt,
        })
        .returning({
          email: staffInvitations.email,
          role: staffInvitations.role,
          expiresAt: staffInvitations.expiresAt,
          id: staffInvitations.id,
        });
    });

    try {
      await this.mailService.sendStaffInvitationEmail({
        email,
        fullName: dto.fullName.trim(),
        role: dto.role,
        pharmacyName: outlet.name,
        invitationUrl: invitationUrl.toString(),
        expiresAt,
      });
    } catch {
      await db
        .update(staffInvitations)
        .set({ revokedAt: new Date() })
        .where(eq(staffInvitations.id, invitation.id));
      throw new ServiceUnavailableException(
        'Email undangan gagal dikirim (kode 503) karena layanan SMTP tidak merespons. Pastikan layanan email aktif, lalu kirim ulang undangan dari halaman Pengguna & SIPA.',
      );
    }

    return {
      email: invitation.email,
      role: invitation.role as 'PHARMACIST' | 'CASHIER',
      expiresAt: invitation.expiresAt.toISOString(),
    };
  }
}
