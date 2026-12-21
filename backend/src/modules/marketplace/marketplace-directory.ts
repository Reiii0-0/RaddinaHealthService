import type {
  MarketplaceCatalogItemDto,
  MarketplaceCatalogResponseDto,
  MarketplaceDirectoryQueryDto,
  MarketplaceOfferDto,
  MarketplaceSupplierDirectoryItemDto,
  MarketplaceSupplierDirectoryResponseDto,
  PaginatedResponse,
} from '@shared/api-contracts';
import type { MappingCatalogMedicine } from './offer-import-mapping';
import type { OfferVersion } from './offer-versions';

export interface DirectoryOffer {
  medicine: MappingCatalogMedicine;
  version: OfferVersion;
  offer: MarketplaceOfferDto;
  location: string | null;
}

export function catalogPage(
  rows: readonly DirectoryOffer[],
  query: MarketplaceDirectoryQueryDto,
): MarketplaceCatalogResponseDto {
  const groups = new Map<string, { item: MarketplaceCatalogItemDto; supplierIds: Set<string> }>();
  for (const { medicine, offer, version } of rows) {
    if (!matchesAvailability(offer, query.availability) ||
        !includesSearch(query.q, medicine.name, medicine.sku, version.productName, offer.supplierSku)) continue;

    let group = groups.get(medicine.id);
    if (!group) {
      group = {
        item: {
          medicineId: medicine.id,
          medicineName: medicine.name,
          sku: medicine.sku,
          baseUnit: medicine.baseUnit,
          offerCount: 0,
          supplierCount: 0,
          referenceOffer: offer,
          latestObservedAt: offer.observedAt,
        },
        supplierIds: new Set<string>(),
      };
      groups.set(medicine.id, group);
    }
    const { item, supplierIds } = group;
    supplierIds.add(offer.supplierId);
    item.offerCount++;
    item.supplierCount = supplierIds.size;
    if (!item.latestObservedAt || offer.observedAt > item.latestObservedAt) {
      item.latestObservedAt = offer.observedAt;
    }
    if (!item.referenceOffer || compareReferenceOffers(offer, item.referenceOffer) < 0) {
      item.referenceOffer = offer;
    }
  }
  const items = [...groups.values()].map(({ item }) => item);
  items.sort((left, right) =>
    compareDirectoryRows(left.latestObservedAt, right.latestObservedAt, left.medicineName, right.medicineName, query.sort) ||
    left.medicineId.localeCompare(right.medicineId),
  );
  return paginate(items, query);
}

export function supplierDirectoryPage(
  rows: readonly DirectoryOffer[],
  query: MarketplaceDirectoryQueryDto,
): MarketplaceSupplierDirectoryResponseDto {
  const suppliers = new Map<string, MarketplaceSupplierDirectoryItemDto>();
  for (const { medicine, offer, version, location } of rows) {
    if (!matchesAvailability(offer, query.availability) ||
        !includesSearch(query.q, offer.supplierName) ||
        !includesSearch(query.productQ, medicine.name, medicine.sku, version.productName, offer.supplierSku)) continue;

    let supplier = suppliers.get(offer.supplierId);
    if (!supplier) {
      supplier = {
        supplierId: offer.supplierId,
        supplierName: offer.supplierName,
        location,
        logoUrl: null,
        offerCount: 0,
        selectableOfferCount: 0,
        latestObservedAt: offer.observedAt,
        blockedReason: offer.blockedReason,
      };
      suppliers.set(offer.supplierId, supplier);
    }
    supplier.offerCount++;
    if (offer.selectable) supplier.selectableOfferCount++;
    if (!supplier.latestObservedAt || offer.observedAt > supplier.latestObservedAt) {
      supplier.latestObservedAt = offer.observedAt;
    }
    if (supplier.blockedReason !== offer.blockedReason) supplier.blockedReason = null;
  }
  const items = [...suppliers.values()].sort((left, right) =>
    compareDirectoryRows(left.latestObservedAt, right.latestObservedAt, left.supplierName, right.supplierName, query.sort) ||
    left.supplierId.localeCompare(right.supplierId),
  );
  return paginate(items, query);
}

function matchesAvailability(offer: MarketplaceOfferDto, filter: MarketplaceDirectoryQueryDto['availability']) {
  if (filter === 'SELECTABLE') return offer.selectable;
  if (filter === 'BLOCKED') return !offer.selectable;
  return true;
}

function includesSearch(value: string | undefined, ...fields: string[]): boolean {
  const query = value?.toLocaleLowerCase('id');
  return !query || fields.some((field) => field.toLocaleLowerCase('id').includes(query));
}

function compareReferenceOffers(left: MarketplaceOfferDto, right: MarketplaceOfferDto): number {
  if (left.selectable !== right.selectable) return left.selectable ? -1 : 1;
  const leftCost = BigInt(left.pricePerPack) * BigInt(right.unitsPerPack);
  const rightCost = BigInt(right.pricePerPack) * BigInt(left.unitsPerPack);
  if (leftCost !== rightCost) return leftCost < rightCost ? -1 : 1;
  return right.observedAt.localeCompare(left.observedAt) || left.offerVersionId.localeCompare(right.offerVersionId);
}

function compareDirectoryRows(
  leftUpdated: string | null,
  rightUpdated: string | null,
  leftName: string,
  rightName: string,
  sort: MarketplaceDirectoryQueryDto['sort'],
): number {
  const byName = leftName.localeCompare(rightName, 'id');
  if (sort !== 'updated') return byName;
  return (rightUpdated ?? '').localeCompare(leftUpdated ?? '') || byName;
}

function paginate<T>(items: T[], query: MarketplaceDirectoryQueryDto): PaginatedResponse<T> {
  const { page = 1, limit = 25 } = query;
  const offset = (page - 1) * limit;
  return {
    items: items.slice(offset, offset + limit),
    meta: { page, limit, totalItems: items.length, totalPages: Math.ceil(items.length / limit) },
  };
}
