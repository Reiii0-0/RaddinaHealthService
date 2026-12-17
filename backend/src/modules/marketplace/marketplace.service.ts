import {
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { basename } from 'node:path';
import { and, asc, count, eq } from 'drizzle-orm';
import { DRIZZLE_DB, DrizzleDB } from '../../db';
import {
  marketplaceOfferImportRows,
  marketplaceOfferImports,
  suppliers,
} from '../../db/schema';
import type {
  MarketplaceOfferImportDto,
  MarketplaceOfferImportPreviewDto,
  MarketplaceOfferImportRowStatus,
  MarketplaceCsvHeader,
} from '@shared/api-contracts';
import { OfferCsvFileError, parseOfferCsv } from './offer-csv-parser';

export interface OfferImportResult {
  import: MarketplaceOfferImportDto;
  reused: boolean;
}

@Injectable()
export class MarketplaceService {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {}

  async createOfferImport(
    supplierId: string,
    userId: string,
    file: Express.Multer.File,
  ): Promise<OfferImportResult> {
    const [supplier] = await this.db
      .select({ id: suppliers.id, name: suppliers.name, isActive: suppliers.isActive })
      .from(suppliers)
      .where(eq(suppliers.id, supplierId))
      .limit(1);
    if (!supplier) {
      throw new NotFoundException({
        errorCode: 'NOT_FOUND',
        message: 'PBF yang dipilih tidak ditemukan pada apotek ini. Pilih PBF yang terdaftar lalu unggah ulang.',
      });
    }
    if (!supplier.isActive) {
      throw new UnprocessableEntityException({
        errorCode: 'SUPPLIER_INACTIVE',
        message: `PBF ${supplier.name} berstatus nonaktif saat unggah. Aktifkan PBF atau pilih PBF aktif lalu unggah ulang.`,
      });
    }

    let parsed;
    try {
      parsed = parseOfferCsv(file.buffer);
    } catch (error) {
      if (error instanceof OfferCsvFileError) {
        throw new UnprocessableEntityException({
          errorCode: 'CSV_FILE_INVALID',
          message: 'Struktur file CSV tidak dapat diproses. Perbaiki isu file yang tercantum lalu unggah ulang.',
          details: { issues: error.issues },
        });
      }
      throw error;
    }

    const safeName = basename(file.originalname.replace(/\\/gu, '/')).slice(0, 255) || 'penawaran.csv';
    const fileSha256 = createHash('sha256').update(file.buffer).digest('hex');
    const result = await this.db.transaction(async (tx) => {
      const [created] = await tx
        .insert(marketplaceOfferImports)
        .values({
          supplierId,
          uploadedByUserId: userId,
          fileName: safeName,
          fileSha256,
          fileSizeBytes: file.size,
          totalRows: parsed.summary.totalRows,
          validUnmappedRows: parsed.summary.validUnmappedRows,
          invalidRows: parsed.summary.invalidRows,
        })
        .onConflictDoNothing({ target: [marketplaceOfferImports.supplierId, marketplaceOfferImports.fileSha256] })
        .returning();

      if (!created) {
        const [existing] = await tx
          .select()
          .from(marketplaceOfferImports)
          .where(and(
            eq(marketplaceOfferImports.supplierId, supplierId),
            eq(marketplaceOfferImports.fileSha256, fileSha256),
          ))
          .limit(1);
        if (!existing) {
          throw new Error('Offer import uniqueness conflict did not resolve to an existing row.');
        }
        return { row: existing, reused: true };
      }

      if (parsed.rows.length > 0) {
        await tx.insert(marketplaceOfferImportRows).values(
          parsed.rows.map((row) => ({
            importId: created.id,
            sourceLine: row.sourceLine,
            status: row.status,
            rawCells: row.rawCells,
            values: row.values,
            issues: row.issues,
          })),
        );
      }
      return { row: created, reused: false };
    });

    return {
      reused: result.reused,
      import: {
        id: result.row.id,
        supplier: { id: supplier.id, name: supplier.name },
        fileName: result.row.fileName,
        uploadedAt: result.row.uploadedAt.toISOString(),
        status: 'PREVIEW_READY',
        summary: {
          totalRows: result.row.totalRows,
          validUnmappedRows: result.row.validUnmappedRows,
          invalidRows: result.row.invalidRows,
        },
      },
    };
  }

  async getOfferImportPreview(
    importId: string,
    page: number,
    limit: number,
    status?: MarketplaceOfferImportRowStatus,
  ): Promise<MarketplaceOfferImportPreviewDto> {
    const [importRow] = await this.db
      .select({
        id: marketplaceOfferImports.id,
        supplierId: suppliers.id,
        supplierName: suppliers.name,
        fileName: marketplaceOfferImports.fileName,
        uploadedAt: marketplaceOfferImports.uploadedAt,
        totalRows: marketplaceOfferImports.totalRows,
        validUnmappedRows: marketplaceOfferImports.validUnmappedRows,
        invalidRows: marketplaceOfferImports.invalidRows,
      })
      .from(marketplaceOfferImports)
      .innerJoin(suppliers, eq(marketplaceOfferImports.supplierId, suppliers.id))
      .where(eq(marketplaceOfferImports.id, importId))
      .limit(1);
    if (!importRow) {
      throw new NotFoundException({
        errorCode: 'NOT_FOUND',
        message: 'Impor penawaran tidak ditemukan pada apotek ini. Periksa ID impor atau pilih impor yang tersimpan.',
      });
    }

    const filters = [eq(marketplaceOfferImportRows.importId, importId)];
    if (status) filters.push(eq(marketplaceOfferImportRows.status, status));
    const where = and(...filters);
    const [{ value: matchedRows }] = await this.db
      .select({ value: count() })
      .from(marketplaceOfferImportRows)
      .where(where);
    const pageRows = await this.db
      .select()
      .from(marketplaceOfferImportRows)
      .where(where)
      .orderBy(asc(marketplaceOfferImportRows.sourceLine))
      .limit(limit)
      .offset((page - 1) * limit);

    return {
      id: importRow.id,
      supplier: { id: importRow.supplierId, name: importRow.supplierName },
      fileName: importRow.fileName,
      uploadedAt: importRow.uploadedAt.toISOString(),
      status: 'PREVIEW_READY',
      summary: {
        totalRows: importRow.totalRows,
        validUnmappedRows: importRow.validUnmappedRows,
        invalidRows: importRow.invalidRows,
      },
      page,
      limit,
      matchedRows: Number(matchedRows),
      rows: pageRows.map((row) => ({
        id: row.id,
        sourceLine: row.sourceLine,
        status: row.status as MarketplaceOfferImportRowStatus,
        rawCells: row.rawCells as Record<MarketplaceCsvHeader, string | null>,
        values: row.values as MarketplaceOfferImportPreviewDto['rows'][number]['values'],
        issues: row.issues as MarketplaceOfferImportPreviewDto['rows'][number]['issues'],
      })),
    };
  }
}
