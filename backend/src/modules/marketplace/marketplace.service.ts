import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { basename } from 'node:path';
import { and, asc, count, desc, eq, ilike, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { db as centralDb, DRIZZLE_DB, DrizzleDB } from '../../db';
import type { JwtUserPayload } from '../../common';
import {
  marketplacePurchaseIssueAttempts,
  marketplacePurchaseRequestGroups,
  marketplacePurchaseRequestRequirements,
  marketplacePurchaseRequests,
  marketplacePurchaseReviews,
  marketplaceOfferImportRows,
  marketplaceOfferImports,
  medicines,
  medicineUomConversions,
  supplierProducts,
  supplierOfferPublications,
  supplierOfferVersions,
  suppliers,
  purchaseOrderItems,
  marketplaceReferenceSnapshotRows,
  type MarketplacePurchaseReviewSnapshot,
  type MarketplaceOfferImportLineRow,
  type SupplierProductRow,
} from '../../db/operational.schema';
import { PurchaseOrdersService, type MarketplacePurchaseOrderItemSnapshot } from '../procurement/purchase-orders.service';
import type { CreatePurchaseOrderDto } from '../procurement/dto/create-purchase-order.dto';
import { InvoicesService } from '../invoices/invoices.service';
import type {
  ConfirmMarketplaceOfferImportMappingRequestDto,
  ConfirmMarketplaceOfferImportMappingResponseDto,
  MarketplaceOfferImportDto,
  MarketplaceOfferImportPreviewDto,
  MarketplaceOfferImportRowDto,
  MarketplaceOfferImportRowStatus,
  MarketplaceOffersResponseDto,
  MarketplaceCatalogResponseDto,
  MarketplaceReferenceSnapshotQueryDto,
  MarketplaceReferenceSnapshotResponseDto,
  MarketplaceDirectoryQueryDto,
  MarketplaceSupplierDirectoryResponseDto,
  MarketplacePurchaseReviewRequestDto,
  MarketplacePurchaseReviewDto,
  MarketplacePurchaseRequestDto,
  MarketplacePurchaseRequestGroupDto,
  MarketplacePurchaseIssueStatus,
  MarketplacePurchaseEmailStatus,
  MarketplacePurchaseGroupIssueDto,
  MarketplacePurchaseReviewItemDto,
  MarketplacePurchaseReviewDraftDto,
  MarketplacePurchaseRequirementProgressDto,
  IssueMarketplacePurchaseRequestResponseDto,
  MarketplacePublicationReviewDto,
  PublishMarketplaceOfferImportRequestDto,
  PublishMarketplaceOfferImportResponseDto,
  ValidateMarketplaceSelectionRequestDto,
  ValidateMarketplaceSelectionResponseDto,
} from '@shared/api-contracts';
import { OfferCsvFileError, parseOfferCsv } from './offer-csv-parser';
import { catalogPage, supplierDirectoryPage, type DirectoryOffer } from './marketplace-directory';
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
export const FARMACARE_REFERENCE_SNAPSHOT_KEY = 'farmacare-outlet-8947-2026-12-21';

function skuLockKey(supplierId: string, sku: string): string {
  return JSON.stringify(['marketplace-supplier-product', supplierId, sku]);
}

export interface OfferImportResult {
  import: MarketplaceOfferImportDto;
  reused: boolean;
}

@Injectable()
export class MarketplaceService {
  constructor(
    @Inject(DRIZZLE_DB) private readonly db: DrizzleDB,
    private readonly purchaseOrdersService: PurchaseOrdersService,
    private readonly invoicesService: InvoicesService,
  ) {}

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

  async createPurchaseReview(
    request: MarketplacePurchaseReviewRequestDto,
    pharmacist: JwtUserPayload,
  ): Promise<MarketplacePurchaseReviewDto> {
    const normalized = normalizePurchaseReviewRequest(request);
    return this.db.transaction(async (tx) => {
      let requestId: string | null = null;
      let origin: 'DEFEKTA' | 'MARKETPLACE';
      let requirements: Array<{ medicineId: string; requestedBaseQty: number }>;
      const alreadyIssuedSupplierIds = new Set<string>();

      if ('requestId' in request) {
        requestId = request.requestId;
        const [purchaseRequest] = await tx.select().from(marketplacePurchaseRequests).where(and(
          eq(marketplacePurchaseRequests.id, requestId),
          eq(marketplacePurchaseRequests.pharmacistId, pharmacist.id),
        )).for('share');
        if (!purchaseRequest) {
          throw new NotFoundException({
            errorCode: 'NOT_FOUND',
            message: 'Kebutuhan marketplace tidak ditemukan untuk apoteker ini. Buka kembali Pesanan terbaru dan pilih kebutuhan yang belum selesai.',
          });
        }
        origin = purchaseRequest.origin as 'DEFEKTA' | 'MARKETPLACE';

        const activeAttempts = await tx.select({
          id: marketplacePurchaseIssueAttempts.id,
        }).from(marketplacePurchaseIssueAttempts).where(and(
          eq(marketplacePurchaseIssueAttempts.requestId, requestId),
          eq(marketplacePurchaseIssueAttempts.state, 'IN_PROGRESS'),
        ));
        if (activeAttempts.length > 0) {
          throw new ConflictException({
            errorCode: 'ISSUE_IN_PROGRESS',
            message: 'Penerbitan kebutuhan masih memiliki percobaan yang belum selesai. Muat ulang kebutuhan dan ulangi kunci penerbitan yang sama sebelum membuat review lanjutan.',
          });
        }

        const requirementRows = await tx.select({
          medicineId: marketplacePurchaseRequestRequirements.medicineId,
          medicineName: medicines.name,
          requestedBaseQty: marketplacePurchaseRequestRequirements.requestedBaseQty,
        }).from(marketplacePurchaseRequestRequirements)
          .innerJoin(medicines, eq(marketplacePurchaseRequestRequirements.medicineId, medicines.id))
          .where(eq(marketplacePurchaseRequestRequirements.requestId, requestId));
        const orderedRows = await tx.select({
          medicineId: marketplacePurchaseRequestRequirements.medicineId,
          orderedBaseQty: sql<number>`coalesce(sum(${purchaseOrderItems.orderedBaseQty}), 0)::int`,
        }).from(marketplacePurchaseRequestRequirements)
          .leftJoin(purchaseOrderItems, eq(purchaseOrderItems.marketplaceRequirementId, marketplacePurchaseRequestRequirements.id))
          .where(eq(marketplacePurchaseRequestRequirements.requestId, requestId))
          .groupBy(marketplacePurchaseRequestRequirements.medicineId);
        const orderedByMedicine = new Map(orderedRows.map((row) => [row.medicineId, row.orderedBaseQty]));
        requirements = requirementRows.map((row) => ({
          medicineId: row.medicineId,
          requestedBaseQty: Math.max(0, row.requestedBaseQty - (orderedByMedicine.get(row.medicineId) ?? 0)),
        })).filter((row) => row.requestedBaseQty > 0);
        if (requirements.length === 0) {
          throw new ConflictException({
            errorCode: 'REQUEST_ALREADY_ORDERED',
            message: 'Review lanjutan tidak dapat dibuat karena seluruh kebutuhan sudah memiliki SP. Buka detail kebutuhan untuk memeriksa progres tiap PBF.',
          });
        }

        const issuedGroups = await tx.select({ supplierId: marketplacePurchaseRequestGroups.supplierId })
          .from(marketplacePurchaseRequestGroups)
          .where(and(
            eq(marketplacePurchaseRequestGroups.requestId, requestId),
            isNotNull(marketplacePurchaseRequestGroups.purchaseOrderId),
          ));
        for (const group of issuedGroups) alreadyIssuedSupplierIds.add(group.supplierId);
      } else {
        origin = request.origin;
        requirements = request.requirements;
      }

      const versions = request.selections.length > 0
        ? await tx.select().from(supplierOfferVersions).where(inArray(
          supplierOfferVersions.id,
          [...new Set(request.selections.map((selection) => selection.offerVersionId))],
        ))
        : [];
      const latest = await this.loadLatestVersions(tx, versions.map((version) => version.supplierProductId));
      const medicineIds = [...new Set([
        ...requirements.map((requirement) => requirement.medicineId),
        ...versions.map((version) => version.medicineId),
      ])];
      const catalog = await this.loadCatalog(tx, medicineIds, false);
      const context = await this.loadOfferContext(tx, versions, catalog);
      const selectionRequest: ValidateMarketplaceSelectionRequestDto = {
        origin,
        requirements,
        selections: request.selections,
      };
      const validation = validateOfferSelection(
        selectionRequest,
        new Map(versions.map((version) => [version.id, version])),
        latest,
        context,
        new Date(),
      );
      if (!validation.readyForSpReview) {
        throw new UnprocessableEntityException({
          errorCode: 'SELECTION_INCOMPLETE',
          message: 'Review SP belum dapat disimpan karena masih ada kebutuhan yang belum dialokasikan. Tambahkan penawaran sampai sisa kebutuhan 0 lalu validasi kembali.',
          details: { requirements: validation.requirements },
        });
      }
      if (validation.selections.some((selection) => selection.allocatedBaseQty > 1_000_000)) {
        throw new UnprocessableEntityException({
          errorCode: 'PURCHASE_ORDER_LINE_TOO_LARGE',
          message: 'Review SP belum dapat disimpan karena satu baris melebihi batas RHS 1.000.000 satuan dasar. Bagi kebutuhan menjadi kelompok pesanan yang lebih kecil.',
        });
      }
      const selectedSupplierIds = new Set(validation.selections.map((selection) => selection.supplierId));
      if ([...selectedSupplierIds].some((supplierId) => alreadyIssuedSupplierIds.has(supplierId))) {
        throw new ConflictException({
          errorCode: 'SUPPLIER_ALREADY_ORDERED',
          message: 'Review lanjutan memuat PBF yang sudah memiliki SP dalam kebutuhan ini. Hapus PBF tersebut dan pilih pemasok lain untuk sisa kuantitas.',
        });
      }

      const requirementFacts = validation.requirements.map((requirement) => {
        const medicine = catalog.get(requirement.medicineId);
        if (!medicine) throw new Error('Validated marketplace requirement is missing from its catalog snapshot.');
        return {
          medicineId: requirement.medicineId,
          medicineName: medicine.name,
          medicineSku: medicine.sku,
          baseUnit: requirement.baseUnit,
          requestedBaseQty: requirement.requestedBaseQty,
        };
      });
      const snapshot: MarketplacePurchaseReviewSnapshot = {
        requestId,
        origin,
        requirements: requirementFacts,
        selections: validation.selections.map((selection) => {
          const version = versions.find((item) => item.id === selection.offerVersionId);
          const supplier = context.suppliers.get(selection.supplierId);
          if (!version || !supplier) throw new Error('Validated marketplace offer is missing its immutable supplier snapshot.');
          return {
            offerVersionId: version.id,
            supplierId: version.supplierId,
            supplierName: supplier.name,
            medicineId: version.medicineId,
            medicineName: version.medicineName,
            medicineSku: version.medicineSku,
            baseUnit: version.baseUnit,
            packageLabel: version.packageLabel,
            unitsPerPack: version.unitsPerPack,
            quantityPacks: selection.quantityPacks,
            orderedBaseQty: selection.allocatedBaseQty,
            pricePerPack: version.pricePerPack,
            subtotal: selection.subtotal,
            validUntil: version.validUntil.toISOString(),
          };
        }),
        subtotal: validation.subtotal,
      };
      const token = randomBytes(32).toString('base64url');
      const requestHash = createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
      await tx.insert(marketplacePurchaseReviews).values({
        tokenHash: createHash('sha256').update(token).digest('hex'),
        pharmacistId: pharmacist.id,
        requestId,
        requestHash,
        snapshot,
      });
      return purchaseReviewDto(token, snapshot);
    }, { isolationLevel: 'repeatable read' });
  }

  async getPurchaseReview(token: string, pharmacistId: string): Promise<MarketplacePurchaseReviewDto> {
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const [review] = await this.db.select().from(marketplacePurchaseReviews).where(and(
      eq(marketplacePurchaseReviews.tokenHash, tokenHash),
      eq(marketplacePurchaseReviews.pharmacistId, pharmacistId),
    )).limit(1);
    if (!review) {
      throw new NotFoundException({
        errorCode: 'NOT_FOUND',
        message: 'Review SP tidak ditemukan untuk sesi apoteker ini. Kembali ke pilihan penawaran dan buat review baru.',
      });
    }
    return purchaseReviewDto(token, review.snapshot);
  }

  async issuePurchaseReview(
    reviewToken: string,
    pharmacist: JwtUserPayload,
    idempotencyKey: string,
  ): Promise<{ response: IssueMarketplacePurchaseRequestResponseDto; replayed: boolean; created: boolean }> {
    const tokenHash = createHash('sha256').update(reviewToken).digest('hex');
    const requestHash = createHash('sha256').update(JSON.stringify({ tokenHash, pharmacistId: pharmacist.id })).digest('hex');
    const prepared = await this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${'marketplace-purchase-issue:' + idempotencyKey}, 0))`);
      const [existing] = await tx.select().from(marketplacePurchaseIssueAttempts)
        .where(eq(marketplacePurchaseIssueAttempts.idempotencyKey, idempotencyKey))
        .limit(1);
      if (existing) {
        if (existing.requestHash !== requestHash) {
          throw new ConflictException({
            errorCode: 'IDEMPOTENCY_KEY_CONFLICT',
            message: 'Kunci penerbitan sudah dipakai untuk review atau apoteker yang berbeda. Periksa Pesanan terbaru lalu ulangi dengan kunci dan review yang sesuai.',
          });
        }
        if (existing.state === 'COMPLETED') {
          return { kind: 'replay' as const, requestId: existing.requestId };
        }
        if (existing.leaseExpiresAt > new Date()) {
          throw issueInProgressConflict();
        }
        const [review] = await tx.select().from(marketplacePurchaseReviews).where(and(
          eq(marketplacePurchaseReviews.id, existing.reviewId),
          eq(marketplacePurchaseReviews.pharmacistId, pharmacist.id),
        )).for('update');
        if (!review) {
          throw new NotFoundException({
            errorCode: 'NOT_FOUND',
            message: 'Review SP yang terikat pada kunci ini tidak ditemukan. Buka kembali pilihan dan buat review baru.',
          });
        }
        await tx.update(marketplacePurchaseIssueAttempts).set({
          leaseExpiresAt: new Date(Date.now() + 60_000),
        }).where(eq(marketplacePurchaseIssueAttempts.id, existing.id));
        await this.markReviewGroupsIssuing(tx, existing.requestId, review.snapshot, true);
        return {
          kind: 'resume' as const,
          attemptId: existing.id,
          requestId: existing.requestId,
          snapshot: review.snapshot,
          created: false,
        };
      }

      const [review] = await tx.select().from(marketplacePurchaseReviews).where(and(
        eq(marketplacePurchaseReviews.tokenHash, tokenHash),
        eq(marketplacePurchaseReviews.pharmacistId, pharmacist.id),
      )).for('update');
      if (!review) {
        throw new NotFoundException({
          errorCode: 'NOT_FOUND',
          message: 'Review SP tidak ditemukan untuk apoteker ini. Buka ulang pilihan penawaran dan buat review baru.',
        });
      }
      if (review.state === 'CONFIRMED') {
        throw new ConflictException({
          errorCode: 'REVIEW_ALREADY_CONFIRMED',
          message: 'Review ini sudah pernah dikonfirmasi. Buka kebutuhan tersimpan untuk melihat SP yang terbit dan gunakan review lanjutan hanya untuk kuantitas yang belum dipesan.',
          details: { requestId: review.requestId },
        });
      }

      if (review.requestId) {
        const [lockedRequest] = await tx.select({ id: marketplacePurchaseRequests.id })
          .from(marketplacePurchaseRequests)
          .where(eq(marketplacePurchaseRequests.id, review.requestId))
          .for('update');
        if (!lockedRequest) {
          throw new NotFoundException({
            errorCode: 'NOT_FOUND',
            message: 'Kebutuhan lanjutan tidak ditemukan. Buka Pesanan terbaru dan muat ulang sebelum menerbitkan SP.',
          });
        }
        const activeAttempts = await tx.select({ id: marketplacePurchaseIssueAttempts.id })
          .from(marketplacePurchaseIssueAttempts)
          .where(and(
            eq(marketplacePurchaseIssueAttempts.requestId, review.requestId),
            eq(marketplacePurchaseIssueAttempts.state, 'IN_PROGRESS'),
          ));
        if (activeAttempts.length > 0) throw issueInProgressConflict();
      }

      let requestId = review.requestId;
      let created = false;
      if (!requestId) {
        const [createdRequest] = await tx.insert(marketplacePurchaseRequests).values({
          pharmacistId: pharmacist.id,
          origin: review.snapshot.origin,
        }).returning({ id: marketplacePurchaseRequests.id });
        requestId = createdRequest.id;
        created = true;
        await tx.insert(marketplacePurchaseRequestRequirements).values(review.snapshot.requirements.map((requirement) => ({
          requestId: requestId!,
          medicineId: requirement.medicineId,
          baseUnit: requirement.baseUnit,
          requestedBaseQty: requirement.requestedBaseQty,
        })));
      }

      const now = new Date();
      const [attempt] = await tx.insert(marketplacePurchaseIssueAttempts).values({
        requestId,
        reviewId: review.id,
        idempotencyKey,
        requestHash,
        state: 'IN_PROGRESS',
        leaseExpiresAt: new Date(now.getTime() + 60_000),
      }).returning();
      await tx.update(marketplacePurchaseReviews).set({
        requestId,
        state: 'CONFIRMED',
        confirmedAt: now,
      }).where(eq(marketplacePurchaseReviews.id, review.id));
      await this.markReviewGroupsIssuing(tx, requestId, review.snapshot);
      return {
        kind: 'new' as const,
        attemptId: attempt.id,
        requestId,
        snapshot: review.snapshot,
        created,
      };
    }, { isolationLevel: 'read committed' });

    if (prepared.kind === 'replay') {
      return { response: await this.getPurchaseRequest(prepared.requestId, pharmacist.id), replayed: true, created: false };
    }

    for (const supplierId of [...new Set(prepared.snapshot.selections.map((item) => item.supplierId))]) {
      await this.db.update(marketplacePurchaseIssueAttempts).set({
        leaseExpiresAt: new Date(Date.now() + 60_000),
      }).where(eq(marketplacePurchaseIssueAttempts.id, prepared.attemptId));
      await this.processPurchaseIssueGroup(
        prepared.requestId,
        prepared.attemptId,
        supplierId,
        prepared.snapshot,
        pharmacist,
      );
    }

    await this.db.update(marketplacePurchaseIssueAttempts).set({
      state: 'COMPLETED',
      completedAt: new Date(),
    }).where(eq(marketplacePurchaseIssueAttempts.id, prepared.attemptId));
    return {
      response: await this.getPurchaseRequest(prepared.requestId, pharmacist.id),
      replayed: prepared.kind === 'resume',
      created: prepared.created,
    };
  }

  async listPurchaseRequests(pharmacistId: string, ownerAccess = false): Promise<MarketplacePurchaseRequestDto[]> {
    const query = this.db.select({ id: marketplacePurchaseRequests.id })
      .from(marketplacePurchaseRequests);
    const requests = await (ownerAccess ? query : query.where(eq(marketplacePurchaseRequests.pharmacistId, pharmacistId)))
      .orderBy(desc(marketplacePurchaseRequests.createdAt));
    const results: MarketplacePurchaseRequestDto[] = [];
    for (const request of requests) {
      results.push(await this.getPurchaseRequest(request.id, pharmacistId, ownerAccess));
    }
    return results;
  }

  async getPurchaseRequest(requestId: string, pharmacistId: string, ownerAccess = false): Promise<MarketplacePurchaseRequestDto> {
    const [request] = await this.db.select().from(marketplacePurchaseRequests).where(ownerAccess
      ? eq(marketplacePurchaseRequests.id, requestId)
      : and(
          eq(marketplacePurchaseRequests.id, requestId),
          eq(marketplacePurchaseRequests.pharmacistId, pharmacistId),
        )).limit(1);
    if (!request) {
      throw new NotFoundException({
        errorCode: 'NOT_FOUND',
        message: 'Kebutuhan marketplace tidak ditemukan untuk apoteker ini. Periksa kembali daftar Pesanan terbaru.',
      });
    }
    return this.mapPurchaseRequest(request.id, request.origin as 'DEFEKTA' | 'MARKETPLACE', request.createdAt);
  }

  private async markReviewGroupsIssuing(
    tx: Parameters<Parameters<DrizzleDB['transaction']>[0]>[0],
    requestId: string,
    snapshot: MarketplacePurchaseReviewSnapshot,
    resume = false,
  ): Promise<void> {
    const bySupplier = groupReviewSelections(snapshot);
    for (const [supplierId, selections] of bySupplier) {
      const [existing] = await tx.select().from(marketplacePurchaseRequestGroups).where(and(
        eq(marketplacePurchaseRequestGroups.requestId, requestId),
        eq(marketplacePurchaseRequestGroups.supplierId, supplierId),
      )).for('update');
      if (existing?.purchaseOrderId) {
        if (resume && JSON.stringify(existing.selectionSnapshot) === JSON.stringify(selections)) continue;
        throw new ConflictException({
          errorCode: 'SUPPLIER_ALREADY_ORDERED',
          message: `PBF ${selections[0]?.supplierName ?? supplierId} sudah memiliki SP dalam kebutuhan ini. Muat ulang detail kebutuhan dan pilih PBF lain untuk kuantitas yang belum dipesan.`,
        });
      }
      if (existing) {
        await tx.update(marketplacePurchaseRequestGroups).set({
          issueStatus: 'ISSUING',
          issueCode: null,
          issueDetails: null,
          selectionSnapshot: selections,
          updatedAt: new Date(),
        }).where(eq(marketplacePurchaseRequestGroups.id, existing.id));
      } else {
        await tx.insert(marketplacePurchaseRequestGroups).values({
          requestId,
          supplierId,
          issueStatus: 'ISSUING',
          selectionSnapshot: selections,
        });
      }
    }
  }

  private async processPurchaseIssueGroup(
    requestId: string,
    attemptId: string,
    supplierId: string,
    review: MarketplacePurchaseReviewSnapshot,
    pharmacist: JwtUserPayload,
  ): Promise<void> {
    const selections = review.selections.filter((item) => item.supplierId === supplierId);
    if (selections.length === 0) return;
    const [group] = await this.db.select().from(marketplacePurchaseRequestGroups).where(and(
      eq(marketplacePurchaseRequestGroups.requestId, requestId),
      eq(marketplacePurchaseRequestGroups.supplierId, supplierId),
    )).limit(1);
    if (group?.purchaseOrderId) {
      if (JSON.stringify(group.selectionSnapshot) !== JSON.stringify(selections)) {
        throw new ConflictException({
          errorCode: 'PURCHASE_GROUP_SNAPSHOT_CONFLICT',
          message: `SP PBF ${selections[0]?.supplierName ?? supplierId} sudah tersimpan dengan pilihan yang berbeda dari review ini. Muat ulang Pesanan terbaru sebelum mengulang penerbitan.`,
        });
      }
      await this.purchaseOrdersService.sendMarketplacePurchaseOrderEmail(
        group.purchaseOrderId,
        marketplaceEmailAttemptKey(attemptId, supplierId),
        'ISSUE',
      );
      return;
    }

    try {
      await this.validateSelection({
        origin: review.origin,
        requirements: review.requirements.map((item) => ({
          medicineId: item.medicineId,
          requestedBaseQty: item.requestedBaseQty,
        })),
        selections: selections.map((item) => ({
          offerVersionId: item.offerVersionId,
          quantityPacks: item.quantityPacks,
        })),
      });
    } catch (error) {
      const issue = await this.selectionIssue(error, selections[0]);
      await this.savePurchaseGroupIssue(requestId, supplierId, selections, 'REVIEW_REQUIRED', issue);
      return;
    }

    const requirementRows = await this.db.select({
      id: marketplacePurchaseRequestRequirements.id,
      medicineId: marketplacePurchaseRequestRequirements.medicineId,
    }).from(marketplacePurchaseRequestRequirements).where(eq(
      marketplacePurchaseRequestRequirements.requestId,
      requestId,
    ));
    const requirementIds = new Map(requirementRows.map((row) => [row.medicineId, row.id]));
    const sorted = [...selections].sort((a, b) => a.offerVersionId.localeCompare(b.offerVersionId));
    if (sorted.some((item) => !requirementIds.has(item.medicineId))) {
      await this.savePurchaseGroupIssue(requestId, supplierId, selections, 'ISSUE_FAILED', {
        code: 'REQUIREMENT_LINK_MISSING',
        message: 'SP tidak dapat dibuat karena baris kebutuhan tidak ditemukan. Muat ulang kebutuhan marketplace dan minta bantuan pemilik apotek bila masalah berulang.',
        retryable: true,
      });
      return;
    }

    const itemSnapshots: MarketplacePurchaseOrderItemSnapshot[] = sorted.map((item) => ({
      medicineId: item.medicineId,
      marketplaceRequirementId: requirementIds.get(item.medicineId)!,
      offerVersionId: item.offerVersionId,
      quantityPacks: item.quantityPacks,
      packageLabel: item.packageLabel,
      unitsPerPack: item.unitsPerPack,
      pricePerPack: item.pricePerPack,
    }));
    const items = sorted.map((item) => ({
      medicineId: item.medicineId,
      orderedBaseQty: item.orderedBaseQty,
      estimatedUnitCost: pricePerBaseUnit(item.pricePerPack, item.unitsPerPack),
    }));
    let purchaseOrderId: string;
    try {
      const purchaseOrder = await this.purchaseOrdersService.createPurchaseOrder({
        idempotencyKey: marketplacePurchaseOrderKey(requestId, supplierId),
        supplierId,
        notes: `Marketplace PBF · kebutuhan ${requestId}`,
        items,
      } as CreatePurchaseOrderDto, pharmacist, {
        requestId,
        requestGroupId: group?.id ?? null,
        itemSnapshots,
        selectionSnapshot: selections,
      });
      purchaseOrderId = purchaseOrder.id;
    } catch (error) {
      await this.savePurchaseGroupIssue(requestId, supplierId, selections, 'ISSUE_FAILED', {
        code: exceptionCode(error) ?? 'PURCHASE_ORDER_CREATION_FAILED',
        message: publicExceptionMessage(error) ?? 'SP tidak dapat dibuat karena transaksi Procurement gagal. Periksa Pesanan terbaru sebelum mengulang.',
        retryable: true,
      });
      return;
    }

    await this.purchaseOrdersService.sendMarketplacePurchaseOrderEmail(
      purchaseOrderId,
      marketplaceEmailAttemptKey(attemptId, supplierId),
      'ISSUE',
    );
  }

  private async selectionIssue(
    error: unknown,
    selection: MarketplacePurchaseReviewSnapshot['selections'][number],
  ): Promise<MarketplacePurchaseGroupIssueDto> {
    const issue = firstSelectionIssue(error);
    const currentOfferVersionId = typeof issue?.currentOfferVersionId === 'string'
      ? issue.currentOfferVersionId
      : null;
    let currentPricePerPack: number | undefined;
    if (currentOfferVersionId) {
      const [version] = await this.db.select({ pricePerPack: supplierOfferVersions.pricePerPack })
        .from(supplierOfferVersions)
        .where(eq(supplierOfferVersions.id, currentOfferVersionId))
        .limit(1);
      currentPricePerPack = version?.pricePerPack;
    }
    return {
      code: typeof issue?.code === 'string' ? issue.code : exceptionCode(error) ?? 'OFFER_REVIEW_REQUIRED',
      message: typeof issue?.message === 'string'
        ? issue.message
        : 'Penawaran berubah sejak review. Muat ulang Marketplace PBF dan tinjau kembali sisa kebutuhan.',
      retryable: false,
      previousOfferVersionId: selection.offerVersionId,
      ...(currentOfferVersionId ? { currentOfferVersionId } : {}),
      ...(currentPricePerPack !== undefined ? { currentPricePerPack } : {}),
      ...(typeof issue?.pricePerPack === 'number' ? { previousPricePerPack: issue.pricePerPack } : { previousPricePerPack: selection.pricePerPack }),
    };
  }

  private async savePurchaseGroupIssue(
    requestId: string,
    supplierId: string,
    selections: MarketplacePurchaseReviewSnapshot['selections'],
    status: 'REVIEW_REQUIRED' | 'ISSUE_FAILED',
    issue: MarketplacePurchaseGroupIssueDto,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [existing] = await tx.select().from(marketplacePurchaseRequestGroups).where(and(
        eq(marketplacePurchaseRequestGroups.requestId, requestId),
        eq(marketplacePurchaseRequestGroups.supplierId, supplierId),
      )).for('update');
      if (existing?.purchaseOrderId) return;
      const values = {
        issueStatus: status,
        issueCode: issue.code,
        issueDetails: issue as unknown as Record<string, unknown>,
        selectionSnapshot: selections,
        updatedAt: new Date(),
      };
      if (existing) {
        await tx.update(marketplacePurchaseRequestGroups).set(values)
          .where(eq(marketplacePurchaseRequestGroups.id, existing.id));
      } else {
        await tx.insert(marketplacePurchaseRequestGroups).values({
          requestId,
          supplierId,
          ...values,
        });
      }
    });
  }

  private async mapPurchaseRequest(
    requestId: string,
    origin: 'DEFEKTA' | 'MARKETPLACE',
    createdAt: Date,
  ): Promise<MarketplacePurchaseRequestDto> {
    const requirementRows = await this.db.select({
      requirementId: marketplacePurchaseRequestRequirements.id,
      medicineId: marketplacePurchaseRequestRequirements.medicineId,
      medicineName: medicines.name,
      medicineSku: medicines.sku,
      baseUnit: marketplacePurchaseRequestRequirements.baseUnit,
      requestedBaseQty: marketplacePurchaseRequestRequirements.requestedBaseQty,
    }).from(marketplacePurchaseRequestRequirements)
      .innerJoin(medicines, eq(marketplacePurchaseRequestRequirements.medicineId, medicines.id))
      .where(eq(marketplacePurchaseRequestRequirements.requestId, requestId));
    const orderedRows = await this.db.select({
      requirementId: purchaseOrderItems.marketplaceRequirementId,
      orderedBaseQty: sql<number>`coalesce(sum(${purchaseOrderItems.orderedBaseQty}), 0)::int`,
    }).from(purchaseOrderItems).where(inArray(
      purchaseOrderItems.marketplaceRequirementId,
      requirementRows.map((row) => row.requirementId),
    )).groupBy(purchaseOrderItems.marketplaceRequirementId);
    const orderedByRequirement = new Map(orderedRows.map((row) => [row.requirementId, Number(row.orderedBaseQty)]));
    const requirementsBeforeReceipt: MarketplacePurchaseRequirementProgressDto[] = requirementRows.map((row) => {
      const orderedBaseQty = orderedByRequirement.get(row.requirementId) ?? 0;
      return {
        medicineId: row.medicineId,
        medicineName: row.medicineName,
        medicineSku: row.medicineSku,
        baseUnit: row.baseUnit,
        requestedBaseQty: row.requestedBaseQty,
        orderedBaseQty,
        notOrderedBaseQty: Math.max(0, row.requestedBaseQty - orderedBaseQty),
        receivedBaseQty: 0,
        awaitingReceiptBaseQty: orderedBaseQty,
      };
    });
    const groupRows = await this.db.select({
      group: marketplacePurchaseRequestGroups,
      supplierName: suppliers.name,
    }).from(marketplacePurchaseRequestGroups)
      .innerJoin(suppliers, eq(marketplacePurchaseRequestGroups.supplierId, suppliers.id))
      .where(eq(marketplacePurchaseRequestGroups.requestId, requestId))
      .orderBy(asc(suppliers.name));
    const receiptProgressByOrder = await this.invoicesService.getMarketplaceReceiptProgressByPurchaseOrderIds(
      groupRows.flatMap((row) => row.group.purchaseOrderId ? [row.group.purchaseOrderId] : []),
    );
    const groups: MarketplacePurchaseRequestGroupDto[] = [];
    const receivedByMedicine = new Map<string, number>();
    for (const row of groupRows) {
      const order = row.group.purchaseOrderId
        ? await this.purchaseOrdersService.findOnePurchaseOrder(row.group.purchaseOrderId)
        : null;
      const receiptProgress = row.group.purchaseOrderId
        ? receiptProgressByOrder.get(row.group.purchaseOrderId)
        : undefined;
      const items: MarketplacePurchaseReviewItemDto[] = row.group.selectionSnapshot.map((item) => ({
        medicineId: item.medicineId,
        medicineName: item.medicineName,
        medicineSku: item.medicineSku,
        offerVersionId: item.offerVersionId,
        packageLabel: item.packageLabel,
        unitsPerPack: item.unitsPerPack,
        quantityPacks: item.quantityPacks,
        orderedBaseQty: item.orderedBaseQty,
        baseUnit: item.baseUnit,
        pricePerPack: item.pricePerPack,
        subtotal: item.subtotal,
        ...(order && receiptProgress ? (() => {
          const orderItem = order.items.find((candidate) =>
            candidate.medicineId === item.medicineId && candidate.offerVersionId === item.offerVersionId,
          );
          const progress = receiptProgress.items.find((candidate) => candidate.purchaseOrderItemId === orderItem?.id);
          if (progress) {
            receivedByMedicine.set(
              item.medicineId,
              (receivedByMedicine.get(item.medicineId) ?? 0) + progress.receivedBaseQty,
            );
          }
          return progress && orderItem?.id ? {
            purchaseOrderItemId: orderItem.id,
            receivedPacks: progress.receivedPacks,
            remainingPacks: progress.remainingPacks,
          } : {};
        })() : {}),
      }));
      const issueDetails = asRecord(row.group.issueDetails);
      groups.push({
        supplierId: row.group.supplierId,
        supplierName: row.supplierName,
        issueStatus: row.group.issueStatus as MarketplacePurchaseIssueStatus,
        purchaseOrderId: row.group.purchaseOrderId,
        spNumber: order?.spNumber ?? null,
        receiptStatus: receiptProgress?.receiptStatus ?? null,
        emailStatus: order?.emailDelivery?.status as MarketplacePurchaseEmailStatus | undefined ?? 'NOT_APPLICABLE',
        issue: row.group.issueCode ? {
          code: row.group.issueCode,
          message: typeof issueDetails?.message === 'string' ? issueDetails.message : 'Periksa ulang pilihan PBF sebelum mengajukan SP.',
          retryable: issueDetails?.retryable === true,
          ...(typeof issueDetails?.previousOfferVersionId === 'string' ? { previousOfferVersionId: issueDetails.previousOfferVersionId } : {}),
          ...(typeof issueDetails?.currentOfferVersionId === 'string' ? { currentOfferVersionId: issueDetails.currentOfferVersionId } : {}),
          ...(typeof issueDetails?.previousPricePerPack === 'number' ? { previousPricePerPack: issueDetails.previousPricePerPack } : {}),
          ...(typeof issueDetails?.currentPricePerPack === 'number' ? { currentPricePerPack: issueDetails.currentPricePerPack } : {}),
        } : null,
        emailIssue: order?.emailDelivery?.issue ?? null,
        subtotal: items.reduce((total, item) => total + item.subtotal, 0),
        items,
      });
    }
    const requirements = requirementsBeforeReceipt.map((requirement) => {
      const receivedBaseQty = receivedByMedicine.get(requirement.medicineId) ?? 0;
      return {
        ...requirement,
        receivedBaseQty,
        awaitingReceiptBaseQty: Math.max(0, requirement.orderedBaseQty - receivedBaseQty),
      };
    });
    const totalOrdered = requirements.reduce((sum, requirement) => sum + requirement.orderedBaseQty, 0);
    const allIssued = requirements.every((requirement) => requirement.orderedBaseQty >= requirement.requestedBaseQty);
    return {
      requestId,
      origin,
      state: allIssued ? 'ALL_ISSUED' : totalOrdered > 0 ? 'PARTIALLY_ISSUED' : 'NOT_ISSUED',
      createdAt: createdAt.toISOString(),
      requirements,
      groups,
    };
  }

  listSuppliers(query: MarketplaceDirectoryQueryDto): Promise<MarketplaceSupplierDirectoryResponseDto> {
    return this.db.transaction(async (tx) =>
      supplierDirectoryPage(await this.loadDirectoryOffers(tx, query.supplierId), query),
    READ_SNAPSHOT);
  }

  listCatalog(query: MarketplaceDirectoryQueryDto): Promise<MarketplaceCatalogResponseDto> {
    return this.db.transaction(async (tx) =>
      catalogPage(await this.loadDirectoryOffers(tx, query.supplierId), query),
    READ_SNAPSHOT);
  }

  listReferenceSnapshot(query: MarketplaceReferenceSnapshotQueryDto): Promise<MarketplaceReferenceSnapshotResponseDto> {
    return this.db.transaction(async (tx) => {
      const demoKey = 'rhs-order-demo-v1';
      const localKeys = [FARMACARE_REFERENCE_SNAPSHOT_KEY, demoKey];
      const [localRow] = await tx.select({ id: marketplaceReferenceSnapshotRows.id })
        .from(marketplaceReferenceSnapshotRows)
        .where(inArray(marketplaceReferenceSnapshotRows.snapshotKey, localKeys))
        .limit(1);

      // Share only reference rows. Demo offers and their orderable IDs belong to the active outlet.
      if (!localRow) {
        return centralDb.transaction((shared) =>
          this.readReferenceSnapshot(shared, query, [FARMACARE_REFERENCE_SNAPSHOT_KEY]), READ_SNAPSHOT);
      }
      return this.readReferenceSnapshot(tx, query, localKeys);
    }, READ_SNAPSHOT);
  }

  private async readReferenceSnapshot(
    tx: ImportReader,
    query: MarketplaceReferenceSnapshotQueryDto,
    snapshotKeys: string[],
  ): Promise<MarketplaceReferenceSnapshotResponseDto> {
    const demoKey = 'rhs-order-demo-v1';
    const base = inArray(marketplaceReferenceSnapshotRows.snapshotKey, snapshotKeys);
    const hasDemoRows = sql<boolean>`bool_or(${marketplaceReferenceSnapshotRows.snapshotKey} = ${demoKey})`;
    const suppliers = await tx.select({
      name: marketplaceReferenceSnapshotRows.supplierNameRaw,
      rowCount: count(),
      demo: hasDemoRows,
    }).from(marketplaceReferenceSnapshotRows).where(base)
      .groupBy(marketplaceReferenceSnapshotRows.supplierNameRaw)
      .orderBy(desc(hasDemoRows), asc(marketplaceReferenceSnapshotRows.supplierNameRaw));
    const pattern = query.q ? `%${query.q.replace(/[\\%_]/gu, '\\$&')}%` : undefined;
    const where = and(
      base,
      pattern ? sql`(${marketplaceReferenceSnapshotRows.productNameRaw} ILIKE ${pattern} OR ${marketplaceReferenceSnapshotRows.supplierNameRaw} ILIKE ${pattern})` : undefined,
      query.supplierName ? eq(marketplaceReferenceSnapshotRows.supplierNameRaw, query.supplierName) : undefined,
      query.productName ? sql`lower(btrim(${marketplaceReferenceSnapshotRows.productNameRaw})) = lower(${query.productName})` : undefined,
    );
    const [summary] = await tx.select({ totalItems: count() }).from(marketplaceReferenceSnapshotRows).where(where);
    const page = query.page ?? 1;
    const limit = query.limit ?? 25;
    const rows = await tx.select().from(marketplaceReferenceSnapshotRows).where(where)
      .orderBy(sql`(${marketplaceReferenceSnapshotRows.snapshotKey} = ${demoKey}) DESC`, asc(marketplaceReferenceSnapshotRows.sourcePage), asc(marketplaceReferenceSnapshotRows.sourceRowId))
      .limit(limit).offset((page - 1) * limit);
    const demoOffers = rows.some((row) => row.snapshotKey === demoKey) ? await this.loadDirectoryOffers(tx) : [];
    return {
      snapshotKey: FARMACARE_REFERENCE_SNAPSHOT_KEY,
      source: 'Farmacare',
      capturedAt: '2026-12-21T00:00:00+07:00',
      orderable: false,
      suppliers,
      items: rows.map(({ id: _id, snapshotKey, capturedAt: _capturedAt, ...row }) => {
        if (snapshotKey !== demoKey) return row;
        const match = demoOffers.find(({ offer, medicine }) => offer.supplierSku === row.sourceRowId
          && offer.supplierName === row.supplierNameRaw && medicine.name === row.productNameRaw);
        return { ...row, demo: true, activeOffer: match && {
          medicineId: match.medicine.id, baseUnit: match.medicine.baseUnit, offer: match.offer,
        } };
      }),
      meta: {
        page,
        limit,
        totalItems: summary?.totalItems ?? 0,
        totalPages: Math.ceil((summary?.totalItems ?? 0) / limit),
      },
    };
  }

  private async loadDirectoryOffers(tx: ImportReader, supplierId?: string): Promise<DirectoryOffer[]> {
    const asOf = new Date();
    const versions = await tx.selectDistinctOn([supplierOfferVersions.supplierProductId])
      .from(supplierOfferVersions)
      .where(supplierId ? eq(supplierOfferVersions.supplierId, supplierId) : undefined)
      .orderBy(...latestOfferOrder());
    const catalog = await this.loadCatalog(tx, [...new Set(versions.map(({ medicineId }) => medicineId))], false);
    const context = await this.loadOfferContext(tx, versions, catalog);
    return versions.flatMap((version) => {
      const medicine = catalog.get(version.medicineId);
      if (!medicine) return [];
      return [{
        medicine,
        version,
        offer: describeOffer(version, context, asOf),
        location: context.suppliers.get(version.supplierId)?.address?.trim() || null,
      }];
    });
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
      id: suppliers.id, name: suppliers.name, isActive: suppliers.isActive, address: suppliers.address,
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

function normalizePurchaseReviewRequest(request: MarketplacePurchaseReviewRequestDto): unknown {
  if ('requestId' in request) {
    return {
      requestId: request.requestId,
      selections: [...request.selections].sort((a, b) => a.offerVersionId.localeCompare(b.offerVersionId)),
    };
  }
  return {
    origin: request.origin,
    requirements: [...request.requirements].sort((a, b) => a.medicineId.localeCompare(b.medicineId)),
    selections: [...request.selections].sort((a, b) => a.offerVersionId.localeCompare(b.offerVersionId)),
  };
}

function purchaseReviewDto(
  reviewToken: string,
  snapshot: MarketplacePurchaseReviewSnapshot,
): MarketplacePurchaseReviewDto {
  const drafts = [...groupReviewSelections(snapshot)]
    .map(([supplierId, selections]) => {
      const items: MarketplacePurchaseReviewItemDto[] = selections.map((item) => ({
        medicineId: item.medicineId,
        medicineName: item.medicineName,
        medicineSku: item.medicineSku,
        offerVersionId: item.offerVersionId,
        packageLabel: item.packageLabel,
        unitsPerPack: item.unitsPerPack,
        quantityPacks: item.quantityPacks,
        orderedBaseQty: item.orderedBaseQty,
        baseUnit: item.baseUnit,
        pricePerPack: item.pricePerPack,
        subtotal: item.subtotal,
      }));
      return {
        supplierId,
        supplierName: selections[0]?.supplierName ?? supplierId,
        items,
        subtotal: items.reduce((total, item) => total + item.subtotal, 0),
      } satisfies MarketplacePurchaseReviewDraftDto;
    })
    .sort((a, b) => a.supplierName.localeCompare(b.supplierName, 'id'));
  return {
    reviewToken,
    requestId: snapshot.requestId,
    origin: snapshot.origin,
    drafts,
    subtotal: snapshot.subtotal,
    shippingCost: null,
  };
}

function groupReviewSelections(snapshot: MarketplacePurchaseReviewSnapshot) {
  const groups = new Map<string, MarketplacePurchaseReviewSnapshot['selections']>();
  for (const selection of snapshot.selections) {
    const group = groups.get(selection.supplierId) ?? [];
    group.push(selection);
    groups.set(selection.supplierId, group);
  }
  return groups;
}

function marketplacePurchaseOrderKey(requestId: string, supplierId: string): string {
  return `marketplace-${requestId}-${supplierId}`;
}

function marketplaceEmailAttemptKey(attemptId: string, supplierId: string): string {
  return `marketplace-email-${attemptId}-${supplierId}`;
}

function pricePerBaseUnit(pricePerPack: number, unitsPerPack: number): string {
  const scaled = (BigInt(pricePerPack) * 10_000n + BigInt(unitsPerPack) / 2n) / BigInt(unitsPerPack);
  return `${scaled / 10_000n}.${String(scaled % 10_000n).padStart(4, '0')}`;
}

function issueInProgressConflict(): ConflictException {
  return new ConflictException({
    errorCode: 'ISSUE_IN_PROGRESS',
    message: 'Penerbitan SP untuk kebutuhan ini masih berjalan. Tunggu sebentar, lalu buka Pesanan terbaru untuk memeriksa hasilnya.',
  });
}

function exceptionResponse(error: unknown): Record<string, unknown> | null {
  if (typeof error !== 'object' || error === null || !('getResponse' in error)) return null;
  const getResponse = (error as { getResponse?: unknown }).getResponse;
  if (typeof getResponse !== 'function') return null;
  return asRecord(getResponse.call(error));
}

function exceptionCode(error: unknown): string | null {
  const response = exceptionResponse(error);
  return typeof response?.errorCode === 'string' ? response.errorCode : null;
}

function publicExceptionMessage(error: unknown): string | null {
  const response = exceptionResponse(error);
  return typeof response?.message === 'string' ? response.message : null;
}

function firstSelectionIssue(error: unknown): Record<string, unknown> | null {
  const details = exceptionResponse(error)?.details;
  const issues = asRecord(details)?.issues;
  return Array.isArray(issues) ? asRecord(issues[0]) : null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}
