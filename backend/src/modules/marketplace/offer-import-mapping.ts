import type {
  MarketplaceOfferImportRowDto,
  MarketplaceOfferImportSummaryDto,
  MarketplaceOfferMappingReviewReason,
  MarketplaceOfferPreviousPackageDto,
  MarketplaceOfferRowMappingDto,
} from '@shared/api-contracts';
import type { MarketplaceOfferMappingSnapshot, SupplierProductRow } from '../../db/operational.schema';

type OfferRow = Pick<MarketplaceOfferImportRowDto, 'sourceLine' | 'rawCells' | 'issues' | 'values'>;
type OfferValues = NonNullable<OfferRow['values']>;
type MedicineConversion = { unitName: string; multiplierToBase: number };

export interface MappingCatalogMedicine {
  id: string;
  sku: string;
  name: string;
  baseUnit: string;
  isActive: boolean;
  conversions: Map<string, MedicineConversion>;
  ambiguousConversions: Set<string>;
}

type UnmappedState = {
  mapping: null;
  mappingReviewReason: null;
  previousPackage: null;
};

type ReviewState =
  | { mappingReviewReason: 'PACKAGE_CHANGED'; previousPackage: MarketplaceOfferPreviousPackageDto }
  | {
      mappingReviewReason: Exclude<MarketplaceOfferMappingReviewReason, 'PACKAGE_CHANGED'>;
      previousPackage: null;
    };

export type ProjectedImportRow = Omit<OfferRow, 'values'> & (
  | (UnmappedState & { status: 'INVALID'; values: null; mappingRevision: null })
  | (UnmappedState & { status: 'VALID_UNMAPPED'; values: OfferValues; mappingRevision: number | null })
  | (ReviewState & {
      status: 'MAPPING_REVIEW_REQUIRED';
      values: OfferValues;
      mappingRevision: number | null;
      mapping: null;
    })
  | {
      status: 'READY_TO_PUBLISH';
      values: OfferValues;
      mappingRevision: number;
      mapping: MarketplaceOfferRowMappingDto;
      mappingReviewReason: null;
      previousPackage: null;
    }
);

export function normalizeCatalogUnit(name: string): string {
  return name.trim().toLowerCase();
}

export function hasSamePackage(
  left: Pick<OfferValues, 'packageLabel' | 'unitsPerPack'>,
  right: Pick<OfferValues, 'packageLabel' | 'unitsPerPack'>,
): boolean {
  return left.packageLabel === right.packageLabel && left.unitsPerPack === right.unitsPerPack;
}

export function findMappedConversion(
  product: SupplierProductRow,
  medicine: MappingCatalogMedicine | undefined,
): MedicineConversion | undefined {
  if (!medicine?.isActive || medicine.id !== product.medicineId || medicine.baseUnit !== product.baseUnit) {
    return undefined;
  }
  if (medicine.ambiguousConversions.has(product.catalogUnitNameKey)) return undefined;
  const conversion = medicine.conversions.get(product.catalogUnitNameKey);
  return conversion?.multiplierToBase === product.multiplierToBase ? conversion : undefined;
}

export function createMappingSnapshot(
  product: SupplierProductRow,
  medicine: MappingCatalogMedicine,
  conversion: MedicineConversion,
): MarketplaceOfferMappingSnapshot {
  return {
    supplierProductId: product.id,
    supplierSku: product.supplierSku,
    packageLabel: product.packageLabel,
    unitsPerPack: product.unitsPerPack,
    observedAt: product.observedAt.toISOString(),
    medicineId: product.medicineId,
    medicineSku: medicine.sku,
    medicineName: medicine.name,
    catalogUnitName: conversion.unitName,
    baseUnit: product.baseUnit,
    multiplierToBase: product.multiplierToBase,
    confirmedMappingRevision: product.mappingRevision,
    confirmedByUserId: product.confirmedByUserId,
    confirmedAt: product.confirmedAt.toISOString(),
  };
}

export function projectImportRow(
  row: OfferRow,
  snapshot: MarketplaceOfferMappingSnapshot | null,
  product: SupplierProductRow | undefined,
  medicine: MappingCatalogMedicine | undefined,
): ProjectedImportRow {
  const { values } = row;
  const empty = { mapping: null, mappingReviewReason: null, previousPackage: null };
  if (!values) {
    return { ...row, ...empty, status: 'INVALID', values, mappingRevision: null };
  }

  const mappedRow = { ...row, values, mappingRevision: product?.mappingRevision ?? null };
  const review = (reason: ReviewState): ProjectedImportRow => ({
    ...mappedRow,
    status: 'MAPPING_REVIEW_REQUIRED',
    mapping: null,
    ...reason,
  });

  if (snapshot && (
    snapshot.supplierProductId !== product?.id ||
    snapshot.confirmedMappingRevision !== product.mappingRevision ||
    snapshot.supplierSku !== values.supplierSku ||
    !hasSamePackage(snapshot, values) ||
    !hasSamePackage(product, values) ||
    snapshot.medicineId !== product.medicineId ||
    normalizeCatalogUnit(snapshot.catalogUnitName) !== product.catalogUnitNameKey ||
    snapshot.baseUnit !== product.baseUnit ||
    snapshot.multiplierToBase !== product.multiplierToBase
  )) {
    return review({ mappingReviewReason: 'MAPPING_CHANGED', previousPackage: null });
  }

  if (product && !hasSamePackage(product, values)) {
    return review({
      mappingReviewReason: 'PACKAGE_CHANGED',
      previousPackage: {
        packageLabel: product.packageLabel,
        unitsPerPack: product.unitsPerPack,
        baseUnit: product.baseUnit,
      },
    });
  }

  if (product && !findMappedConversion(product, medicine)) {
    return review({ mappingReviewReason: 'CATALOG_CHANGED', previousPackage: null });
  }

  if (!snapshot) {
    return { ...mappedRow, ...empty, status: 'VALID_UNMAPPED' };
  }

  return {
    ...mappedRow,
    status: 'READY_TO_PUBLISH',
    mappingRevision: snapshot.confirmedMappingRevision,
    mappingReviewReason: null,
    previousPackage: null,
    mapping: {
      medicineId: snapshot.medicineId,
      medicineSku: snapshot.medicineSku,
      medicineName: snapshot.medicineName,
      catalogUnitName: snapshot.catalogUnitName,
      baseUnit: snapshot.baseUnit,
      multiplierToBase: snapshot.multiplierToBase,
      confirmedMappingRevision: snapshot.confirmedMappingRevision,
    },
  };
}

export function summarizeImportRows(
  rows: ReadonlyArray<Pick<ProjectedImportRow, 'status'>>,
): MarketplaceOfferImportSummaryDto {
  const totals = {
    INVALID: 0,
    VALID_UNMAPPED: 0,
    MAPPING_REVIEW_REQUIRED: 0,
    READY_TO_PUBLISH: 0,
  };
  for (const row of rows) totals[row.status] += 1;
  return {
    totalRows: rows.length,
    validUnmappedRows: totals.VALID_UNMAPPED,
    mappingReviewRequiredRows: totals.MAPPING_REVIEW_REQUIRED,
    readyToPublishRows: totals.READY_TO_PUBLISH,
    invalidRows: totals.INVALID,
  };
}
