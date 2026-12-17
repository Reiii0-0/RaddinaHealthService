import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { basename } from 'node:path';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { DRIZZLE_DB, DrizzleDB } from '../../db';
import {
  marketplaceOfferImportRows,
  marketplaceOfferImports,
  medicines,
  medicineUomConversions,
  supplierProducts,
  supplierOfferPublications,
  supplierOfferVersions,
  suppliers,
  type MarketplaceOfferImportLineRow,
  type SupplierProductRow,
} from '../../db/schema';
import type {
  ConfirmMarketplaceOfferImportMappingRequestDto,
  ConfirmMarketplaceOfferImportMappingResponseDto,
  MarketplaceOfferImportDto,
  MarketplaceOfferImportPreviewDto,
  MarketplaceOfferImportRowDto,
  MarketplaceOfferImportRowStatus,
  MarketplaceOffersResponseDto,
  MarketplacePublicationReviewDto,
  PublishMarketplaceOfferImportRequestDto,
  PublishMarketplaceOfferImportResponseDto,
  ValidateMarketplaceSelectionRequestDto,
  ValidateMarketplaceSelectionResponseDto,
} from '@shared/api-contracts';
import { OfferCsvFileError, parseOfferCsv } from './offer-csv-parser';
import {
  createMappingSnapshot,
  findMappedConversion,
  hasSamePackage,
  normalizeCatalogUnit,
  projectImportRow,
  summarizeImportRows,
  type MappingCatalogMedicine,
  type ProjectedImportRow,
} from './offer-import-mapping';

import {
  enforcePublicationPartition,
  makePublicationReview,
  makeVersionSnapshot,
  publicationRequestHash,
  type ReviewSource,
} from './offer-publication';
import {
  describeOffer,
  validateOfferSelection,
  type OfferContext,
  type OfferSupplier,
  type OfferVersion,
} from './offer-versions';

type ImportReader = Pick<DrizzleDB, 'select' | 'selectDistinctOn'>;
type ParsedFields = Pick<MarketplaceOfferImportRowDto, 'rawCells' | 'values' | 'issues'>;
type ProjectedRow = ProjectedImportRow & { id: string; publishedOfferVersionId: string | null };
const READ_SNAPSHOT = { isolationLevel: 'repeatable read', accessMode: 'read only' } as const;

function skuLockKey(supplierId: string, sku: string): string {
  return JSON.stringify(['marketplace-supplier-product', supplierId, sku]);
}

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
    const safeName = basename(file.originalname.replace(/\\/gu, '/')).slice(0, 255) || 'penawaran.csv';
    const fileSha256 = createHash('sha256').update(file.buffer).digest('hex');
    return this.db.transaction(async (tx) => {
      const [supplier] = await tx
        .select({ id: suppliers.id, name: suppliers.name, isActive: suppliers.isActive })
        .from(suppliers)
        .where(eq(suppliers.id, supplierId))
        .for('share');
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

      const [created] = await tx
        .insert(marketplaceOfferImports)
        .values({
          supplierId: supplier.id,
          uploadedByUserId: userId,
          fileName: safeName,
          fileSha256,
          fileSizeBytes: file.size,
          ...parsed.summary,
        })
        .onConflictDoNothing({
          target: [marketplaceOfferImports.supplierId, marketplaceOfferImports.fileSha256],
        })
        .returning();

      if (!created) {
        const [existing] = await tx
          .select()
          .from(marketplaceOfferImports)
          .where(and(
            eq(marketplaceOfferImports.supplierId, supplier.id),
            eq(marketplaceOfferImports.fileSha256, fileSha256),
          ));
        if (!existing) {
          throw new Error('Offer import uniqueness conflict did not resolve to an existing row.');
        }
        const projected = await this.projectStoredRows(tx, existing.id, supplier.id, true);
        return { reused: true, import: describeImport(existing, supplier, projected) };
      }

      const { products, catalog } = await this.loadMappingContext(tx, supplier.id, parsed.rows, true);
      const rows = parsed.rows.map((row) => {
        const product = row.values ? products.get(row.values.supplierSku) : undefined;
        const medicine = product ? catalog.get(product.medicineId) : undefined;
        const conversion = product ? findMappedConversion(product, medicine) : undefined;
        const mappingSnapshot = (
          row.values && product && medicine && conversion && hasSamePackage(row.values, product)
        ) ? createMappingSnapshot(product, medicine, conversion) : null;
        return {
          stored: { ...row, importId: created.id, mappingSnapshot },
          projected: projectImportRow(row, mappingSnapshot, product, medicine),
        };
      });
      await tx.insert(marketplaceOfferImportRows).values(rows.map(({ stored }) => stored));
      return {
        reused: false,
        import: describeImport(created, supplier, rows.map(({ projected }) => projected)),
      };
    });
  }

  async getOfferImportPreview(
    importId: string,
    page: number,
    limit: number,
    status?: MarketplaceOfferImportRowStatus,
  ): Promise<MarketplaceOfferImportPreviewDto> {
    return this.db.transaction(async (tx) => {
      const { offerImport, supplier } = await this.findImport(tx, importId);
      const projected = await this.projectStoredRows(tx, offerImport.id, supplier.id);
      const matched = status ? projected.filter((row) => row.status === status) : projected;
      const offset = (page - 1) * limit;
      return {
        ...describeImport(offerImport, supplier, projected),
        page,
        limit,
        matchedRows: matched.length,
        rows: matched.slice(offset, offset + limit),
      };
    }, READ_SNAPSHOT);
  }

  async confirmOfferImportMapping(
    importId: string,
    rowId: string,
    userId: string,
    request: ConfirmMarketplaceOfferImportMappingRequestDto,
  ): Promise<ConfirmMarketplaceOfferImportMappingResponseDto> {
    return this.db.transaction(async (tx) => {
      const { offerImport, supplier } = await this.findImport(tx, importId, true);
      const rowKey = and(
        eq(marketplaceOfferImportRows.importId, offerImport.id),
        eq(marketplaceOfferImportRows.id, rowId),
      );
      const [initialRow] = await tx.select().from(marketplaceOfferImportRows).where(rowKey);
      if (!initialRow) {
        throw new NotFoundException({
          errorCode: 'NOT_FOUND',
          message: 'Baris penawaran tidak ditemukan pada impor ini. Buka ulang pratinjau lalu pilih baris dari impor tersebut.',
        });
      }
      if (!supplier.isActive) {
        throw new UnprocessableEntityException({
          errorCode: 'SUPPLIER_INACTIVE',
          message: `Padanan baris ${initialRow.sourceLine} gagal disimpan karena PBF ${supplier.name} berstatus nonaktif. Aktifkan PBF tersebut sebelum mencoba lagi.`,
        });
      }

      const { values } = readCsvFacts(initialRow);
      if (!values) {
        throw new UnprocessableEntityException({
          errorCode: 'IMPORT_ROW_INVALID',
          message: `Padanan untuk baris ${initialRow.sourceLine} gagal disimpan karena CSV memuat ${initialRow.issues.length} galat. Perbaiki baris di file lalu unggah ulang.`,
          details: { sourceLine: initialRow.sourceLine },
        });
      }

      // A new SKU has no product row to lock until its first insert.
      const lockKey = skuLockKey(supplier.id, values.supplierSku);
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`);
      const [active] = await tx.select().from(supplierProducts).where(and(
        eq(supplierProducts.supplierId, supplier.id),
        eq(supplierProducts.supplierSku, values.supplierSku),
      )).for('update');
      const [{ mappingSnapshot }] = await tx
        .select({ mappingSnapshot: marketplaceOfferImportRows.mappingSnapshot })
        .from(marketplaceOfferImportRows)
        .where(rowKey);

      const catalogUnitNameKey = normalizeCatalogUnit(request.catalogUnitName);
      const revision = active?.mappingRevision ?? null;
      const selectionMatches = active?.medicineId === request.medicineId &&
        active.catalogUnitNameKey === catalogUnitNameKey &&
        active.baseUnit === request.expectedBaseUnit &&
        active.multiplierToBase === request.expectedMultiplierToBase;
      const packageMatches = active !== undefined && hasSamePackage(active, values);
      const currentSnapshot = active !== undefined &&
        mappingSnapshot?.supplierProductId === active.id &&
        mappingSnapshot.confirmedMappingRevision === revision;
      const retry = active !== undefined && currentSnapshot && selectionMatches && packageMatches &&
        request.expectedMappingRevision === (active.mappingRevision === 1 ? null : active.mappingRevision - 1);
      if (request.expectedMappingRevision !== revision && !retry) {
        throw new ConflictException({
          errorCode: 'MAPPING_REVISION_CONFLICT',
          message: `Padanan baris ${initialRow.sourceLine} gagal disimpan. Revisi aktif ${revision ?? 'belum ada'}, sedangkan revisi yang dikirim ${request.expectedMappingRevision ?? 'belum ada'}. Muat ulang pratinjau dan periksa padanan aktif.`,
          details: { sourceLine: initialRow.sourceLine, mappingRevision: revision },
        });
      }

      const observedAt = new Date(values.observedAt);
      if (active && !packageMatches && observedAt <= active.observedAt) {
        throw new ConflictException({
          errorCode: 'STALE_PACKAGE_OBSERVATION',
          message: `Perubahan kemasan pada baris ${initialRow.sourceLine} gagal disimpan. Observasi ${values.observedAt} harus lebih baru dari ${active.observedAt.toISOString()}. Gunakan CSV dengan observasi yang lebih baru.`,
          details: {
            sourceLine: initialRow.sourceLine,
            observedAt: values.observedAt,
            activeObservedAt: active.observedAt.toISOString(),
            mappingRevision: revision,
          },
        });
      }

      const catalog = await this.loadCatalog(tx, [request.medicineId], true);
      const medicine = catalog.get(request.medicineId);
      if (!medicine?.isActive && !retry) {
        throw new UnprocessableEntityException({
          errorCode: 'MEDICINE_NOT_ACTIVE',
          message: `Padanan baris ${initialRow.sourceLine} gagal disimpan karena obat yang dipilih tidak aktif atau tidak tersedia. Pilih obat aktif dari Katalog Obat.`,
          details: { sourceLine: initialRow.sourceLine, medicineId: request.medicineId },
        });
      }
      const conversion = medicine?.isActive ? medicine.conversions.get(catalogUnitNameKey) : undefined;
      if (!medicine || !conversion ||
        conversion.multiplierToBase !== request.expectedMultiplierToBase ||
        medicine.baseUnit !== request.expectedBaseUnit
      ) {
        throw new ConflictException({
          errorCode: 'CATALOG_CONVERSION_CHANGED',
          message: `Padanan baris ${initialRow.sourceLine} gagal disimpan karena konversi ${request.catalogUnitName} dengan pengali ${request.expectedMultiplierToBase} ${request.expectedBaseUnit} sudah berubah atau tidak tersedia. Muat ulang detail obat lalu pilih konversi yang berlaku.`,
          details: {
            sourceLine: initialRow.sourceLine,
            mappingRevision: revision,
            baseUnit: medicine?.baseUnit ?? null,
            catalogMultiplierToBase: conversion?.multiplierToBase ?? null,
          },
        });
      }
      if (conversion.multiplierToBase !== values.unitsPerPack) {
        throw new UnprocessableEntityException({
          errorCode: 'PACK_SIZE_MISMATCH',
          message: `Isi kemasan pada baris ${initialRow.sourceLine} adalah ${values.unitsPerPack} ${medicine.baseUnit}. Konversi katalog ${conversion.unitName} berisi ${conversion.multiplierToBase} ${medicine.baseUnit}. Pilih atau tambahkan konversi ${values.unitsPerPack} ${medicine.baseUnit} di Katalog Obat.`,
          details: {
            sourceLine: initialRow.sourceLine,
            supplierUnitsPerPack: values.unitsPerPack,
            catalogMultiplierToBase: conversion.multiplierToBase,
            mappingRevision: revision,
          },
        });
      }

      if (!currentSnapshot || !selectionMatches || !packageMatches) {
        let product = active;
        if (!product || !selectionMatches || !packageMatches) {
          const changedAt = new Date();
          const mapping = {
            medicineId: medicine.id,
            catalogUnitNameKey,
            baseUnit: medicine.baseUnit,
            multiplierToBase: conversion.multiplierToBase,
            packageLabel: values.packageLabel,
            unitsPerPack: values.unitsPerPack,
            observedAt: active && packageMatches ? active.observedAt : observedAt,
            mappingRevision: (revision ?? 0) + 1,
            confirmedByUserId: userId,
            confirmedAt: changedAt,
            updatedAt: changedAt,
          };
          [product] = active
            ? await tx.update(supplierProducts).set(mapping)
              .where(eq(supplierProducts.id, active.id)).returning()
            : await tx.insert(supplierProducts).values({
              ...mapping,
              supplierId: supplier.id,
              supplierSku: values.supplierSku,
            }).returning();
        }
        await tx.update(marketplaceOfferImportRows)
          .set({ mappingSnapshot: createMappingSnapshot(product, medicine, conversion) })
          .where(rowKey);
      }

      const projected = await this.projectStoredRows(tx, offerImport.id, supplier.id);
      const row = projected.find((candidate) => candidate.id === initialRow.id);
      if (!row) throw new Error('Confirmed row not found in offer import projection.');
      return { importId: offerImport.id, row, summary: summarizeImportRows(projected) };
    });
  }

  getPublicationReview(importId: string): Promise<MarketplacePublicationReviewDto> {
    return this.db.transaction(async (tx) => {
      const { offerImport, supplier } = await this.findImport(tx, importId);
      const { review } = await this.buildPublicationReview(tx, offerImport.id, supplier);
      return review;
    }, READ_SNAPSHOT);
  }

  publishOfferImport(
    importId: string,
    userId: string,
    idempotencyKey: string,
    request: PublishMarketplaceOfferImportRequestDto,
  ): Promise<{ reused: boolean; result: PublishMarketplaceOfferImportResponseDto }> {
    const requestHash = publicationRequestHash(request);
    return this.db.transaction(async (tx) => {
      const importLock = JSON.stringify(['marketplace-publication', importId]);
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${importLock}, 0))`);
      const [previous] = await tx.select({
        requestHash: supplierOfferPublications.requestHash,
        result: supplierOfferPublications.result,
      }).from(supplierOfferPublications).where(and(
        eq(supplierOfferPublications.importId, importId),
        eq(supplierOfferPublications.idempotencyKey, idempotencyKey),
      ));

      if (previous) {
        if (previous.requestHash !== requestHash) {
          throw new ConflictException({
            errorCode: 'IDEMPOTENCY_KEY_CONFLICT',
            message: 'Publikasi gagal karena kunci ini sudah dipakai untuk pilihan baris lain. Buka review terbaru dan gunakan kunci baru untuk konfirmasi baru.',
          });
        }
        return { reused: true, result: previous.result };
      }

      const { offerImport, supplier } = await this.findImport(tx, importId, true);
      const stored = await this.readStoredRows(tx, offerImport.id);
      const lockKeys = [...new Set(stored.flatMap(({ values }) =>
        values ? [skuLockKey(supplier.id, values.supplierSku)] : [],
      ))].sort();
      if (lockKeys.length > 0) {
        await tx.execute(sql`
          select pg_advisory_xact_lock(hashtextextended(sku_key, 0))
          from jsonb_array_elements_text(${JSON.stringify(lockKeys)}::jsonb)
            with ordinality as sku_keys(sku_key, position)
          order by position
        `);
      }

      const { review, sources } = await this.buildPublicationReview(tx, offerImport.id, supplier, true);
      if (review.reviewToken !== request.reviewToken) {
        throw new ConflictException({
          errorCode: 'PUBLICATION_REVIEW_STALE',
          message: 'Publikasi dibatalkan karena penawaran atau padanan berubah setelah review dibuka. Muat ulang review dan konfirmasi pilihan terbaru.',
        });
      }
      enforcePublicationPartition(request, review.rows);

      const publicationId = randomUUID();
      const publishedAt = new Date();
      const rowsToPublish = new Set(request.publishRowIds);
      const versionIds = new Map(request.publishRowIds.map((rowId) => [rowId, randomUUID()]));
      const result: PublishMarketplaceOfferImportResponseDto = {
        publicationId,
        importId: offerImport.id,
        publishedAt: publishedAt.toISOString(),
        published: review.rows.filter((row) => rowsToPublish.has(row.rowId)).map((row) => ({
          rowId: row.rowId,
          offerVersionId: versionIds.get(row.rowId)!,
          effectAtPublication: row.decision === 'HISTORY_ONLY' ? 'HISTORY_ONLY' : 'CURRENT',
        })),
        excludedRowIds: [...request.excludeRowIds],
      };

      await tx.insert(supplierOfferPublications).values({
        id: publicationId,
        importId: offerImport.id,
        idempotencyKey,
        requestHash,
        publishedByUserId: userId,
        publishedAt,
        result,
      });
      const versions = sources.filter((row) => rowsToPublish.has(row.id)).map((row) =>
        makeVersionSnapshot(versionIds.get(row.id)!, publicationId, offerImport.id, supplier.id, row),
      );
      for (let offset = 0; offset < versions.length; offset += 500) {
        await tx.insert(supplierOfferVersions).values(versions.slice(offset, offset + 500));
      }
      return { reused: false, result };
    }, { isolationLevel: 'read committed' });
  }

  listOffers(medicineId: string): Promise<MarketplaceOffersResponseDto> {
    return this.db.transaction(async (tx) => {
      const catalog = await this.loadCatalog(tx, [medicineId], false);
      const medicine = catalog.get(medicineId);
      if (!medicine) {
        throw new NotFoundException({
          errorCode: 'NOT_FOUND',
          message: 'Penawaran tidak dapat dimuat karena obat tidak ditemukan. Pilih obat yang tersedia di Katalog Obat.',
        });
      }

      const identities = tx.selectDistinct({ id: supplierOfferVersions.supplierProductId })
        .from(supplierOfferVersions).where(eq(supplierOfferVersions.medicineId, medicineId));
      const latest = await tx.selectDistinctOn([supplierOfferVersions.supplierProductId])
        .from(supplierOfferVersions).where(inArray(supplierOfferVersions.supplierProductId, identities))
        .orderBy(...latestOfferOrder());
      const versions = latest.filter((version) => version.medicineId === medicineId);
      const context = await this.loadOfferContext(tx, versions, catalog);
      const asOf = new Date();
      return {
        medicineId,
        baseUnit: medicine.baseUnit,
        asOf: asOf.toISOString(),
        offers: versions.map((version) => describeOffer(version, context, asOf))
          .sort((left, right) =>
            left.supplierName.localeCompare(right.supplierName, 'id') ||
            left.supplierSku.localeCompare(right.supplierSku, 'id'),
          ),
      };
    }, READ_SNAPSHOT);
  }

  validateSelection(request: ValidateMarketplaceSelectionRequestDto): Promise<ValidateMarketplaceSelectionResponseDto> {
    return this.db.transaction(async (tx) => {
      const versions = request.selections.length > 0
        ? await tx.select().from(supplierOfferVersions).where(inArray(
          supplierOfferVersions.id,
          [...new Set(request.selections.map((selection) => selection.offerVersionId))],
        ))
        : [];
      const latest = await this.loadLatestVersions(tx, versions.map((version) => version.supplierProductId));
      const medicineIds = new Set([
        ...request.requirements.map((requirement) => requirement.medicineId),
        ...versions.map((version) => version.medicineId),
      ]);
      const catalog = await this.loadCatalog(tx, [...medicineIds], false);
      const context = await this.loadOfferContext(tx, versions, catalog);
      return validateOfferSelection(
        request,
        new Map(versions.map((version) => [version.id, version])),
        latest,
        context,
        new Date(),
      );
    }, READ_SNAPSHOT);
  }

  private async loadOfferContext(
    tx: ImportReader,
    versions: readonly OfferVersion[],
    catalog: ReadonlyMap<string, MappingCatalogMedicine>,
  ): Promise<OfferContext> {
    if (versions.length === 0) return { catalog, products: new Map(), suppliers: new Map() };
    const productIds = [...new Set(versions.map((version) => version.supplierProductId))];
    const supplierIds = [...new Set(versions.map((version) => version.supplierId))];
    const products = await tx.select().from(supplierProducts).where(inArray(supplierProducts.id, productIds));
    const currentSuppliers = await tx.select({
      id: suppliers.id, name: suppliers.name, isActive: suppliers.isActive,
    }).from(suppliers).where(inArray(suppliers.id, supplierIds));
    return {
      catalog,
      products: new Map(products.map((product) => [product.id, product])),
      suppliers: new Map(currentSuppliers.map((supplier) => [supplier.id, supplier])),
    };
  }

  private async loadLatestVersions(tx: ImportReader, productIds: string[]): Promise<Map<string, OfferVersion>> {
    if (productIds.length === 0) return new Map();
    const versions = await tx.selectDistinctOn([supplierOfferVersions.supplierProductId])
      .from(supplierOfferVersions)
      .where(inArray(supplierOfferVersions.supplierProductId, [...new Set(productIds)]))
      .orderBy(...latestOfferOrder());
    return new Map(versions.map((version) => [version.supplierProductId, version]));
  }

  private async buildPublicationReview(
    tx: ImportReader,
    importId: string,
    supplier: OfferSupplier,
    lock = false,
  ): Promise<{ review: MarketplacePublicationReviewDto; sources: ReviewSource[] }> {
    const { sources, productIds } = await this.projectPublicationRows(tx, importId, supplier.id, lock);
    const latest = await this.loadLatestVersions(tx, productIds);
    const [latestPublication] = await tx.select({ result: supplierOfferPublications.result })
      .from(supplierOfferVersions)
      .innerJoin(supplierOfferPublications, eq(supplierOfferPublications.id, supplierOfferVersions.publicationId))
      .where(eq(supplierOfferVersions.importId, importId))
      .orderBy(desc(supplierOfferVersions.publicationOrder))
      .limit(1);
    const review = makePublicationReview(importId, supplier, sources, latest, latestPublication?.result ?? null);
    return { review, sources };
  }

  private async findImport(tx: ImportReader, importId: string, lockSupplier = false) {
    const query = tx
      .select({
        offerImport: {
          id: marketplaceOfferImports.id,
          fileName: marketplaceOfferImports.fileName,
          uploadedAt: marketplaceOfferImports.uploadedAt,
        },
        supplier: { id: suppliers.id, name: suppliers.name, isActive: suppliers.isActive },
      })
      .from(marketplaceOfferImports)
      .innerJoin(suppliers, eq(marketplaceOfferImports.supplierId, suppliers.id))
      .where(eq(marketplaceOfferImports.id, importId));

    const [result] = await (lockSupplier ? query.for('share', { of: suppliers }) : query);
    if (!result) {
      throw new NotFoundException({
        errorCode: 'NOT_FOUND',
        message: 'Impor penawaran tidak ditemukan pada apotek ini. Periksa ID impor atau pilih impor yang tersimpan.',
      });
    }
    return result;
  }

  private async projectStoredRows(
    tx: ImportReader,
    importId: string,
    supplierId: string,
    lockContext = false,
  ): Promise<ProjectedRow[]> {
    const { sources } = await this.projectPublicationRows(tx, importId, supplierId, lockContext);
    return sources.map(({ mappingSnapshot, supplierProductId, ...row }) => row);
  }

  private async readStoredRows(tx: ImportReader, importId: string) {
    const rows = await tx.select().from(marketplaceOfferImportRows)
      .where(eq(marketplaceOfferImportRows.importId, importId))
      .orderBy(asc(marketplaceOfferImportRows.sourceLine));
    return rows.map((row) => ({
      id: row.id,
      sourceLine: row.sourceLine,
      mappingSnapshot: row.mappingSnapshot,
      ...readCsvFacts(row),
    }));
  }

  private async projectPublicationRows(tx: ImportReader, importId: string, supplierId: string, lock: boolean) {
    const rows = await this.readStoredRows(tx, importId);
    const { products, catalog } = await this.loadMappingContext(tx, supplierId, rows, lock);
    const published = await tx.select({
      id: supplierOfferVersions.id,
      importRowId: supplierOfferVersions.importRowId,
    }).from(supplierOfferVersions).where(eq(supplierOfferVersions.importId, importId));
    const publishedIds = new Map(published.map((version) => [version.importRowId, version.id]));
    const sources: ReviewSource[] = rows.map(({ id, mappingSnapshot, ...row }) => {
      const product = row.values ? products.get(row.values.supplierSku) : undefined;
      const medicine = product ? catalog.get(product.medicineId) : undefined;
      return {
        id,
        ...projectImportRow(row, mappingSnapshot, product, medicine),
        mappingSnapshot,
        supplierProductId: product?.id ?? null,
        publishedOfferVersionId: publishedIds.get(id) ?? null,
      };
    });
    return { sources, productIds: [...products.values()].map((product) => product.id) };
  }

  private async loadMappingContext(
    tx: ImportReader,
    supplierId: string,
    rows: readonly Pick<ParsedFields, 'values'>[],
    lock = false,
  ) {
    const supplierSkus = rows.flatMap((row) => row.values ? [row.values.supplierSku] : []);
    const products = new Map<string, SupplierProductRow>();
    if (supplierSkus.length > 0) {
      const query = tx.select().from(supplierProducts).where(and(
        eq(supplierProducts.supplierId, supplierId),
        inArray(supplierProducts.supplierSku, supplierSkus),
      )).orderBy(asc(supplierProducts.supplierSku));
      for (const product of await (lock ? query.for('share') : query)) {
        products.set(product.supplierSku, product);
      }
    }
    const medicineIds = new Set(Array.from(products.values(), (product) => product.medicineId));
    const catalog = await this.loadCatalog(tx, [...medicineIds], lock);
    return { products, catalog };
  }

  private async loadCatalog(
    tx: ImportReader,
    medicineIds: string[],
    lock: boolean,
  ): Promise<Map<string, MappingCatalogMedicine>> {
    const catalog = new Map<string, MappingCatalogMedicine>();
    if (medicineIds.length === 0) return catalog;

    const query = tx.select({
      id: medicines.id,
      sku: medicines.sku,
      name: medicines.name,
      baseUnit: medicines.baseUnit,
      isActive: medicines.isActive,
    }).from(medicines).where(inArray(medicines.id, medicineIds)).orderBy(asc(medicines.id));
    for (const medicine of await (lock ? query.for('share') : query)) {
      catalog.set(medicine.id, { ...medicine, conversions: new Map(), ambiguousConversions: new Set() });
    }
    const conversions = await tx.select({
      medicineId: medicineUomConversions.medicineId,
      unitName: medicineUomConversions.unitName,
      multiplierToBase: medicineUomConversions.multiplierToBase,
    }).from(medicineUomConversions).where(inArray(medicineUomConversions.medicineId, medicineIds));

    for (const { medicineId, unitName, multiplierToBase } of conversions) {
      const medicine = catalog.get(medicineId);
      if (!medicine) continue;
      const key = normalizeCatalogUnit(unitName);
      if (medicine.ambiguousConversions.has(key)) continue;
      if (medicine.conversions.has(key)) {
        medicine.conversions.delete(key);
        medicine.ambiguousConversions.add(key);
        continue;
      }
      medicine.conversions.set(key, { unitName, multiplierToBase });
    }
    return catalog;
  }
}

function latestOfferOrder() {
  return [
    asc(supplierOfferVersions.supplierProductId),
    desc(supplierOfferVersions.observedAt),
    desc(supplierOfferVersions.publicationOrder),
  ];
}

function readCsvFacts(row: MarketplaceOfferImportLineRow): ParsedFields {
  return {
    rawCells: row.rawCells as ParsedFields['rawCells'],
    values: row.values as ParsedFields['values'],
    issues: row.issues as ParsedFields['issues'],
  };
}

function describeImport(
  offerImport: { id: string; fileName: string; uploadedAt: Date },
  supplier: { id: string; name: string },
  rows: readonly Pick<ProjectedImportRow, 'status'>[],
): MarketplaceOfferImportDto {
  return {
    id: offerImport.id,
    supplier: { id: supplier.id, name: supplier.name },
    fileName: offerImport.fileName,
    uploadedAt: offerImport.uploadedAt.toISOString(),
    status: 'PREVIEW_READY',
    summary: summarizeImportRows(rows),
  };
}
