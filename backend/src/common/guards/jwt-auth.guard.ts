import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { eq } from 'drizzle-orm';
import { Request } from 'express';
import { db as centralDb, DRIZZLE_DB, DrizzleDB, operationalDatabase } from '../../db';
import { users } from '../../db/schema';
import { jwtSecret } from '../auth-config';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { JwtUserPayload } from '../decorators/current-user.decorator';
import { CENTRAL_WORKSPACE } from '../decorators/central-workspace.decorator';
import { outletSelection, workspaceAccount } from '../../modules/outlets/outlet-access';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  private readonly reflector: Reflector;
  private readonly jwtService: JwtService;

  constructor(
    @Inject(DRIZZLE_DB) private readonly db: DrizzleDB,
    @Optional() reflector?: Reflector,
    @Optional() jwtService?: JwtService,
  ) {
    this.reflector = reflector ?? new Reflector();
    this.jwtService =
      jwtService ??
      new JwtService({
        secret: jwtSecret('access'),
      });
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (isPublic) {
      return true;
    }

    const request = context
      .switchToHttp()
      .getRequest<Request & { user?: JwtUserPayload; activeOutletId?: string }>();
    const token = this.extractTokenFromHeader(request);

    if (!token) {
      throw new UnauthorizedException(
        'Otentikasi gagal dilakukan. Header Authorization dengan format Bearer token tidak ditemukan pada permintaan ini. Silakan masuk kembali melalui halaman login untuk memperoleh token akses yang sah.',
      );
    }

    let decodedPayload: { sub?: string; email?: string };
    try {
      decodedPayload = await this.jwtService.verifyAsync<{
        sub?: string;
        email?: string;
      }>(token, {
        secret: jwtSecret('access'),
      });
    } catch {
      throw new UnauthorizedException(
        'Verifikasi sesi gagal dilakukan. Token akses yang dikirim tidak sah atau masa berlakunya telah habis. Silakan perbarui sesi menggunakan refresh token atau masuk kembali ke aplikasi.',
      );
    }

    if (!decodedPayload?.sub) {
      throw new UnauthorizedException(
        'Verifikasi identitas pengguna gagal. Payload token tidak memuat pengenal pengguna (sub) yang utuh. Silakan keluar lalu masuk kembali untuk menerbitkan token baru.',
      );
    }

    const [registeredUser] = await this.db
      .select()
      .from(users)
      .where(eq(users.id, decodedPayload.sub))
      .limit(1);

    if (!registeredUser) {
      throw new UnauthorizedException(
        `Akses ditolak karena akun pengguna dengan ID ${decodedPayload.sub} tidak ditemukan di basis data. Akun tersebut kemungkinan telah dihapus. Silakan masuk menggunakan akun staf yang terdaftar.`,
      );
    }

    if (!registeredUser.isActive) {
      throw new UnauthorizedException(
        `Akses ditolak karena akun ${registeredUser.email} berstatus nonaktif. Pengguna dengan status nonaktif tidak diizinkan menjalankan transaksi apotek. Silakan hubungi Pemilik Apotek (OWNER) untuk mengaktifkan kembali akun Anda.`,
      );
    }

    let activeUser = registeredUser;
    if (!this.reflector.getAllAndOverride<boolean>(CENTRAL_WORKSPACE, [context.getHandler(), context.getClass()])) {
      const [account] = await workspaceAccount(centralDb, registeredUser.id);
      const requestedOutlet = request.headers['x-rhs-pharmacy'];
      if (account) {
        const authorized = await outletSelection(centralDb, registeredUser.id, account.staffPharmacyId);
        const selected = requestedOutlet === undefined && authorized.length === 1
          ? authorized[0]
          : authorized.find(outlet => outlet.id === requestedOutlet);
        if (!selected) throw new ForbiddenException('Akses apotek tidak tersedia. Pilih apotek yang ditugaskan ke akun ini.');
        const [localUser] = await operationalDatabase(selected.id).select().from(users).where(eq(users.id, registeredUser.id)).limit(1);
        if (!localUser?.isActive) throw new ForbiddenException('Akun tidak aktif di apotek ini. Hubungi pemilik apotek.');
        activeUser = localUser;
        request.activeOutletId = selected.id;
      } else if (requestedOutlet !== undefined) {
        throw new ForbiddenException('Akun ini hanya memiliki akses ke ruang kerja lama.');
      }
    }

    request.user = {
      sub: activeUser.id,
      id: activeUser.id,
      email: activeUser.email,
      fullName: activeUser.fullName,
      role: activeUser.role,
      noSipa: activeUser.noSipa ?? null,
      sipaExpiryDate: activeUser.sipaExpiryDate ?? null,
    };

    return true;
  }

  private extractTokenFromHeader(request: Request): string | undefined {
    const authHeader = request.headers.authorization;
    if (!authHeader || typeof authHeader !== 'string') {
      return undefined;
    }
    const [type, token] = authHeader.trim().split(/\s+/);
    return type === 'Bearer' && token ? token : undefined;
  }
}
