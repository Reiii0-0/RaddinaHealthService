import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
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
  type MarketplaceDirectoryQueryDto,
  type MarketplaceReferenceSnapshotQueryDto,
  type ConfirmMarketplaceOfferImportMappingRequestDto,
  type MarketplaceOfferImportRowStatus,
  type PublishMarketplaceOfferImportRequestDto,
  type ValidateMarketplaceSelectionRequestDto,
} from '@shared/api-contracts';
import { MarketplaceService } from './marketplace.service';
import { MAX_OFFER_CSV_ROWS } from './offer-csv-parser';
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

  @Get(':id/publication-review')
  getPublicationReview(@Param('id') importId: string) {
    return this.marketplaceService.getPublicationReview(importUuid(importId));
  }

  @Post(':id/publish')
  async publishImport(
    @Param('id') importId: string,
    @CurrentUser() user: JwtUserPayload,
    @Headers('idempotency-key') rawKey: unknown,
    @Body() body: unknown,
    @Res() response: Response,
  ): Promise<void> {
    if (typeof rawKey !== 'string' || !/^[!-+\--~]{1,128}$/u.test(rawKey)) {
      throw badRequest('Publikasi belum diproses karena Idempotency-Key harus berisi 1 sampai 128 karakter cetak tanpa spasi atau koma. Buka review dan coba lagi.');
    }
    const { result, reused } = await this.marketplaceService.publishOfferImport(
      importUuid(importId), user.id, rawKey, parsePublishRequest(body),
    );
    response.status(reused ? 200 : 201).json(result);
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

@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('OWNER', 'PHARMACIST')
export class MarketplaceOffersController {
  constructor(private readonly marketplaceService: MarketplaceService) {}

  @Get(API_ROUTES.MARKETPLACE.REFERENCE_SNAPSHOT)
  listReferenceSnapshot(@Query() query: Record<string, unknown>) {
    return this.marketplaceService.listReferenceSnapshot(parseReferenceSnapshotQuery(query));
  }

  @Get(API_ROUTES.MARKETPLACE.SUPPLIER_DIRECTORY)
  listSuppliers(@Query() query: Record<string, unknown>) {
    return this.marketplaceService.listSuppliers(parseDirectoryQuery(query));
  }

  @Get(API_ROUTES.MARKETPLACE.CATALOG)
  listCatalog(@Query() query: Record<string, unknown>) {
    return this.marketplaceService.listCatalog(parseDirectoryQuery(query));
  }

  @Get(API_ROUTES.MARKETPLACE.OFFERS)
  listOffers(@Query('medicineId') medicineId: unknown) {
    if (!isUuid(medicineId)) {
      throw badRequest('Penawaran tidak dapat dimuat karena ID obat bukan UUID. Pilih kembali obat dari Katalog Obat.');
    }
    return this.marketplaceService.listOffers(medicineId.toLowerCase());
  }

  @Post(API_ROUTES.MARKETPLACE.VALIDATE_SELECTION)
  @HttpCode(200)
  validateSelection(@Body() body: unknown) {
    return this.marketplaceService.validateSelection(parseSelectionRequest(body));
  }
}

function parseReferenceSnapshotQuery(query: Record<string, unknown>): MarketplaceReferenceSnapshotQueryDto {
  const { q, supplierName, productName, page, limit } = query;
  if (q !== undefined && (typeof q !== 'string' || q.length > 255)) {
    throw badRequest('Snapshot gagal dicari karena kata pencarian melebihi 255 karakter atau bukan teks. Perpendek kata pencarian lalu coba lagi.');
  }
  if (supplierName !== undefined && (typeof supplierName !== 'string' || supplierName.length > 255)) {
    throw badRequest('Snapshot gagal difilter karena nama PBF tidak sah. Pilih PBF dari daftar yang tersedia.');
  }
  if (productName !== undefined && (typeof productName !== 'string' || !productName.trim() || productName.length > 512)) {
    throw badRequest('Perbandingan gagal dimuat karena nama produk kosong atau melebihi 512 karakter. Pilih kembali produk dari katalog.');
  }
  if (page !== undefined && (typeof page !== 'string' || !/^[1-9][0-9]{0,8}$/u.test(page))) {
    throw badRequest('Snapshot gagal dimuat karena nomor halaman tidak sah. Pilih halaman mulai dari 1.');
  }
  if (limit !== undefined && (limit !== '10' && limit !== '25' && limit !== '50')) {
    throw badRequest('Snapshot gagal dimuat karena ukuran halaman tidak didukung. Pilih 10, 25, atau 50 baris.');
  }
  return {
    q: typeof q === 'string' ? q.trim() : undefined,
    supplierName: typeof supplierName === 'string' ? supplierName : undefined,
    productName: typeof productName === 'string' ? productName.trim() : undefined,
    page: typeof page === 'string' ? Number(page) : undefined,
    limit: typeof limit === 'string' ? Number(limit) as 10 | 25 | 50 : undefined,
  };
}

function parseDirectoryQuery(query: Record<string, unknown>): MarketplaceDirectoryQueryDto {
  const { q, productQ, supplierId, availability, sort, page, limit } = query;
  for (const search of [q, productQ]) {
    if (search !== undefined && (typeof search !== 'string' || search.length > 255)) {
      throw badRequest('Katalog gagal dimuat. Kata pencarian harus berupa teks hingga 255 karakter. Perpendek kata pencarian lalu coba lagi.');
    }
  }
  if (supplierId !== undefined && !isUuid(supplierId)) {
    throw badRequest('Katalog gagal dimuat karena ID PBF tidak sah. Pilih kembali PBF dari direktori.');
  }
  if (availability !== undefined && availability !== 'ALL' && availability !== 'SELECTABLE' && availability !== 'BLOCKED') {
    throw badRequest('Katalog gagal dimuat karena filter ketersediaan tidak dikenal. Pilih Semua, Bisa dipesan, atau Tidak bisa dipesan.');
  }
  if (sort !== undefined && sort !== 'name' && sort !== 'updated') {
    throw badRequest('Katalog gagal diurutkan. Pilih Nama atau Pembaruan terbaru.');
  }
  if (page !== undefined && (typeof page !== 'string' || !/^[1-9][0-9]{0,8}$/.test(page))) {
    throw badRequest('Katalog gagal dimuat karena nomor halaman tidak sah. Pilih halaman mulai dari 1.');
  }
  if (limit !== undefined && limit !== '10' && limit !== '25' && limit !== '50') {
    throw badRequest('Katalog gagal dimuat karena ukuran halaman tidak tersedia. Pilih 10, 25, atau 50 hasil per halaman.');
  }
  return {
    q: typeof q === 'string' ? q.trim() : undefined,
    productQ: typeof productQ === 'string' ? productQ.trim() : undefined,
    supplierId: typeof supplierId === 'string' ? supplierId.toLowerCase() : undefined,
    availability,
    sort,
    page: page === undefined ? 1 : Number(page),
    limit: limit === undefined ? 25 : Number(limit) as 10 | 25 | 50,
  };
}

function badRequest(message: string): BadRequestException {
  return new BadRequestException({ errorCode: 'BAD_REQUEST', message });
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

function importUuid(value: string): string {
  if (!isUuid(value)) {
    throw badRequest('Publikasi gagal dibuka karena ID impor bukan UUID. Pilih kembali impor yang tersimpan.');
  }
  return value.toLowerCase();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isBoundedList(value: unknown): value is unknown[] {
  return Array.isArray(value) && value.length <= MAX_OFFER_CSV_ROWS;
}

function parsePublishRequest(body: unknown): PublishMarketplaceOfferImportRequestDto {
  if (!isRecord(body) || Object.keys(body).length !== 3) {
    throw badRequest('Publikasi belum diproses karena review dan dua daftar baris wajib disertakan. Buka ulang review dan konfirmasi pilihan.');
  }
  const { reviewToken, publishRowIds, excludeRowIds } = body;
  if (typeof reviewToken !== 'string' || !/^[!-~]{1,128}$/u.test(reviewToken)) {
    throw badRequest('Publikasi belum diproses karena token review tidak sesuai. Muat ulang review dan konfirmasi kembali.');
  }
  if (!isBoundedList(publishRowIds) || !publishRowIds.every(isUuid)
    || !isBoundedList(excludeRowIds) || !excludeRowIds.every(isUuid)) {
    throw badRequest('Daftar publikasi belum dapat dibaca. Setiap daftar menerima paling banyak 2.000 ID baris berbentuk UUID. Buka ulang review dan pilih kembali baris.');
  }
  return {
    reviewToken,
    publishRowIds: publishRowIds.map((id) => id.toLowerCase()),
    excludeRowIds: excludeRowIds.map((id) => id.toLowerCase()),
  };
}

function parseSelectionRequest(body: unknown): ValidateMarketplaceSelectionRequestDto {
  if (!isRecord(body) || Object.keys(body).length !== 3) {
    throw badRequest('Validasi gagal karena asal kebutuhan, daftar kebutuhan, dan pilihan wajib disertakan. Isi kebutuhan dan periksa kembali pilihan.');
  }
  const { origin, requirements, selections } = body;
  if (origin !== 'DEFEKTA' && origin !== 'MARKETPLACE') {
    throw badRequest('Asal kebutuhan harus DEFEKTA atau MARKETPLACE. Buka pilihan dari salah satu halaman tersebut.');
  }
  if (!isBoundedList(requirements) || requirements.length === 0 || !isBoundedList(selections)) {
    throw badRequest('Daftar kebutuhan harus berisi 1 sampai 2.000 baris dan pilihan dibatasi hingga 2.000 baris. Perbarui isi kedua daftar.');
  }
  return {
    origin,
    requirements: requirements.map((item) => {
      if (!isRecord(item) || Object.keys(item).length !== 2 || !isUuid(item.medicineId)
        || typeof item.requestedBaseQty !== 'number' || !Number.isFinite(item.requestedBaseQty)) {
        throw badRequest('Baris kebutuhan tidak lengkap. Pilih obat dari katalog dan masukkan jumlah kebutuhan dalam satuan dasar.');
      }
      return { medicineId: item.medicineId.toLowerCase(), requestedBaseQty: item.requestedBaseQty };
    }),
    selections: selections.map((item) => {
      if (!isRecord(item) || Object.keys(item).length !== 2 || !isUuid(item.offerVersionId)
        || typeof item.quantityPacks !== 'number' || !Number.isFinite(item.quantityPacks)) {
        throw badRequest('Baris pilihan tidak lengkap. Pilih versi penawaran yang tersedia dan masukkan jumlah kemasan.');
      }
      return { offerVersionId: item.offerVersionId.toLowerCase(), quantityPacks: item.quantityPacks };
    }),
  };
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
