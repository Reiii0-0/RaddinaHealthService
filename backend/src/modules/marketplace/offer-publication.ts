import { UnprocessableEntityException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type {
  MarketplaceOfferImportRowDto,
  MarketplacePublicationOfferFactsDto,
  MarketplacePublicationReviewDto,
  MarketplacePublicationReviewRowDto,
  PublishMarketplaceOfferImportRequestDto,
} from '@shared/api-contracts';
import type { MarketplaceOfferMappingSnapshot, supplierOfferVersions } from '../../db/operational.schema';
import { normalizeCatalogUnit, type ProjectedImportRow } from './offer-import-mapping';
import type { OfferSupplier, OfferVersion } from './offer-versions';

export type ReviewSource = ProjectedImportRow & {
  id: string;
  mappingSnapshot: MarketplaceOfferMappingSnapshot | null;
  publishedOfferVersionId: string | null;
  supplierProductId: string | null;
};

type OfferValues = NonNullable<MarketplaceOfferImportRowDto['values']>;
type OfferInsert = typeof supplierOfferVersions.$inferInsert;

export function marketplaceHash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export function publicationRequestHash(request: PublishMarketplaceOfferImportRequestDto): string {
  return marketplaceHash([
    request.reviewToken,
    [...request.publishRowIds].sort(),
    [...request.excludeRowIds].sort(),
  ]);
}

function reviewFacts(values: OfferValues): MarketplacePublicationOfferFactsDto {
  const { pricePerPack, packageLabel, unitsPerPack, observedAt, validUntil } = values;
  return { pricePerPack, packageLabel, unitsPerPack, observedAt, validUntil };
}

function isUnchanged(
  current: OfferVersion,
  values: OfferValues,
  snapshot: MarketplaceOfferMappingSnapshot,
): boolean {
  return current.observedAt.getTime() === Date.parse(values.observedAt)
    && current.validUntil.getTime() === Date.parse(values.validUntil)
    && current.pricePerPack === values.pricePerPack
    && current.productName === values.productName
    && current.packageLabel === values.packageLabel
    && current.unitsPerPack === values.unitsPerPack
    && current.minOrderPacks === values.minOrderPacks
    && current.availablePacks === values.availablePacks
    && current.estimatedDeliveryDays === values.estimatedDeliveryDays
    && current.supplierProductId === snapshot.supplierProductId
    && current.mappingRevision === snapshot.confirmedMappingRevision
    && current.medicineId === snapshot.medicineId
    && normalizeCatalogUnit(current.catalogUnitName) === normalizeCatalogUnit(snapshot.catalogUnitName)
    && current.baseUnit === snapshot.baseUnit
    && current.multiplierToBase === snapshot.multiplierToBase;
}

function classify(
  supplier: OfferSupplier,
  row: ReviewSource,
  current: OfferVersion | undefined,
): MarketplacePublicationReviewRowDto {
  const facts = {
    rowId: row.id,
    sourceLine: row.sourceLine,
    supplierSku: row.values?.supplierSku ?? (row.rawCells.supplier_sku?.trim() || null),
    mappingRevision: row.mappingRevision,
    publishedOfferVersionId: row.publishedOfferVersionId,
    currentOffer: current ? {
      offerVersionId: current.id,
      ...reviewFacts({
        ...current,
        observedAt: current.observedAt.toISOString(),
        validUntil: current.validUntil.toISOString(),
      }),
    } : null,
    proposedOffer: row.values ? reviewFacts(row.values) : null,
  };

  if (row.publishedOfferVersionId) return { ...facts, decision: 'ALREADY_PUBLISHED', reason: null };
  if (!row.values) return { ...facts, decision: 'BLOCKED', reason: 'INVALID_CSV_ROW' };
  if (!supplier.isActive) return { ...facts, decision: 'BLOCKED', reason: 'SUPPLIER_INACTIVE' };
  if (row.status === 'MAPPING_REVIEW_REQUIRED') {
    return { ...facts, decision: 'BLOCKED', reason: 'MAPPING_REVIEW_REQUIRED' };
  }
  if (row.status !== 'READY_TO_PUBLISH' || !row.mappingSnapshot) {
    return { ...facts, decision: 'BLOCKED', reason: 'MAPPING_REQUIRED' };
  }
  if (!current) return { ...facts, decision: 'NEW', reason: null };
  if (Date.parse(row.values.observedAt) < current.observedAt.getTime()) {
    return { ...facts, decision: 'HISTORY_ONLY', reason: null };
  }
  return {
    ...facts,
    decision: isUnchanged(current, row.values, row.mappingSnapshot) ? 'UNCHANGED' : 'UPDATE',
    reason: null,
  };
}

export function isPublishable(row: MarketplacePublicationReviewRowDto): boolean {
  return row.decision === 'NEW' || row.decision === 'UPDATE' || row.decision === 'HISTORY_ONLY';
}

export function makePublicationReview(
  importId: string,
  supplier: OfferSupplier,
  sources: readonly ReviewSource[],
  latest: ReadonlyMap<string, OfferVersion>,
  latestPublication: MarketplacePublicationReviewDto['latestPublication'],
): MarketplacePublicationReviewDto {
  const rows = sources.map((row) =>
    classify(supplier, row, row.supplierProductId ? latest.get(row.supplierProductId) : undefined),
  );
  const publishableRows = rows.filter(isPublishable).length;
  const alreadyPublishedRows = rows.filter((row) => row.decision === 'ALREADY_PUBLISHED').length;
  const currentVersions = [...new Set(sources.flatMap((row) => row.supplierProductId ? [row.supplierProductId] : []))]
    .sort()
    .flatMap((productId) => {
      const version = latest.get(productId);
      return version ? [version] : [];
    });
  return {
    importId,
    reviewToken: marketplaceHash([
      importId,
      supplier.id,
      supplier.isActive,
      rows,
      sources.map((row) => ({
        id: row.id,
        sourceLine: row.sourceLine,
        rawCells: row.rawCells,
        values: row.values,
        issues: row.issues,
        status: row.status,
        mappingReviewReason: row.mappingReviewReason,
        mappingRevision: row.mappingRevision,
        mappingSnapshot: row.mappingSnapshot,
      })),
      currentVersions,
    ]),
    latestPublication,
    summary: {
      publishableRows,
      alreadyPublishedRows,
      excludeRequiredRows: rows.length - publishableRows - alreadyPublishedRows,
    },
    rows,
  };
}

export function enforcePublicationPartition(
  request: PublishMarketplaceOfferImportRequestDto,
  rows: readonly MarketplacePublicationReviewRowDto[],
): void {
  const knownRows = new Map(rows.map((row) => [row.rowId, row]));
  const issues: Array<{ code: string; rowId?: string; sourceLine?: number; message: string }> = [];
  const seenIds = new Set<string>();

  if (request.publishRowIds.length === 0) {
    issues.push({ code: 'NO_PUBLISH_ROWS', message: 'Tidak ada baris yang dipilih untuk terbit. Pilih setidaknya 1 baris yang siap terbit.' });
  }

  for (const [rowIds, publish] of [[request.publishRowIds, true], [request.excludeRowIds, false]] as const) {
    for (const rowId of rowIds) {
      const row = knownRows.get(rowId);
      if (seenIds.has(rowId)) {
        issues.push({
          code: 'DUPLICATE_ROW',
          rowId,
          sourceLine: row?.sourceLine,
          message: row
            ? `Baris ${row.sourceLine} dipilih lebih dari sekali. Masukkan baris ke satu daftar saja.`
            : 'ID baris yang sama muncul lebih dari sekali. Muat ulang review lalu pilih setiap baris sekali.',
        });
      } else if (!row || row.decision === 'ALREADY_PUBLISHED') {
        issues.push({
          code: row ? 'ALREADY_PUBLISHED' : 'ROW_NOT_IN_REVIEW',
          rowId,
          sourceLine: row?.sourceLine,
          message: row
            ? `Baris ${row.sourceLine} sudah terbit. Keluarkan baris tersebut dari daftar konfirmasi.`
            : 'Ada baris di luar impor ini. Buka ulang review dan pilih baris yang tampil.',
        });
      } else if (publish && !isPublishable(row)) {
        issues.push({
          code: 'ROW_NOT_PUBLISHABLE',
          rowId,
          sourceLine: row.sourceLine,
          message: `Baris ${row.sourceLine} belum dapat diterbitkan dengan keputusan saat ini. Kecualikan baris atau perbaiki datanya dan muat ulang review.`,
        });
      }
      seenIds.add(rowId);
    }
  }

  for (const row of rows) {
    if (row.decision !== 'ALREADY_PUBLISHED' && !seenIds.has(row.rowId)) {
      issues.push({
        code: 'ROW_NOT_ACCOUNTED_FOR',
        rowId: row.rowId,
        sourceLine: row.sourceLine,
        message: `Baris ${row.sourceLine} belum diputuskan. Pilih terbitkan atau kecualikan baris ini.`,
      });
    }
  }

  if (issues.length > 0) {
    throw new UnprocessableEntityException({
      errorCode: 'PUBLICATION_SELECTION_INVALID',
      message: issues[0].message,
      details: { issues },
    });
  }
}

export function makeVersionSnapshot(
  id: string,
  publicationId: string,
  importId: string,
  supplierId: string,
  row: ReviewSource,
): OfferInsert {
  const { values, mappingSnapshot } = row;
  if (!values || !mappingSnapshot) throw new Error('Publishable row lacks confirmed offer data.');
  return {
    ...values,
    id,
    publicationId,
    importId,
    importRowId: row.id,
    supplierId,
    supplierProductId: mappingSnapshot.supplierProductId,
    medicineId: mappingSnapshot.medicineId,
    medicineSku: mappingSnapshot.medicineSku,
    medicineName: mappingSnapshot.medicineName,
    catalogUnitName: mappingSnapshot.catalogUnitName,
    baseUnit: mappingSnapshot.baseUnit,
    multiplierToBase: mappingSnapshot.multiplierToBase,
    mappingRevision: mappingSnapshot.confirmedMappingRevision,
    mappingConfirmedByUserId: mappingSnapshot.confirmedByUserId,
    mappingConfirmedAt: new Date(mappingSnapshot.confirmedAt),
    observedAt: new Date(values.observedAt),
    validUntil: new Date(values.validUntil),
  };
}
