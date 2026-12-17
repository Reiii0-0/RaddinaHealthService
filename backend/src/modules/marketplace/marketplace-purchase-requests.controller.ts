import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Response } from 'express';
import {
  ActiveSipaGuard,
  CurrentUser,
  JwtAuthGuard,
  JwtUserPayload,
  Roles,
  RolesGuard,
} from '../../common';
import {
  API_ROUTES,
  MarketplacePurchaseReviewRequestDto,
} from '@shared/api-contracts';
import { MarketplaceService } from './marketplace.service';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const PRINTABLE_KEY = /^[!-~]{1,128}$/u;

@Controller(API_ROUTES.MARKETPLACE.PURCHASE_REQUESTS)
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('OWNER', 'PHARMACIST')
export class MarketplacePurchaseRequestsController {
  constructor(private readonly marketplaceService: MarketplaceService) {}

  @Post('review')
  @HttpCode(HttpStatus.OK)
  @UseGuards(RolesGuard)
  @Roles('PHARMACIST')
  review(
    @Body() body: unknown,
    @CurrentUser() user: JwtUserPayload,
  ) {
    return this.marketplaceService.createPurchaseReview(parseReviewRequest(body), user);
  }

  @Get('reviews/:token')
  @Roles('PHARMACIST')
  getReview(
    @Param('token') token: string,
    @CurrentUser() user: JwtUserPayload,
  ) {
    if (!/^[A-Za-z0-9_-]{20,128}$/u.test(token)) {
      throw badRequest('Review SP tidak dapat dibuka karena token tidak sesuai format. Kembali ke pilihan Marketplace PBF dan buat review baru.');
    }
    return this.marketplaceService.getPurchaseReview(token, user.id);
  }

  @Post('issue')
  @UseGuards(RolesGuard, ActiveSipaGuard)
  @Roles('PHARMACIST')
  async issue(
    @Body() body: unknown,
    @Headers('idempotency-key') rawKey: unknown,
    @CurrentUser() user: JwtUserPayload,
    @Res() response: Response,
  ): Promise<void> {
    if (typeof rawKey !== 'string' || !PRINTABLE_KEY.test(rawKey)) {
      throw badRequest('Penerbitan SP belum diproses karena Idempotency-Key harus berisi 1 sampai 128 karakter cetak tanpa spasi. Muat ulang review dan kirim dengan kunci yang sama untuk retry.',
      );
    }
    const { reviewToken } = parseIssueRequest(body);
    if (!/^[A-Za-z0-9_-]{20,128}$/u.test(reviewToken)) {
      throw badRequest('Penerbitan SP belum diproses karena token review tidak sesuai format. Buka kembali review draf SP dan coba lagi.');
    }
    const result = await this.marketplaceService.issuePurchaseReview(reviewToken, user, rawKey);
    response
      .setHeader('Location', API_ROUTES.MARKETPLACE.PURCHASE_REQUEST_DETAIL(result.response.requestId))
      .status(result.replayed || !result.created ? HttpStatus.OK : HttpStatus.CREATED)
      .json(result.response);
  }

  @Get()
  list(@CurrentUser() user: JwtUserPayload) {
    return this.marketplaceService.listPurchaseRequests(user.id, user.role === 'OWNER');
  }

  @Get(':requestId')
  getOne(
    @Param('requestId') requestId: string,
    @CurrentUser() user: JwtUserPayload,
  ) {
    if (!UUID_PATTERN.test(requestId)) {
      throw badRequest('Detail kebutuhan tidak dapat dibuka karena ID bukan UUID. Pilih kembali kebutuhan dari Pesanan terbaru.');
    }
    return this.marketplaceService.getPurchaseRequest(requestId.toLowerCase(), user.id, user.role === 'OWNER');
  }
}

function parseReviewRequest(body: unknown): MarketplacePurchaseReviewRequestDto {
  if (!isRecord(body)) {
    throw badRequest('Review SP belum dapat dibuat karena isi permintaan tidak berbentuk objek. Kembali ke Marketplace PBF dan validasi pilihan lagi.');
  }
  if ('requestId' in body) {
    if (Object.keys(body).length !== 2 || typeof body.requestId !== 'string' || !UUID_PATTERN.test(body.requestId)) {
      throw badRequest('Review lanjutan belum dapat dibuat karena requestId atau daftar pilihan tidak sesuai. Buka kebutuhan tersimpan dan pilih PBF untuk sisa barang.');
    }
    return {
      requestId: body.requestId.toLowerCase(),
      selections: parseSelections(body.selections),
    };
  }
  if (Object.keys(body).length !== 3 || (body.origin !== 'DEFEKTA' && body.origin !== 'MARKETPLACE')) {
    throw badRequest('Review SP awal wajib memuat asal kebutuhan, daftar kebutuhan, dan pilihan. Kembali ke Marketplace PBF dan validasi ulang pilihan.');
  }
  if (!Array.isArray(body.requirements) || body.requirements.length === 0 || body.requirements.length > 2_000) {
    throw badRequest('Daftar kebutuhan harus berisi 1 sampai 2.000 obat. Periksa kembali jumlah kebutuhan sebelum membuka review.');
  }
  const requirements = body.requirements.map((item) => {
    if (!isRecord(item) || Object.keys(item).length !== 2 || typeof item.medicineId !== 'string' || !UUID_PATTERN.test(item.medicineId)
      || !Number.isSafeInteger(item.requestedBaseQty) || Number(item.requestedBaseQty) < 1 || Number(item.requestedBaseQty) > 2_147_483_647) {
      throw badRequest('Baris kebutuhan tidak valid karena ID obat atau jumlah satuan dasar tidak sesuai. Pilih obat dari katalog dan masukkan bilangan bulat positif.');
    }
    return { medicineId: item.medicineId.toLowerCase(), requestedBaseQty: Number(item.requestedBaseQty) };
  });
  return {
    origin: body.origin,
    requirements,
    selections: parseSelections(body.selections),
  };
}

function parseSelections(value: unknown): MarketplacePurchaseReviewRequestDto['selections'] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 2_000) {
    throw badRequest('Daftar pilihan harus berisi 1 sampai 2.000 versi penawaran. Pilih penawaran yang sudah divalidasi lalu buka review kembali.');
  }
  return value.map((item) => {
    if (!isRecord(item) || Object.keys(item).length !== 2 || typeof item.offerVersionId !== 'string' || !UUID_PATTERN.test(item.offerVersionId)
      || !Number.isSafeInteger(item.quantityPacks) || Number(item.quantityPacks) < 1 || Number(item.quantityPacks) > 2_147_483_647) {
      throw badRequest('Baris pilihan PBF tidak valid karena versi atau jumlah kemasan tidak sesuai. Pilih ulang penawaran dan masukkan jumlah kemasan bulat positif.');
    }
    return { offerVersionId: item.offerVersionId.toLowerCase(), quantityPacks: Number(item.quantityPacks) };
  });
}

function parseIssueRequest(body: unknown): { reviewToken: string } {
  if (!isRecord(body) || Object.keys(body).length !== 1 || typeof body.reviewToken !== 'string') {
    throw badRequest('Penerbitan SP belum diproses karena reviewToken wajib disertakan. Buka kembali review draf SP lalu konfirmasi penerbitan.');
  }
  return { reviewToken: body.reviewToken };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function badRequest(message: string): BadRequestException {
  return new BadRequestException({ errorCode: 'BAD_REQUEST', message });
}
