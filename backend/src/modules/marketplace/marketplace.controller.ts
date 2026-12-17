import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  UnsupportedMediaTypeException,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { CurrentUser, JwtUserPayload } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import {
  API_ROUTES,
  type ConfirmMarketplaceOfferImportMappingRequestDto,
  type MarketplaceOfferImportRowStatus,
} from '@shared/api-contracts';
import { MarketplaceService } from './marketplace.service';
import { OfferImportUploadInterceptor } from './offer-import-upload.interceptor';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

@Controller(API_ROUTES.MARKETPLACE.OFFER_IMPORTS)
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('OWNER', 'PHARMACIST')
export class MarketplaceController {
  constructor(private readonly marketplaceService: MarketplaceService) {}

  @Post()
  @UseInterceptors(OfferImportUploadInterceptor)
  async uploadOfferFile(
    @UploadedFile() file: Express.Multer.File | undefined,
    @CurrentUser() user: JwtUserPayload,
    @Res() response: Response,
    @Req() request: Request,
  ): Promise<void> {
    const fields = request.body as Record<string, unknown> | undefined;
    if (!fields || Object.keys(fields).length !== 1 || typeof fields.supplierId !== 'string') {
      throw new BadRequestException({
        errorCode: 'BAD_REQUEST',
        message: 'Form unggahan harus memuat tepat satu field supplierId. Pilih PBF lalu kirim ulang satu file CSV.',
      });
    }
    if (!UUID_PATTERN.test(fields.supplierId)) {
      throw new BadRequestException({
        errorCode: 'BAD_REQUEST',
        message: 'ID PBF tidak berbentuk UUID. Pilih PBF dari daftar lalu unggah ulang.',
      });
    }
    if (!file) {
      throw new BadRequestException({
        errorCode: 'BAD_REQUEST',
        message: 'File CSV belum dipilih. Pilih satu file pada field file lalu unggah ulang.',
      });
    }
    if (!/\.csv$/iu.test(file.originalname)) {
      throw new UnsupportedMediaTypeException({
        errorCode: 'UNSUPPORTED_MEDIA_TYPE',
        message: 'Nama file tidak berakhiran .csv. Pilih file penawaran berformat CSV lalu unggah ulang.',
      });
    }

    const result = await this.marketplaceService.createOfferImport(
      fields.supplierId,
      user.id,
      file,
    );
    response
      .setHeader('Location', API_ROUTES.MARKETPLACE.OFFER_IMPORT_PREVIEW(result.import.id))
      .status(result.reused ? 200 : 201)
      .json(result.import);
  }

  @Get(':id')
  async getPreview(
    @Param('id') importId: string,
    @Query('page') pageValue: string | undefined,
    @Query('limit') limitValue: string | undefined,
    @Query('status') statusValue: string | undefined,
  ) {
    if (!UUID_PATTERN.test(importId)) {
      throw new BadRequestException({
        errorCode: 'BAD_REQUEST',
        message: 'ID impor tidak berbentuk UUID. Pilih impor tersimpan dari daftar lalu coba lagi.',
      });
    }
    const limit = parsePositiveInteger(limitValue, 50, 'limit', 100);
    const page = parsePositiveInteger(
      pageValue,
      1,
      'page',
      Math.floor(Number.MAX_SAFE_INTEGER / limit),
    );
    let status: MarketplaceOfferImportRowStatus | undefined;
    if (statusValue !== undefined) {
      if (
        statusValue !== 'VALID_UNMAPPED' &&
        statusValue !== 'INVALID' &&
        statusValue !== 'MAPPING_REVIEW_REQUIRED' &&
        statusValue !== 'READY_TO_PUBLISH'
      ) {
        throw new BadRequestException({
          errorCode: 'BAD_REQUEST',
          message: `Filter status ${statusValue} tidak dikenal. Gunakan VALID_UNMAPPED, INVALID, MAPPING_REVIEW_REQUIRED, atau READY_TO_PUBLISH.`,
        });
      }
      status = statusValue;
    }
    return this.marketplaceService.getOfferImportPreview(importId, page, limit, status);
  }

  @Put(':importId/rows/:rowId/mapping')
  confirmMapping(
    @Param('importId') importId: string,
    @Param('rowId') rowId: string,
    @CurrentUser() user: JwtUserPayload,
    @Body() body: unknown,
  ) {
    if (!UUID_PATTERN.test(importId) || !UUID_PATTERN.test(rowId)) {
      throw new BadRequestException({
        errorCode: 'BAD_REQUEST',
        message: 'ID impor atau baris tidak berbentuk UUID. Buka pratinjau impor dan pilih baris yang tersimpan.',
      });
    }
    return this.marketplaceService.confirmOfferImportMapping(importId, rowId, user.id, parseMappingRequest(body));
  }
}

function parseMappingRequest(body: unknown): ConfirmMarketplaceOfferImportMappingRequestDto {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 5) {
    throw new BadRequestException({
      errorCode: 'BAD_REQUEST',
      message: 'Permintaan padanan harus memuat 5 field. Buka pratinjau, pilih obat dan konversi, lalu konfirmasi kembali.',
    });
  }
  const { medicineId, catalogUnitName, expectedBaseUnit, expectedMultiplierToBase, expectedMappingRevision } =
    body as Record<string, unknown>;
  if (typeof medicineId !== 'string' || !UUID_PATTERN.test(medicineId)) {
    throw new BadRequestException({
      errorCode: 'BAD_REQUEST',
      message: 'ID obat tidak berbentuk UUID. Pilih kembali obat dari Katalog Obat.',
    });
  }
  if (!isCatalogUnitName(catalogUnitName) || !isCatalogUnitName(expectedBaseUnit)) {
    throw new BadRequestException({
      errorCode: 'BAD_REQUEST',
      message: 'Nama konversi dan satuan dasar harus berisi 1 sampai 32 karakter. Pilih ulang konversi dari Katalog Obat.',
    });
  }
  if (!isPositiveInteger(expectedMultiplierToBase) ||
    (expectedMappingRevision !== null && !isPositiveInteger(expectedMappingRevision))
  ) {
    throw new BadRequestException({
      errorCode: 'BAD_REQUEST',
      message: 'Pengali dan revisi harus berupa angka bulat positif. Untuk SKU tanpa padanan, kirim revisi null. Muat ulang pratinjau dan pilih kembali konversi.',
    });
  }
  return {
    medicineId: medicineId.toLowerCase(),
    catalogUnitName: catalogUnitName.trim(),
    expectedBaseUnit: expectedBaseUnit.trim(),
    expectedMultiplierToBase,
    expectedMappingRevision,
  };
}

function isCatalogUnitName(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return trimmed.length > 0 && Array.from(trimmed).length <= 32;
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 2_147_483_647;
}

function parsePositiveInteger(
  raw: string | undefined,
  fallback: number,
  name: string,
  max: number,
): number {
  if (raw === undefined) return fallback;
  if (!/^\d+$/u.test(raw)) {
    throw new BadRequestException({
      errorCode: 'BAD_REQUEST',
      message: `Parameter ${name} bernilai ${raw}, bukan bilangan bulat positif. Perbaiki angka lalu buka pratinjau lagi.`,
    });
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1 || value > max) {
    throw new BadRequestException({
      errorCode: 'BAD_REQUEST',
      message: `Parameter ${name} bernilai ${raw}, di luar rentang 1 sampai ${max}. Sesuaikan angka lalu buka pratinjau lagi.`,
    });
  }
  return value;
}
