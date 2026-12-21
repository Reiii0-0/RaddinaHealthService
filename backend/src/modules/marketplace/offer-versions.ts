import { ConflictException, UnprocessableEntityException } from '@nestjs/common';
import type {
  MarketplaceOfferBlockedReason,
  MarketplaceOfferDto,
  MarketplaceSelectionValidationIssueDto as SelectionIssue,
  ValidateMarketplaceSelectionRequestDto,
  ValidateMarketplaceSelectionResponseDto as SelectionResult,
} from '@shared/api-contracts';
import type { supplierOfferVersions, SupplierProductRow } from '../../db/operational.schema';
import { findMappedConversion, normalizeCatalogUnit, type MappingCatalogMedicine } from './offer-import-mapping';

export type OfferVersion = typeof supplierOfferVersions.$inferSelect;
export type OfferSupplier = { id: string; name: string; isActive: boolean; address?: string };

export interface OfferContext {
  products: ReadonlyMap<string, SupplierProductRow>;
  suppliers: ReadonlyMap<string, OfferSupplier>;
  catalog: ReadonlyMap<string, MappingCatalogMedicine>;
}

function getBlockedReason(
  version: OfferVersion,
  context: OfferContext,
  asOf: Date,
): MarketplaceOfferBlockedReason | null {
  if (asOf >= version.validUntil) return 'OFFER_EXPIRED';
  if (!context.suppliers.get(version.supplierId)?.isActive) return 'SUPPLIER_INACTIVE';
  const medicine = context.catalog.get(version.medicineId);
  if (!medicine?.isActive) return 'MEDICINE_NOT_ACTIVE';
  const product = context.products.get(version.supplierProductId);
  if (
    !product ||
    product.mappingRevision !== version.mappingRevision ||
    product.medicineId !== version.medicineId ||
    product.baseUnit !== version.baseUnit ||
    product.catalogUnitNameKey !== normalizeCatalogUnit(version.catalogUnitName) ||
    product.multiplierToBase !== version.multiplierToBase ||
    product.unitsPerPack !== version.unitsPerPack ||
    product.packageLabel !== version.packageLabel ||
    !findMappedConversion(product, medicine)
  ) return 'MAPPING_CHANGED';
  if (version.availablePacks === 0) return 'OUT_OF_STOCK';
  if (version.availablePacks !== null && version.availablePacks < version.minOrderPacks) {
    return 'MIN_ORDER_EXCEEDS_AVAILABILITY';
  }
  return null;
}

function formatPricePerBase(price: number, units: number): string {
  const divisor = BigInt(units);
  const scaled = (BigInt(price) * 10_000n + divisor / 2n) / divisor;
  return `${scaled / 10_000n}.${String(scaled % 10_000n).padStart(4, '0')}`;
}

export function describeOffer(version: OfferVersion, context: OfferContext, asOf: Date): MarketplaceOfferDto {
  const blockedReason = getBlockedReason(version, context, asOf);
  return {
    offerVersionId: version.id,
    supplierId: version.supplierId,
    supplierName: context.suppliers.get(version.supplierId)?.name ?? version.supplierSku,
    supplierSku: version.supplierSku,
    packageLabel: version.packageLabel,
    unitsPerPack: version.unitsPerPack,
    pricePerPack: version.pricePerPack,
    pricePerBaseUnit: formatPricePerBase(version.pricePerPack, version.unitsPerPack),
    minOrderPacks: version.minOrderPacks,
    availablePacks: version.availablePacks,
    estimatedDeliveryDays: version.estimatedDeliveryDays,
    observedAt: version.observedAt.toISOString(),
    validUntil: version.validUntil.toISOString(),
    availability: version.availablePacks === null
      ? 'UNREPORTED'
      : version.availablePacks === 0 ? 'REPORTED_ZERO' : 'REPORTED_AVAILABLE',
    selectable: blockedReason === null,
    blockedReason,
  };
}

const MAX_SAFE_TOTAL = BigInt(Number.MAX_SAFE_INTEGER);

function safeQuantity(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

function failInvalid(issues: SelectionIssue[]): never {
  throw new UnprocessableEntityException({
    errorCode: 'SELECTION_INVALID',
    message: issues[0].message,
    details: { issues },
  });
}

function availabilityIssue(
  version: OfferVersion,
  quantityPacks: number,
  supplierName: string,
): SelectionIssue | undefined {
  const { availablePacks, id: offerVersionId, minOrderPacks, packageLabel } = version;
  const base = { offerVersionId, quantityPacks, availablePacks, minOrderPacks };
  if (availablePacks === 0) {
    return {
      ...base,
      code: 'OUT_OF_STOCK',
      message: `Pilihan gagal divalidasi karena ${supplierName} melaporkan 0 ${packageLabel}. Pilih penawaran PBF lain.`,
    };
  }
  if (availablePacks !== null && availablePacks < minOrderPacks) {
    return {
      ...base,
      code: 'ABOVE_REPORTED_STOCK',
      message: `Pilihan gagal divalidasi karena stok ${supplierName} hanya ${availablePacks} ${packageLabel}, sedangkan minimum beli ${minOrderPacks}. Pilih penawaran PBF lain.`,
    };
  }
  if (quantityPacks < minOrderPacks) {
    return {
      ...base,
      code: 'BELOW_MIN_ORDER',
      message: `Pilihan ${quantityPacks} ${packageLabel} gagal divalidasi karena minimum beli ${supplierName} adalah ${minOrderPacks}. Tambah jumlah atau pilih penawaran lain.`,
    };
  }
  if (availablePacks !== null && quantityPacks > availablePacks) {
    return {
      ...base,
      code: 'ABOVE_REPORTED_STOCK',
      message: `Pilihan ${quantityPacks} ${packageLabel} gagal divalidasi karena ${supplierName} melaporkan ${availablePacks}. Kurangi jumlah menjadi paling banyak ${availablePacks} ${packageLabel}.`,
    };
  }
  return undefined;
}

function staleIssue(
  version: OfferVersion,
  latest: OfferVersion | undefined,
  context: OfferContext,
  asOf: Date,
): SelectionIssue | undefined {
  const ids = { offerVersionId: version.id, currentOfferVersionId: latest?.id ?? null };
  if (latest?.id !== version.id) {
    return {
      ...ids,
      code: 'OFFER_SUPERSEDED',
      message: `Penawaran ${version.supplierSku} telah diganti. Muat ulang daftar dan konfirmasi harga versi terkini.`,
    };
  }
  const reason = getBlockedReason(version, context, asOf);
  switch (reason) {
    case 'OFFER_EXPIRED':
      return { ...ids, code: reason, message: `Penawaran ${version.supplierSku} sudah kedaluwarsa. Pilih penawaran yang masih berlaku.` };
    case 'SUPPLIER_INACTIVE':
      return { ...ids, code: reason, message: `Penawaran ${version.supplierSku} tidak dapat dipilih karena PBF nonaktif. Pilih PBF lain.` };
    case 'MEDICINE_NOT_ACTIVE':
      return { ...ids, code: reason, message: `Penawaran ${version.supplierSku} tidak dapat dipilih karena obat RHS nonaktif. Periksa katalog dan perbarui kebutuhan.` };
    case 'MAPPING_CHANGED':
      return { ...ids, code: reason, message: `Penawaran ${version.supplierSku} tidak dapat dipilih karena padanan obat atau kemasan berubah. Periksa padanan atau pilih penawaran lain.` };
    default:
      return undefined;
  }
}

export function validateOfferSelection(
  request: ValidateMarketplaceSelectionRequestDto,
  versions: ReadonlyMap<string, OfferVersion>,
  latest: ReadonlyMap<string, OfferVersion>,
  context: OfferContext,
  asOf: Date,
): SelectionResult {
  const issues: SelectionIssue[] = [];
  const stale: SelectionIssue[] = [];
  const allocated = new Map<string, bigint>();
  const requirementByMedicine = new Map<string, SelectionResult['requirements'][number]>();
  const selections: SelectionResult['selections'] = [];
  const warnings: SelectionResult['warnings'] = [];
  const seenOffers = new Set<string>();
  let subtotal = 0n;

  for (const { medicineId, requestedBaseQty } of request.requirements) {
    const medicine = context.catalog.get(medicineId);
    if (requirementByMedicine.has(medicineId)) {
      issues.push({ code: 'DUPLICATE_REQUIREMENT', medicineId, message: 'Obat muncul lebih dari sekali dalam kebutuhan. Gabungkan jumlahnya dalam satu baris.' });
      continue;
    }
    if (!medicine) {
      issues.push({ code: 'REQUIREMENT_NOT_FOUND', medicineId, message: 'Obat pada kebutuhan tidak ditemukan. Pilih kembali obat dari Katalog Obat.' });
      continue;
    }
    if (!safeQuantity(requestedBaseQty)) {
      issues.push({ code: 'INVALID_QUANTITY', medicineId, requestedBaseQty, message: `Kebutuhan ${medicine.name} bernilai ${requestedBaseQty}. Masukkan bilangan bulat positif dalam satuan dasar.` });
      continue;
    }
    requirementByMedicine.set(medicineId, {
      medicineId, baseUnit: medicine.baseUnit, requestedBaseQty, allocatedBaseQty: 0, remainingBaseQty: requestedBaseQty,
    });
  }

  for (const { offerVersionId, quantityPacks } of request.selections) {
    if (seenOffers.has(offerVersionId)) {
      issues.push({ code: 'DUPLICATE_OFFER', offerVersionId, message: 'Versi yang sama muncul lebih dari sekali. Masukkan jumlah kemasan dalam satu pilihan.' });
      continue;
    }
    seenOffers.add(offerVersionId);
    const version = versions.get(offerVersionId);
    if (!version) {
      issues.push({ code: 'OFFER_NOT_FOUND', offerVersionId, message: 'Versi penawaran tidak ditemukan. Muat ulang daftar dan pilih versi yang tersedia.' });
      continue;
    }
    const conflict = staleIssue(version, latest.get(version.supplierProductId), context, asOf);
    if (conflict) {
      stale.push(conflict);
      continue;
    }
    const requirement = requirementByMedicine.get(version.medicineId);
    if (!requirement) {
      issues.push({ code: 'REQUIREMENT_NOT_FOUND', offerVersionId, medicineId: version.medicineId, message: `Obat pada penawaran ${version.supplierSku} tidak tercantum dalam kebutuhan. Pilih penawaran untuk obat yang diminta.` });
      continue;
    }
    if (!safeQuantity(quantityPacks)) {
      issues.push({ code: 'INVALID_QUANTITY', offerVersionId, quantityPacks, message: `Jumlah pilihan untuk ${version.supplierSku} bernilai ${quantityPacks}. Masukkan bilangan bulat positif atau hapus pilihan ini.` });
      continue;
    }
    const supplierName = context.suppliers.get(version.supplierId)?.name ?? version.supplierSku;
    const unavailable = availabilityIssue(version, quantityPacks, supplierName);
    if (unavailable) {
      issues.push(unavailable);
      continue;
    }

    const lineQuantity = BigInt(quantityPacks) * BigInt(version.unitsPerPack);
    const lineSubtotal = BigInt(quantityPacks) * BigInt(version.pricePerPack);
    allocated.set(version.medicineId, (allocated.get(version.medicineId) ?? 0n) + lineQuantity);
    subtotal += lineSubtotal;
    if (lineQuantity <= MAX_SAFE_TOTAL && lineSubtotal <= MAX_SAFE_TOTAL) {
      selections.push({
        offerVersionId,
        supplierId: version.supplierId,
        medicineId: version.medicineId,
        unitsPerPack: version.unitsPerPack,
        quantityPacks,
        allocatedBaseQty: Number(lineQuantity),
        pricePerPack: version.pricePerPack,
        subtotal: Number(lineSubtotal),
      });
    }
    if (version.availablePacks === null) {
      warnings.push({
        offerVersionId,
        code: 'AVAILABILITY_UNCONFIRMED',
        message: `${supplierName} belum melaporkan stok untuk ${version.supplierSku}. Konfirmasi ketersediaan dengan PBF.`,
      });
    }
  }

  if (stale.length > 0) {
    throw new ConflictException({
      errorCode: 'SELECTION_STALE',
      message: stale[0].message,
      details: { issues: stale },
    });
  }

  const requirements = [...requirementByMedicine.values()].map((requirement) => {
    const { medicineId, requestedBaseQty, baseUnit } = requirement;
    const quantity = allocated.get(medicineId) ?? 0n;
    if (quantity > BigInt(requestedBaseQty)) {
      const excess = quantity - BigInt(requestedBaseQty);
      const medicineName = context.catalog.get(medicineId)?.name ?? medicineId;
      issues.push({
        code: 'OVER_ALLOCATED',
        medicineId,
        requestedBaseQty,
        ...(quantity <= MAX_SAFE_TOTAL && { allocatedBaseQty: Number(quantity) }),
        ...(excess <= MAX_SAFE_TOTAL && { excessBaseQty: Number(excess) }),
        message: `Pilihan untuk ${medicineName} melebihi kebutuhan ${requestedBaseQty} ${baseUnit} sebanyak ${excess} ${baseUnit}. Kurangi jumlah kemasan.`,
      });
      return requirement;
    }
    return {
      ...requirement,
      allocatedBaseQty: Number(quantity),
      remainingBaseQty: requestedBaseQty - Number(quantity),
    };
  });

  if (subtotal > MAX_SAFE_TOTAL) {
    issues.push({
      code: 'TOTAL_TOO_LARGE',
      message: `Subtotal Rp${subtotal} melebihi batas Rp${MAX_SAFE_TOTAL}. Kurangi jumlah kemasan.`,
    });
  }
  if (issues.length > 0) failInvalid(issues);

  const complete = requirements.every((item) => item.remainingBaseQty === 0);
  return {
    origin: request.origin,
    state: complete ? 'COMPLETE' : 'PARTIAL',
    readyForSpReview: complete,
    requirements,
    selections,
    supplierCount: new Set(selections.map((item) => item.supplierId)).size,
    subtotal: Number(subtotal),
    warnings,
  };
}
