import { describeOffer, type OfferVersion } from '../src/modules/marketplace/offer-versions';

const validUntil = new Date('2026-12-17T12:00:00.000Z');

const version: OfferVersion = {
  id: 'offer-version-1',
  publicationId: 'publication-1',
  importId: 'import-1',
  importRowId: 'import-row-1',
  publicationOrder: 1,
  supplierId: 'supplier-1',
  supplierProductId: 'supplier-product-1',
  supplierSku: 'SKU-1',
  productName: 'Paracetamol',
  medicineId: 'medicine-1',
  medicineSku: 'MED-1',
  medicineName: 'Paracetamol 500 mg',
  packageLabel: 'box',
  unitsPerPack: 100,
  pricePerPack: 10000,
  minOrderPacks: 1,
  availablePacks: 10,
  observedAt: new Date('2026-12-17T11:00:00.000Z'),
  validUntil,
  estimatedDeliveryDays: 1,
  catalogUnitName: 'tablet',
  baseUnit: 'tablet',
  multiplierToBase: 1,
  mappingRevision: 1,
  mappingConfirmedByUserId: 'user-1',
  mappingConfirmedAt: new Date('2026-12-17T10:00:00.000Z'),
  createdAt: new Date('2026-12-17T11:00:00.000Z'),
};

describe('describeOffer expiry boundary', () => {
  it('marks an offer expired when the current time equals validUntil', () => {
    const offer = describeOffer(
      version,
      { products: new Map(), suppliers: new Map(), catalog: new Map() },
      validUntil,
    );

    expect(offer.selectable).toBe(false);
    expect(offer.blockedReason).toBe('OFFER_EXPIRED');
  });
});
