import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import {
  API_ROUTES,
  MARKETPLACE_CSV_HEADERS,
  type ConfirmMarketplaceOfferImportMappingRequestDto,
  type MarketplaceOfferImportPreviewDto,
} from '@shared/api-contracts';
import { AppModule } from '../src/app.module';
import { db } from '../src/db';
import {
  categories,
  marketplaceOfferImportRows,
  medicineUomConversions,
  medicines,
  supplierProducts,
  suppliers,
} from '../src/db/operational.schema';
import { configureApp } from '../src/main';
import { assertTestDatabase, closeDatabasePool, resetAndSeedDatabase } from './helpers/test-db.helper';

const OLD_OBSERVATION = '2026-12-16T03:00:00.000Z';
const NEW_OBSERVATION = '2026-12-17T03:00:00.000Z';
const MISSING_ID = '11111111-1111-4111-8111-111111111111';

const conversions = [
  { unitName: 'tablet', multiplierToBase: 1, sellingPriceRegular: 1, sellingPricePartner: 1 },
  { unitName: 'Kotak', multiplierToBase: 100, sellingPriceRegular: 100, sellingPricePartner: 100 },
  { unitName: 'kotak 120', multiplierToBase: 120, sellingPriceRegular: 120, sellingPricePartner: 120 },
];

function csvLine(
  sku: string,
  unitsPerPack = 100,
  observedAt = OLD_OBSERVATION,
  price = '20000',
  packageLabel = 'kotak',
) {
  return [sku, 'Obat uji PBF', packageLabel, unitsPerPack, price, 1, 6, observedAt, '2026-12-31T03:00:00Z', 2].join(',');
}

describe('PR-02 Marketplace PBF offer mapping', () => {
  let app: NestExpressApplication;
  let owner: string;
  let pharmacist: string;
  let cashier: string;
  let medicineId: string;
  let supplierId: string;

  beforeAll(async () => {
    assertTestDatabase();
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication<NestExpressApplication>();
    await configureApp(app);
    await app.init();
  });

  beforeEach(async () => {
    await resetAndSeedDatabase();
    const [[category], [supplier]] = await Promise.all([
      db.select({ id: categories.id }).from(categories).limit(1),
      db.select({ id: suppliers.id }).from(suppliers).limit(1),
    ]);
    supplierId = supplier.id;
    const [medicine] = await db.insert(medicines).values({
      sku: 'MVP-MAPPING-TEST',
      name: 'Obat Uji Mapping',
      categoryId: category.id,
      activeIngredient: 'Bahan uji',
      baseUnit: 'tablet',
    }).returning({ id: medicines.id });
    medicineId = medicine.id;
    await db.insert(medicineUomConversions).values(conversions.map((conversion) => ({
      ...conversion,
      medicineId,
    })));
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
    const response = await request(app.getHttpServer()).post(API_ROUTES.AUTH.LOGIN).send({ email, password }).expect(200);
    return response.body.accessToken;
  }

  function upload(...lines: string[]) {
    return request(app.getHttpServer())
      .post(API_ROUTES.MARKETPLACE.OFFER_IMPORTS)
      .set('Authorization', `Bearer ${owner}`)
      .field('supplierId', supplierId)
      .attach('file', Buffer.from([MARKETPLACE_CSV_HEADERS.join(','), ...lines].join('\n')), {
        filename: 'mapping-test.csv',
        contentType: 'text/csv',
      });
  }

  async function preview(importId: string, query = {}): Promise<MarketplaceOfferImportPreviewDto> {
    const response = await request(app.getHttpServer())
      .get(API_ROUTES.MARKETPLACE.OFFER_IMPORT_PREVIEW(importId))
      .set('Authorization', `Bearer ${owner}`)
      .query(query)
      .expect(200);
    return response.body;
  }

  async function importWithRows(...lines: string[]) {
    const { body } = await upload(...lines).expect(201);
    return preview(body.id);
  }

  function mapping100(revision: number | null = null): ConfirmMarketplaceOfferImportMappingRequestDto {
    return {
      medicineId,
      catalogUnitName: ' kotak ',
      expectedBaseUnit: 'tablet',
      expectedMultiplierToBase: 100,
      expectedMappingRevision: revision,
    };
  }

  function put(importId: string, rowId: string, body: object, token: string | null = owner) {
    const call = request(app.getHttpServer())
      .put(API_ROUTES.MARKETPLACE.OFFER_IMPORT_ROW_MAPPING(importId, rowId))
      .send(body);
    return token ? call.set('Authorization', `Bearer ${token}`) : call;
  }

  it('persists mapping 100, retries without a write, and reuses only new matching imports', async () => {
    const oldUnmapped = await importWithRows(csvLine('001', 100, OLD_OBSERVATION, '19000'));
    const uploaded = await importWithRows(csvLine('001'), csvLine('002'), csvLine('003', 100, OLD_OBSERVATION, ''));
    const row = uploaded.rows[0];
    const confirmed = await put(uploaded.id, row.id, mapping100(), pharmacist).expect(200);
    expect(confirmed.body).toMatchObject({
      importId: uploaded.id,
      row: {
        id: row.id,
        status: 'READY_TO_PUBLISH',
        mappingRevision: 1,
        mappingReviewReason: null,
        previousPackage: null,
        mapping: {
          medicineId,
          medicineSku: 'MVP-MAPPING-TEST',
          medicineName: 'Obat Uji Mapping',
          catalogUnitName: 'Kotak',
          baseUnit: 'tablet',
          multiplierToBase: 100,
          confirmedMappingRevision: 1,
        },
      },
      summary: {
        totalRows: 3,
        validUnmappedRows: 1,
        mappingReviewRequiredRows: 0,
        readyToPublishRows: 1,
        invalidRows: 1,
      },
    });
    const productsBeforeRetry = await db.select().from(supplierProducts);
    const retry = await put(uploaded.id, row.id, mapping100(), pharmacist).expect(200);
    expect(retry.body).toEqual(confirmed.body);
    expect(await db.select().from(supplierProducts)).toEqual(productsBeforeRetry);
    expect(productsBeforeRetry).toHaveLength(1);
    expect(productsBeforeRetry[0].catalogUnitNameKey).toBe('kotak');

    const filtered = await preview(uploaded.id, { status: 'READY_TO_PUBLISH', limit: 1 });
    expect(filtered.rows).toEqual([confirmed.body.row]);
    expect(filtered.matchedRows).toBe(1);
    expect(filtered.summary).toEqual(confirmed.body.summary);
    expect((await preview(oldUnmapped.id)).rows[0]).toMatchObject({
      status: 'VALID_UNMAPPED', mappingRevision: 1, mapping: null,
    });

    const sameFile = await upload(csvLine('001'), csvLine('002'), csvLine('003', 100, OLD_OBSERVATION, '')).expect(200);
    expect(sameFile.body.summary).toEqual(confirmed.body.summary);
    const reused = await importWithRows(
      csvLine('001', 100, NEW_OBSERVATION, '20500'), csvLine('1'), csvLine('skuX'), csvLine('SKUX'),
    );
    expect(reused.rows[0]).toMatchObject({ status: 'READY_TO_PUBLISH', mappingRevision: 1 });
    expect(reused.rows.slice(1).map((item) => item.status)).toEqual([
      'VALID_UNMAPPED', 'VALID_UNMAPPED', 'VALID_UNMAPPED',
    ]);
    const stored = await db.select().from(marketplaceOfferImportRows)
      .where(eq(marketplaceOfferImportRows.id, reused.rows[0].id));
    expect(stored[0].mappingSnapshot).toMatchObject({
      supplierSku: '001',
      confirmedMappingRevision: 1,
      supplierProductId: productsBeforeRetry[0].id,
      confirmedByUserId: productsBeforeRetry[0].confirmedByUserId,
    });
  });

  it('requires newer CSV observations and the exact catalog conversion for a package change', async () => {
    const original = await importWithRows(csvLine('001'));
    const originalRow = original.rows[0];
    await put(original.id, originalRow.id, mapping100()).expect(200);
    const updated = await importWithRows(csvLine('001', 120, NEW_OBSERVATION));
    const updatedRow = updated.rows[0];
    expect(updatedRow).toMatchObject({
      status: 'MAPPING_REVIEW_REQUIRED',
      mappingReviewReason: 'PACKAGE_CHANGED',
      mappingRevision: 1,
      previousPackage: { packageLabel: 'kotak', unitsPerPack: 100, baseUnit: 'tablet' },
      mapping: null,
    });
    const mismatch = await put(updated.id, updatedRow.id, mapping100(1)).expect(422);
    expect(mismatch.body).toMatchObject({
      errorCode: 'PACK_SIZE_MISMATCH',
      details: {
        sourceLine: 2,
        supplierUnitsPerPack: 120,
        catalogMultiplierToBase: 100,
        mappingRevision: 1,
      },
    });
    expect((await preview(updated.id, { status: 'MAPPING_REVIEW_REQUIRED' })).rows).toEqual([updatedRow]);

    const mapping120 = { ...mapping100(1), catalogUnitName: 'kotak 120', expectedMultiplierToBase: 120 };
    const revisionTwo = await put(updated.id, updatedRow.id, mapping120).expect(200);
    expect(revisionTwo.body.row).toMatchObject({
      status: 'READY_TO_PUBLISH',
      mappingRevision: 2,
      mapping: { multiplierToBase: 120, confirmedMappingRevision: 2 },
    });
    expect((await put(updated.id, updatedRow.id, mapping120).expect(200)).body).toEqual(revisionTwo.body);
    expect((await preview(original.id)).rows[0]).toMatchObject({
      status: 'MAPPING_REVIEW_REQUIRED', mappingReviewReason: 'MAPPING_CHANGED', mappingRevision: 2,
      mapping: null, previousPackage: null,
    });
    expect((await put(original.id, originalRow.id, mapping100()).expect(409)).body.errorCode).toBe('MAPPING_REVISION_CONFLICT');
    expect((await put(original.id, originalRow.id, mapping100(2)).expect(409)).body.errorCode).toBe('STALE_PACKAGE_OBSERVATION');

    const equalObservation = await importWithRows(csvLine('001', 120, NEW_OBSERVATION, '20000', 'Kotak'));
    expect(equalObservation.rows[0].mappingReviewReason).toBe('PACKAGE_CHANGED');
    expect((await put(equalObservation.id, equalObservation.rows[0].id, {
      ...mapping120, expectedMappingRevision: 2,
    }).expect(409)).body.errorCode).toBe('STALE_PACKAGE_OBSERVATION');
    const [active] = await db.select().from(supplierProducts);
    expect(active).toMatchObject({ mappingRevision: 2, unitsPerPack: 120 });
    const [storedOriginal] = await db.select().from(marketplaceOfferImportRows)
      .where(eq(marketplaceOfferImportRows.id, originalRow.id));
    expect(storedOriginal.mappingSnapshot).toMatchObject({
      confirmedMappingRevision: 1, unitsPerPack: 100, multiplierToBase: 100,
    });
  });

  it('serializes competing first confirmations for one PBF SKU', async () => {
    const one = await importWithRows(csvLine('001', 100, OLD_OBSERVATION, '19000'));
    const two = await importWithRows(csvLine('001'));
    const requests = await Promise.all([
      put(one.id, one.rows[0].id, mapping100()),
      put(two.id, two.rows[0].id, mapping100()),
    ]);
    expect(requests.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(requests.find(({ status }) => status === 409)?.body.errorCode).toBe('MAPPING_REVISION_CONFLICT');
    const [first] = await db.select().from(supplierProducts);
    expect(first.mappingRevision).toBe(1);
    const reloaded = await Promise.all([preview(one.id), preview(two.id)]);
    expect(reloaded.map(({ rows }) => rows[0].status).sort()).toEqual(['READY_TO_PUBLISH', 'VALID_UNMAPPED']);
    const pending = reloaded.find(({ rows }) => rows[0].status === 'VALID_UNMAPPED')!;
    const reused = await put(pending.id, pending.rows[0].id, mapping100(1)).expect(200);
    expect(reused.body.row).toMatchObject({ status: 'READY_TO_PUBLISH', mappingRevision: 1 });
    expect(await db.select().from(supplierProducts)).toEqual([first]);
  });

  it('keeps the same SKU mapping independent for separate PBFs', async () => {
    const originalSupplierId = supplierId;
    const firstPbfImport = await importWithRows(csvLine('001'));
    await put(firstPbfImport.id, firstPbfImport.rows[0].id, mapping100()).expect(200);

    const otherSupplier = (await db.select({ id: suppliers.id }).from(suppliers))
      .find((supplier) => supplier.id !== originalSupplierId);
    if (!otherSupplier) throw new Error('Expected a second seeded PBF supplier.');

    supplierId = otherSupplier.id;
    const secondPbfImport = await importWithRows(csvLine('001', 120, NEW_OBSERVATION));
    await put(secondPbfImport.id, secondPbfImport.rows[0].id, {
      ...mapping100(),
      catalogUnitName: 'kotak 120',
      expectedMultiplierToBase: 120,
    }).expect(200);
    supplierId = originalSupplierId;

    const products = await db.select().from(supplierProducts);
    expect(products).toHaveLength(2);
    expect(products.map((product) => ({
      supplierId: product.supplierId,
      supplierSku: product.supplierSku,
      unitsPerPack: product.unitsPerPack,
      multiplierToBase: product.multiplierToBase,
    }))).toEqual(expect.arrayContaining([
      { supplierId: originalSupplierId, supplierSku: '001', unitsPerPack: 100, multiplierToBase: 100 },
      { supplierId: otherSupplier.id, supplierSku: '001', unitsPerPack: 120, multiplierToBase: 120 },
    ]));
  });

  it('preserves semantic UOM identity, then reports changed catalog without writing on GET', async () => {
    const uploaded = await importWithRows(csvLine('001'));
    const rowId = uploaded.rows[0].id;
    await put(uploaded.id, rowId, mapping100()).expect(200);
    const [initialConversion] = await db.select().from(medicineUomConversions)
      .where(eq(medicineUomConversions.unitName, 'Kotak'));

    const rewriteConversions = (multiplierToBase: number) => request(app.getHttpServer())
      .patch(API_ROUTES.MEDICINES.UPDATE(medicineId))
      .set('Authorization', `Bearer ${owner}`)
      .send({
        uomConversions: conversions.map((conversion) =>
          conversion.unitName === 'Kotak' ? { ...conversion, unitName: 'KOTAK', multiplierToBase } : conversion),
      })
      .expect(200);

    await rewriteConversions(100);
    const [replacementConversion] = await db.select().from(medicineUomConversions)
      .where(eq(medicineUomConversions.unitName, 'KOTAK'));
    expect(replacementConversion.id).not.toBe(initialConversion.id);
    expect((await preview(uploaded.id)).rows[0].status).toBe('READY_TO_PUBLISH');

    await rewriteConversions(80);
    const storedRows = await db.select().from(marketplaceOfferImportRows);
    const storedProducts = await db.select().from(supplierProducts);
    const review = await preview(uploaded.id, { status: 'MAPPING_REVIEW_REQUIRED' });
    expect(review.rows[0]).toMatchObject({
      status: 'MAPPING_REVIEW_REQUIRED', mappingReviewReason: 'CATALOG_CHANGED', mappingRevision: 1,
      mapping: null, previousPackage: null,
    });
    expect(review.summary).toMatchObject({ readyToPublishRows: 0, mappingReviewRequiredRows: 1 });
    expect(await db.select().from(marketplaceOfferImportRows)).toEqual(storedRows);
    expect(await db.select().from(supplierProducts)).toEqual(storedProducts);
    expect((await put(uploaded.id, rowId, mapping100()).expect(409)).body.errorCode).toBe('CATALOG_CONVERSION_CHANGED');

    const newImport = await importWithRows(csvLine('001', 100, NEW_OBSERVATION));
    expect(newImport.rows[0]).toMatchObject({
      status: 'MAPPING_REVIEW_REQUIRED', mappingReviewReason: 'CATALOG_CHANGED', mapping: null,
    });
    await rewriteConversions(100);
    expect((await preview(uploaded.id)).rows[0].status).toBe('READY_TO_PUBLISH');
    const removed = await request(app.getHttpServer())
      .delete(API_ROUTES.MEDICINES.DELETE(medicineId))
      .set('Authorization', `Bearer ${owner}`)
      .expect(200);
    expect(removed.body.mode).toBe('SOFT_DEACTIVATE');
    expect((await preview(uploaded.id)).rows[0].mappingReviewReason).toBe('CATALOG_CHANGED');
    expect((await put(uploaded.id, rowId, mapping100()).expect(409)).body.errorCode).toBe('CATALOG_CONVERSION_CHANGED');
    expect((await put(uploaded.id, rowId, mapping100(1)).expect(422)).body.errorCode).toBe('MEDICINE_NOT_ACTIVE');
  });

  it('treats duplicate case-normalized UOM names as ambiguous', async () => {
    const uploaded = await importWithRows(csvLine('001'));
    const rowId = uploaded.rows[0].id;
    await put(uploaded.id, rowId, mapping100()).expect(200);
    await db.insert(medicineUomConversions).values({
      medicineId,
      unitName: 'KOTAK',
      multiplierToBase: 100,
      sellingPriceRegular: 100,
      sellingPricePartner: 100,
    });

    const review = await preview(uploaded.id, { status: 'MAPPING_REVIEW_REQUIRED' });
    expect(review.rows[0]).toMatchObject({
      status: 'MAPPING_REVIEW_REQUIRED',
      mappingReviewReason: 'CATALOG_CHANGED',
      mapping: null,
    });
    expect((await put(uploaded.id, rowId, mapping100(1)).expect(409)).body.errorCode)
      .toBe('CATALOG_CONVERSION_CHANGED');
  });

  it('hard deletes an unreferenced medicine and reports a missing medicine', async () => {
    const removed = await request(app.getHttpServer())
      .delete(API_ROUTES.MEDICINES.DELETE(medicineId))
      .set('Authorization', `Bearer ${owner}`)
      .expect(200);
    expect(removed.body).toMatchObject({ id: medicineId, deleted: true, mode: 'HARD_DELETE', isActive: false });
    expect(await db.select().from(medicines).where(eq(medicines.id, medicineId))).toEqual([]);

    const missing = await request(app.getHttpServer())
      .delete(API_ROUTES.MEDICINES.DELETE(MISSING_ID))
      .set('Authorization', `Bearer ${owner}`)
      .expect(404);
    expect(missing.body.errorCode).toBe('NOT_FOUND');
  });

  it('removes uploaded images when the medicine id is invalid or missing', async () => {
    const medicineUploadDirectory = join(process.env.UPLOAD_DIR ?? '', 'medicines');
    const filesBefore = readdirSync(medicineUploadDirectory).sort();
    const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

    for (const id of ['invalid-id', MISSING_ID]) {
      const response = await request(app.getHttpServer())
        .post(API_ROUTES.MEDICINES.UPLOAD_IMAGE(id))
        .set('Authorization', `Bearer ${owner}`)
        .attach('file', pngHeader, { filename: 'medicine.png', contentType: 'image/png' })
        .expect(404);
      expect(response.body.errorCode).toBe('NOT_FOUND');
      expect(readdirSync(medicineUploadDirectory).sort()).toEqual(filesBefore);
    }
  });

  it('rejects malformed, unauthorized, invalid, cross-import, and inactive supplier confirmations', async () => {
    const uploaded = await importWithRows(csvLine('001'), csvLine('002', 100, OLD_OBSERVATION, ''));
    const other = await importWithRows(csvLine('003'));
    const [valid, invalid] = uploaded.rows;

    expect((await put(uploaded.id, valid.id, mapping100(), null).expect(401)).body.errorCode).toBe('UNAUTHORIZED');
    expect((await put(uploaded.id, valid.id, mapping100(), cashier).expect(403)).body.errorCode).toBe('FORBIDDEN');
    expect((await put(uploaded.id, other.rows[0].id, mapping100()).expect(404)).body.errorCode).toBe('NOT_FOUND');
    expect((await put(MISSING_ID, valid.id, mapping100()).expect(404)).body.errorCode).toBe('NOT_FOUND');
    expect((await put(uploaded.id, invalid.id, mapping100()).expect(422)).body.errorCode).toBe('IMPORT_ROW_INVALID');
    expect(invalid).toMatchObject({
      status: 'INVALID', mapping: null, mappingRevision: null, previousPackage: null, mappingReviewReason: null,
    });

    const { expectedMappingRevision: _missingRevision, ...missingRevision } = mapping100();
    for (const body of [missingRevision, { ...mapping100(), expectedMultiplierToBase: '100' }]) {
      expect((await put(uploaded.id, valid.id, body).expect(400)).body.errorCode).toBe('BAD_REQUEST');
    }
    await db.update(suppliers).set({ isActive: false }).where(eq(suppliers.id, supplierId));
    expect((await put(uploaded.id, valid.id, mapping100()).expect(422)).body.errorCode).toBe('SUPPLIER_INACTIVE');
    expect((await preview(uploaded.id)).rows[0].status).toBe('VALID_UNMAPPED');
    expect(await db.select().from(supplierProducts)).toEqual([]);
  });
});
