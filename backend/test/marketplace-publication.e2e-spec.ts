import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { asc, count, eq } from 'drizzle-orm';
import {
  API_ROUTES,
  MARKETPLACE_CSV_HEADERS,
  type ConfirmMarketplaceOfferImportMappingRequestDto,
  type MarketplacePublicationReviewDto,
  type MarketplaceOfferImportPreviewDto,
  type PublishMarketplaceOfferImportRequestDto,
} from '@shared/api-contracts';
import { AppModule } from '../src/app.module';
import { db } from '../src/db';
import {
  categories,
  medicineBatches,
  medicineUomConversions,
  medicines,
  pbfInvoices,
  purchaseOrders,
  stockCards,
  supplierOfferVersions,
  supplierProducts,
  suppliers,
} from '../src/db/operational.schema';
import { configureApp } from '../src/main';
import { assertTestDatabase, closeDatabasePool, resetAndSeedDatabase } from './helpers/test-db.helper';

const MISSING_ID = '11111111-1111-4111-8111-111111111111';
const VALID_UNTIL = '2026-12-31T23:59:59.000Z';

interface OfferInput {
  supplierSku: string;
  unitsPerPack?: number;
  pricePerPack?: number;
  minOrderPacks?: number;
  availablePacks?: number | null;
  observedAt?: string;
  validUntil?: string;
  estimatedDeliveryDays?: number | null;
}

function csvLine(input: OfferInput): string {
  return [
    input.supplierSku,
    'Obat uji Marketplace',
    'kotak',
    input.unitsPerPack ?? 100,
    input.pricePerPack ?? 20000,
    input.minOrderPacks ?? 10,
    input.availablePacks === null ? '' : input.availablePacks ?? 60,
    input.observedAt ?? '2026-12-16T03:00:00.000Z',
    input.validUntil ?? VALID_UNTIL,
    input.estimatedDeliveryDays === null ? '' : input.estimatedDeliveryDays ?? 2,
  ].join(',');
}

describe('PR-03 Marketplace publication and offer selection', () => {
  let app: NestExpressApplication;
  let owner: string;
  let pharmacist: string;
  let cashier: string;
  let supplierAId: string;
  let supplierBId: string;
  let medicineId: string;

  beforeAll(async () => {
    assertTestDatabase();
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication<NestExpressApplication>();
    await configureApp(app);
    await app.init();
  });

  beforeEach(async () => {
    await resetAndSeedDatabase();
    const [[category], [supplierA]] = await Promise.all([
      db.select({ id: categories.id }).from(categories).limit(1),
      db.select({ id: suppliers.id }).from(suppliers).orderBy(asc(suppliers.code)).limit(1),
    ]);
    supplierAId = supplierA.id;
    const [supplierB] = await db.insert(suppliers).values({
      code: 'MVP-MARKETPLACE-B',
      name: 'PBF B untuk Uji',
      email: 'pbf-b@example.invalid',
      phone: '080000000002',
      izinPbfNo: 'IZIN-UJI-B',
      address: 'Alamat uji B',
    }).returning({ id: suppliers.id });
    supplierBId = supplierB.id;
    const [medicine] = await db.insert(medicines).values({
      sku: 'MVP-MARKETPLACE-PR03',
      name: 'Obat Uji Marketplace',
      categoryId: category.id,
      activeIngredient: 'Bahan aktif uji',
      baseUnit: 'tablet',
    }).returning({ id: medicines.id });
    medicineId = medicine.id;
    await db.insert(medicineUomConversions).values([
      { medicineId, unitName: 'tablet', multiplierToBase: 1, sellingPriceRegular: 1, sellingPricePartner: 1 },
      { medicineId, unitName: 'Kotak', multiplierToBase: 100, sellingPriceRegular: 100, sellingPricePartner: 100 },
      { medicineId, unitName: 'Kotak 120', multiplierToBase: 120, sellingPriceRegular: 120, sellingPricePartner: 120 },
    ]);
    [owner, pharmacist, cashier] = await Promise.all([
      login('owner@raddina.id', 'RaddinaOwner123!'),
      login('apt.rina@raddina.id', 'RaddinaApt123!'),
      login('kasir.budi@raddina.id', 'RaddinaKasir123!'),
    ]);
  });

  afterAll(async () => {
    if (app) await app.close();
    await closeDatabasePool();
  });

  async function login(email: string, password: string): Promise<string> {
    const response = await request(app.getHttpServer())
      .post(API_ROUTES.AUTH.LOGIN)
      .send({ email, password })
      .expect(200);
    return response.body.accessToken;
  }

  async function upload(supplierId: string, rows: OfferInput[]) {
    const contents = [MARKETPLACE_CSV_HEADERS.join(','), ...rows.map(csvLine)].join('\n');
    const response = await request(app.getHttpServer())
      .post(API_ROUTES.MARKETPLACE.OFFER_IMPORTS)
      .set('Authorization', `Bearer ${owner}`)
      .field('supplierId', supplierId)
      .attach('file', Buffer.from(contents), {
        filename: `offers-${rows[0]?.supplierSku ?? 'empty'}.csv`,
        contentType: 'text/csv',
      })
      .expect(201);
    return response.body as { id: string };
  }

  async function preview(importId: string): Promise<MarketplaceOfferImportPreviewDto> {
    const response = await request(app.getHttpServer())
      .get(API_ROUTES.MARKETPLACE.OFFER_IMPORT_PREVIEW(importId))
      .set('Authorization', `Bearer ${owner}`)
      .expect(200);
    return response.body;
  }

  async function review(importId: string, token: string | null = owner): Promise<MarketplacePublicationReviewDto> {
    const call = request(app.getHttpServer())
      .get(API_ROUTES.MARKETPLACE.OFFER_IMPORT_PUBLICATION_REVIEW(importId));
    if (token) call.set('Authorization', `Bearer ${token}`);
    const response = await call.expect(200);
    return response.body;
  }

  async function mapRow(
    importId: string,
    rowId: string,
    mappingRevision: number | null,
    unitsPerPack = 100,
  ) {
    const body: ConfirmMarketplaceOfferImportMappingRequestDto = {
      medicineId,
      catalogUnitName: unitsPerPack === 100 ? 'Kotak' : 'Kotak 120',
      expectedBaseUnit: 'tablet',
      expectedMultiplierToBase: unitsPerPack,
      expectedMappingRevision: mappingRevision,
    };
    return request(app.getHttpServer())
      .put(API_ROUTES.MARKETPLACE.OFFER_IMPORT_ROW_MAPPING(importId, rowId))
      .set('Authorization', `Bearer ${owner}`)
      .send(body)
      .expect(200);
  }

  async function publishOne(
    supplierId: string,
    input: OfferInput,
    key = `publication-${input.supplierSku}-${input.observedAt ?? 'old'}`,
  ) {
    const uploaded = await upload(supplierId, [input]);
    const imported = await preview(uploaded.id);
    const row = imported.rows[0];
    await mapRow(uploaded.id, row.id, row.mappingRevision);
    const publicationReview = await review(uploaded.id);
    const body: PublishMarketplaceOfferImportRequestDto = {
      reviewToken: publicationReview.reviewToken,
      publishRowIds: [row.id],
      excludeRowIds: [],
    };
    const response = await request(app.getHttpServer())
      .post(API_ROUTES.MARKETPLACE.PUBLISH_OFFER_IMPORT(uploaded.id))
      .set('Authorization', `Bearer ${owner}`)
      .set('Idempotency-Key', key)
      .send(body)
      .expect(201);
    return { importId: uploaded.id, rowId: row.id, review: publicationReview, body, receipt: response.body };
  }

  async function sideEffectCounts() {
    const [[orders], [invoices], [batches], [cards]] = await Promise.all([
      db.select({ total: count() }).from(purchaseOrders),
      db.select({ total: count() }).from(pbfInvoices),
      db.select({ total: count() }).from(medicineBatches),
      db.select({ total: count() }).from(stockCards),
    ]);
    return [orders.total, invoices.total, batches.total, cards.total];
  }

  it('reviews and publishes an explicit row partition, then returns the exact receipt on replay', async () => {
    const uploaded = await upload(supplierAId, [
      { supplierSku: 'PUB-READY' },
      { supplierSku: 'PUB-UNMAPPED', pricePerPack: 24000 },
    ]);
    const imported = await preview(uploaded.id);
    await mapRow(uploaded.id, imported.rows[0].id, imported.rows[0].mappingRevision);
    const currentReview = await review(uploaded.id);
    expect(currentReview.summary).toEqual({ publishableRows: 1, excludeRequiredRows: 1, alreadyPublishedRows: 0 });
    expect(currentReview.rows.map((row) => row.decision)).toEqual(['NEW', 'BLOCKED']);

    const requestBody: PublishMarketplaceOfferImportRequestDto = {
      reviewToken: currentReview.reviewToken,
      publishRowIds: [imported.rows[0].id],
      excludeRowIds: [],
    };
    const incomplete = await request(app.getHttpServer())
      .post(API_ROUTES.MARKETPLACE.PUBLISH_OFFER_IMPORT(uploaded.id))
      .set('Authorization', `Bearer ${owner}`)
      .set('Idempotency-Key', 'publication-incomplete')
      .send(requestBody)
      .expect(422);
    expect(incomplete.body.errorCode).toBe('PUBLICATION_SELECTION_INVALID');

    const excludedBody = { ...requestBody, excludeRowIds: [imported.rows[1].id] };
    const beforeSideEffects = await sideEffectCounts();
    const first = await request(app.getHttpServer())
      .post(API_ROUTES.MARKETPLACE.PUBLISH_OFFER_IMPORT(uploaded.id))
      .set('Authorization', `Bearer ${owner}`)
      .set('Idempotency-Key', 'publication-explicit-partition')
      .send(excludedBody)
      .expect(201);
    const afterSideEffects = await sideEffectCounts();
    expect(afterSideEffects).toEqual(beforeSideEffects);
    expect(first.body.published).toHaveLength(1);
    expect(first.body.excludedRowIds).toEqual([imported.rows[1].id]);

    const replay = await request(app.getHttpServer())
      .post(API_ROUTES.MARKETPLACE.PUBLISH_OFFER_IMPORT(uploaded.id))
      .set('Authorization', `Bearer ${owner}`)
      .set('Idempotency-Key', 'publication-explicit-partition')
      .send(excludedBody)
      .expect(200);
    expect(replay.body).toEqual(first.body);
    const refreshedReview = await review(uploaded.id);
    expect(refreshedReview.latestPublication).toEqual(first.body);
    expect(refreshedReview.rows[0]).toMatchObject({
      decision: 'ALREADY_PUBLISHED',
      publishedOfferVersionId: first.body.published[0].offerVersionId,
    });
    expect((await preview(uploaded.id)).rows[0].publishedOfferVersionId).toBe(first.body.published[0].offerVersionId);

    const conflict = await request(app.getHttpServer())
      .post(API_ROUTES.MARKETPLACE.PUBLISH_OFFER_IMPORT(uploaded.id))
      .set('Authorization', `Bearer ${owner}`)
      .set('Idempotency-Key', 'publication-explicit-partition')
      .send({ ...excludedBody, excludeRowIds: [] })
      .expect(409);
    expect(conflict.body.errorCode).toBe('IDEMPOTENCY_KEY_CONFLICT');
  });

  it('rejects a stale review after the SKU mapping changes without creating versions', async () => {
    const originalImport = await upload(supplierAId, [{ supplierSku: 'STALE-SKU' }]);
    const originalPreview = await preview(originalImport.id);
    await mapRow(originalImport.id, originalPreview.rows[0].id, null);
    const staleReview = await review(originalImport.id);

    const changedImport = await upload(supplierAId, [{
      supplierSku: 'STALE-SKU',
      unitsPerPack: 120,
      observedAt: '2026-12-17T03:00:00.000Z',
    }]);
    const changedPreview = await preview(changedImport.id);
    await mapRow(changedImport.id, changedPreview.rows[0].id, 1, 120);

    const result = await request(app.getHttpServer())
      .post(API_ROUTES.MARKETPLACE.PUBLISH_OFFER_IMPORT(originalImport.id))
      .set('Authorization', `Bearer ${owner}`)
      .set('Idempotency-Key', 'stale-mapping-review')
      .send({
        reviewToken: staleReview.reviewToken,
        publishRowIds: [originalPreview.rows[0].id],
        excludeRowIds: [],
      })
      .expect(409);
    expect(result.body.errorCode).toBe('PUBLICATION_REVIEW_STALE');
    expect(await db.select().from(supplierOfferVersions)).toEqual([]);
  });

  it('keeps a later expired version as the head and never falls back to an older price', async () => {
    const first = await publishOne(supplierAId, {
      supplierSku: 'EXPIRY-SKU',
      observedAt: '2026-12-01T03:00:00.000Z',
      validUntil: '2027-01-01T00:00:00.000Z',
      pricePerPack: 20000,
    }, 'expiry-first');
    const second = await publishOne(supplierAId, {
      supplierSku: 'EXPIRY-SKU',
      observedAt: '2026-12-02T03:00:00.000Z',
      validUntil: '2026-12-03T00:00:00.000Z',
      pricePerPack: 21000,
    }, 'expiry-latest');
    expect(first.receipt.published[0].offerVersionId).not.toBe(second.receipt.published[0].offerVersionId);

    const response = await request(app.getHttpServer())
      .get(API_ROUTES.MARKETPLACE.OFFERS)
      .set('Authorization', `Bearer ${owner}`)
      .query({ medicineId })
      .expect(200);
    expect(response.body.offers).toHaveLength(1);
    expect(response.body.offers[0]).toMatchObject({
      offerVersionId: second.receipt.published[0].offerVersionId,
      pricePerPack: 21000,
      selectable: false,
      blockedReason: 'OFFER_EXPIRED',
    });

    const staleSelection = await request(app.getHttpServer())
      .post(API_ROUTES.MARKETPLACE.VALIDATE_SELECTION)
      .set('Authorization', `Bearer ${owner}`)
      .send({
        origin: 'MARKETPLACE',
        requirements: [{ medicineId, requestedBaseQty: 1000 }],
        selections: [{ offerVersionId: first.receipt.published[0].offerVersionId, quantityPacks: 10 }],
      })
      .expect(409);
    expect(staleSelection.body.errorCode).toBe('SELECTION_STALE');
  });

  it('validates the 60/40 split, exact totals, and minimum, stock, and over-allocation bounds', async () => {
    const [before] = await db.select({ total: count() }).from(supplierProducts);
    const a = await publishOne(supplierAId, {
      supplierSku: 'SPLIT-A',
      pricePerPack: 20000,
      minOrderPacks: 10,
      availablePacks: 60,
    }, 'split-a');
    const b = await publishOne(supplierBId, {
      supplierSku: 'SPLIT-B',
      pricePerPack: 21000,
      minOrderPacks: 10,
      availablePacks: 100,
    }, 'split-b');
    const [after] = await db.select({ total: count() }).from(supplierProducts);
    expect(Number(after.total) - Number(before.total)).toBe(2);

    const sideEffectsBefore = await sideEffectCounts();
    const partial = await request(app.getHttpServer())
      .post(API_ROUTES.MARKETPLACE.VALIDATE_SELECTION)
      .set('Authorization', `Bearer ${owner}`)
      .send({
        origin: 'DEFEKTA',
        requirements: [{ medicineId, requestedBaseQty: 10000 }],
        selections: [{ offerVersionId: a.receipt.published[0].offerVersionId, quantityPacks: 60 }],
      })
      .expect(200);
    expect(partial.body).toMatchObject({
      state: 'PARTIAL',
      readyForSpReview: false,
      requirements: [{ allocatedBaseQty: 6000, remainingBaseQty: 4000 }],
      subtotal: 1200000,
    });

    const complete = await request(app.getHttpServer())
      .post(API_ROUTES.MARKETPLACE.VALIDATE_SELECTION)
      .set('Authorization', `Bearer ${pharmacist}`)
      .send({
        origin: 'DEFEKTA',
        requirements: [{ medicineId, requestedBaseQty: 10000 }],
        selections: [
          { offerVersionId: a.receipt.published[0].offerVersionId, quantityPacks: 60 },
          { offerVersionId: b.receipt.published[0].offerVersionId, quantityPacks: 40 },
        ],
      })
      .expect(200);
    expect(complete.body).toMatchObject({
      state: 'COMPLETE',
      readyForSpReview: true,
      requirements: [{ allocatedBaseQty: 10000, remainingBaseQty: 0 }],
      supplierCount: 2,
      subtotal: 2040000,
    });
    expect(await sideEffectCounts()).toEqual(sideEffectsBefore);

    const aboveStock = await request(app.getHttpServer())
      .post(API_ROUTES.MARKETPLACE.VALIDATE_SELECTION)
      .set('Authorization', `Bearer ${owner}`)
      .send({
        origin: 'MARKETPLACE',
        requirements: [{ medicineId, requestedBaseQty: 10000 }],
        selections: [{ offerVersionId: a.receipt.published[0].offerVersionId, quantityPacks: 61 }],
      })
      .expect(422);
    expect(aboveStock.body.details.issues.map((issue: { code: string }) => issue.code)).toContain('ABOVE_REPORTED_STOCK');

    const belowMinimum = await request(app.getHttpServer())
      .post(API_ROUTES.MARKETPLACE.VALIDATE_SELECTION)
      .set('Authorization', `Bearer ${owner}`)
      .send({
        origin: 'MARKETPLACE',
        requirements: [{ medicineId, requestedBaseQty: 10000 }],
        selections: [{ offerVersionId: a.receipt.published[0].offerVersionId, quantityPacks: 5 }],
      })
      .expect(422);
    expect(belowMinimum.body.details.issues.map((issue: { code: string }) => issue.code)).toContain('BELOW_MIN_ORDER');

    const overallocated = await request(app.getHttpServer())
      .post(API_ROUTES.MARKETPLACE.VALIDATE_SELECTION)
      .set('Authorization', `Bearer ${owner}`)
      .send({
        origin: 'MARKETPLACE',
        requirements: [{ medicineId, requestedBaseQty: 10000 }],
        selections: [
          { offerVersionId: a.receipt.published[0].offerVersionId, quantityPacks: 60 },
          { offerVersionId: b.receipt.published[0].offerVersionId, quantityPacks: 41 },
        ],
      })
      .expect(422);
    expect(overallocated.body.details.issues).toContainEqual(expect.objectContaining({
      code: 'OVER_ALLOCATED',
      excessBaseQty: 100,
    }));
  });

  it('allows unreported availability with a warning and denies cashier access', async () => {
    const offer = await publishOne(supplierAId, {
      supplierSku: 'UNREPORTED-STOCK',
      availablePacks: null,
    }, 'unreported-stock');
    const noToken = await request(app.getHttpServer())
      .get(API_ROUTES.MARKETPLACE.OFFERS)
      .query({ medicineId })
      .expect(401);
    expect(noToken.body.errorCode).toBe('UNAUTHORIZED');

    const denied = await request(app.getHttpServer())
      .post(API_ROUTES.MARKETPLACE.VALIDATE_SELECTION)
      .set('Authorization', `Bearer ${cashier}`)
      .send({
        origin: 'MARKETPLACE',
        requirements: [{ medicineId, requestedBaseQty: 1000 }],
        selections: [{ offerVersionId: offer.receipt.published[0].offerVersionId, quantityPacks: 10 }],
      })
      .expect(403);
    expect(denied.body.errorCode).toBe('FORBIDDEN');

    const result = await request(app.getHttpServer())
      .post(API_ROUTES.MARKETPLACE.VALIDATE_SELECTION)
      .set('Authorization', `Bearer ${owner}`)
      .send({
        origin: 'MARKETPLACE',
        requirements: [{ medicineId, requestedBaseQty: 1000 }],
        selections: [{ offerVersionId: offer.receipt.published[0].offerVersionId, quantityPacks: 10 }],
      })
      .expect(200);
    expect(result.body.state).toBe('COMPLETE');
    expect(result.body.warnings.map((warning: { code: string }) => warning.code)).toContain('AVAILABILITY_UNCONFIRMED');
  });

  it('returns consistent catalog and PBF counts with stable filtered pagination', async () => {
    await publishOne(supplierAId, {
      supplierSku: 'DIRECTORY-AVAILABLE',
      availablePacks: 60,
      observedAt: '2026-12-16T03:00:00.000Z',
    }, 'directory-available');
    await publishOne(supplierBId, {
      supplierSku: 'DIRECTORY-ZERO',
      availablePacks: 0,
      observedAt: '2026-12-17T03:00:00.000Z',
    }, 'directory-zero');
    const directorySupplierIds = [supplierAId, supplierBId];
    for (let index = 1; index <= 9; index++) {
      const [supplier] = await db.insert(suppliers).values({
        code: `MVP-DIRECTORY-${String(index).padStart(2, '0')}`,
        name: `PBF Direktori ${String(index).padStart(2, '0')}`,
        email: `directory-${index}@example.invalid`,
        phone: `0800000000${String(index).padStart(2, '0')}`,
        izinPbfNo: `IZIN-DIREKTORI-${index}`,
        address: `Alamat uji direktori ${index}`,
      }).returning({ id: suppliers.id });
      directorySupplierIds.push(supplier.id);
      await publishOne(supplier.id, {
        supplierSku: `DIRECTORY-${String(index).padStart(2, '0')}`,
      }, `directory-${index}`);
    }

    const catalog = await request(app.getHttpServer())
      .get(API_ROUTES.MARKETPLACE.CATALOG)
      .query({ q: 'MVP-MARKETPLACE-PR03', availability: 'ALL', limit: 10 })
      .set('Authorization', `Bearer ${owner}`)
      .expect(200);
    expect(catalog.body.meta).toMatchObject({ totalItems: 1, page: 1, limit: 10 });
    expect(catalog.body.items[0]).toMatchObject({ offerCount: 11, supplierCount: 11 });
    expect(catalog.body.items[0].referenceOffer.selectable).toBe(true);
    expect(catalog.body.items[0].referenceOffer.supplierId).not.toBe(supplierBId);

    const selectableCatalog = await request(app.getHttpServer())
      .get(API_ROUTES.MARKETPLACE.CATALOG)
      .query({ q: 'MVP-MARKETPLACE-PR03', availability: 'SELECTABLE' })
      .set('Authorization', `Bearer ${pharmacist}`)
      .expect(200);
    expect(selectableCatalog.body.items[0]).toMatchObject({ offerCount: 10, supplierCount: 10 });

    const firstPage = await request(app.getHttpServer())
      .get(API_ROUTES.MARKETPLACE.SUPPLIER_DIRECTORY)
      .query({ productQ: 'MVP-MARKETPLACE-PR03', sort: 'name', page: 1, limit: 10 })
      .set('Authorization', `Bearer ${owner}`)
      .expect(200);
    expect(firstPage.body.meta).toMatchObject({ totalItems: 11, page: 1, limit: 10, totalPages: 2 });
    expect(firstPage.body.items).toHaveLength(10);

    const secondPage = await request(app.getHttpServer())
      .get(API_ROUTES.MARKETPLACE.SUPPLIER_DIRECTORY)
      .query({ productQ: 'MVP-MARKETPLACE-PR03', sort: 'name', page: 2, limit: 10 })
      .set('Authorization', `Bearer ${owner}`)
      .expect(200);
    expect(secondPage.body.meta).toMatchObject({ totalItems: 11, page: 2, limit: 10, totalPages: 2 });
    expect(secondPage.body.items).toHaveLength(1);
    const pagedSupplierIds = [...firstPage.body.items, ...secondPage.body.items].map((item: { supplierId: string }) => item.supplierId);
    expect(new Set(pagedSupplierIds).size).toBe(11);
    expect(new Set(pagedSupplierIds)).toEqual(new Set(directorySupplierIds));
    const supplierNames = [...firstPage.body.items, ...secondPage.body.items].map((item: { supplierName: string }) => item.supplierName);
    expect(supplierNames).toEqual([...supplierNames].sort((left, right) => left.localeCompare(right, 'id')));

    const blocked = await request(app.getHttpServer())
      .get(API_ROUTES.MARKETPLACE.SUPPLIER_DIRECTORY)
      .query({ productQ: 'MVP-MARKETPLACE-PR03', availability: 'BLOCKED' })
      .set('Authorization', `Bearer ${owner}`)
      .expect(200);
    expect(blocked.body.meta.totalItems).toBe(1);
    expect(blocked.body.items[0]).toMatchObject({ supplierId: supplierBId, offerCount: 1, selectableOfferCount: 0, blockedReason: 'OUT_OF_STOCK' });

    await request(app.getHttpServer())
      .get(API_ROUTES.MARKETPLACE.CATALOG)
      .set('Authorization', `Bearer ${cashier}`)
      .expect(403);
    await request(app.getHttpServer())
      .get(API_ROUTES.MARKETPLACE.SUPPLIER_DIRECTORY)
      .set('Authorization', `Bearer ${cashier}`)
      .expect(403);
  });

  it('soft-deactivates a medicine retained by a published historical offer after its SKU is remapped', async () => {
    const first = await publishOne(supplierAId, {
      supplierSku: 'HISTORY-REMAP',
      observedAt: '2026-12-16T03:00:00.000Z',
    }, 'history-remap-first');
    const remapped = await upload(supplierAId, [{
      supplierSku: 'HISTORY-REMAP',
      unitsPerPack: 120,
      observedAt: '2026-12-17T03:00:00.000Z',
    }]);
    const remappedPreview = await preview(remapped.id);
    await mapRow(remapped.id, remappedPreview.rows[0].id, 1, 120);

    const removed = await request(app.getHttpServer())
      .delete(API_ROUTES.MEDICINES.DELETE(medicineId))
      .set('Authorization', `Bearer ${owner}`)
      .expect(200);
    expect(removed.body).toMatchObject({ id: medicineId, mode: 'SOFT_DEACTIVATE', isActive: false });
    expect(await db.select().from(medicines).where(eq(medicines.id, medicineId))).toHaveLength(1);
    expect(first.receipt.published[0].offerVersionId).toBeTruthy();
  });
});
