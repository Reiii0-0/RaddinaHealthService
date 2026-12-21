import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { API_ROUTES, MARKETPLACE_CSV_HEADERS } from '@shared/api-contracts';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/main';
import { assertTestDatabase, closeDatabasePool, resetAndSeedDatabase } from './helpers/test-db.helper';

describe('Isolasi apotek baru', () => {
  let app: NestExpressApplication;
  const password = 'RhsOutletTest2026!';

  beforeAll(async () => {
    assertTestDatabase();
    await resetAndSeedDatabase();
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication<NestExpressApplication>();
    await configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    if (app) await app.close();
    await closeDatabasePool();
  });

  it('membuat apotek kosong dan membatasi akses pemilik serta staf', async () => {
    const api = request(app.getHttpServer());
    const registered = await api.post(API_ROUTES.AUTH.REGISTER)
      .send({ email: 'owner-outlets@rhs.test', fullName: 'Pemilik Dua Apotek', password, pharmacyName: 'Apotek Melati' })
      .expect(201);
    const owner = registered.body.accessToken;
    expect(registered.body.user.role).toBe('OWNER');

    const list = await api.get(API_ROUTES.OUTLETS.LIST).auth(owner, { type: 'bearer' }).expect(200);
    const first = list.body.outlets[0].id;
    expect(list.body).toMatchObject({ mode: 'owner', outlets: [{ name: 'Apotek Melati' }] });
    const second = (await api.post(API_ROUTES.OUTLETS.CREATE).auth(owner, { type: 'bearer' })
      .send({ name: 'Apotek Kenanga' }).expect(201)).body.id;

    const scoped = (outletId: string, token = owner) =>
      api.get(API_ROUTES.CATEGORIES.LIST).auth(token, { type: 'bearer' }).set('X-RHS-Pharmacy', outletId);

    await api.get(API_ROUTES.CATEGORIES.LIST).auth(owner, { type: 'bearer' }).expect(403);
    await scoped(first).expect(200, []);
    await scoped(second).expect(200, []);
    const category = await api.post(API_ROUTES.CATEGORIES.CREATE).auth(owner, { type: 'bearer' })
      .set('X-RHS-Pharmacy', first).send({ name: 'Kategori Apotek Melati' }).expect(201);
    expect((await scoped(first).expect(200)).body).toEqual([expect.objectContaining({ id: category.body.id })]);
    await scoped(second).expect(200, []);
    await api.patch(API_ROUTES.CATEGORIES.UPDATE(category.body.id)).auth(owner, { type: 'bearer' })
      .set('X-RHS-Pharmacy', second).send({ name: 'Bukan data apotek ini' }).expect(404);

    const medicine = await api.post(API_ROUTES.MEDICINES.CREATE).auth(owner, { type: 'bearer' })
      .set('X-RHS-Pharmacy', first).send({
        sku: 'RHS-TEST-OUTLET', name: 'Obat sintetis outlet', categoryId: category.body.id,
        activeIngredient: 'Zat sintetis', baseUnit: 'Tablet', classification: 'BEBAS', minStockBaseUnit: 10,
        uomConversions: [
          { unitName: 'Tablet', multiplierToBase: 1, sellingPriceRegular: 1000, sellingPricePartner: 900 },
          { unitName: 'kotak', multiplierToBase: 100, sellingPriceRegular: 100_000, sellingPricePartner: 90_000 },
        ],
      }).expect(201);
    const alerts = (id: string) => api.get(API_ROUTES.NOTIFICATIONS.ACTIVE).auth(owner, { type: 'bearer' })
      .set('X-RHS-Pharmacy', id).expect(200);
    expect((await alerts(first)).body).toMatchObject({ activeCount: 1, items: [{ type: 'OUT_OF_STOCK', affectedCount: 1 }] });
    expect((await alerts(second)).body).toMatchObject({ activeCount: 0, items: [] });

    const secondCategory = await api.post(API_ROUTES.CATEGORIES.CREATE).auth(owner, { type: 'bearer' })
      .set('X-RHS-Pharmacy', second).send({ name: 'Kategori Marketplace Kenanga' }).expect(201);
    const secondMedicine = await api.post(API_ROUTES.MEDICINES.CREATE).auth(owner, { type: 'bearer' })
      .set('X-RHS-Pharmacy', second).send({
        sku: 'RHS-TEST-MARKETPLACE-SHARED-SKU', name: 'Obat sintetis outlet', categoryId: secondCategory.body.id,
        activeIngredient: 'Zat sintetis', baseUnit: 'Tablet', classification: 'BEBAS', minStockBaseUnit: 10,
        uomConversions: [
          { unitName: 'Tablet', multiplierToBase: 1, sellingPriceRegular: 1000, sellingPricePartner: 900 },
          { unitName: 'kotak', multiplierToBase: 100, sellingPriceRegular: 100_000, sellingPricePartner: 90_000 },
        ],
      }).expect(201);
    const supplierData = {
      code: 'PBF-TEST-OUTLET-SHARED', name: 'PBF Sintetis Isolasi',
      email: 'pbf-outlet@example.invalid', phone: '080000000010',
      izinPbfNo: 'IZIN-OUTLET-SHARED', address: 'Alamat PBF sintetis',
    };
    const firstSupplier = await api.post(API_ROUTES.SUPPLIERS.CREATE).auth(owner, { type: 'bearer' })
      .set('X-RHS-Pharmacy', first).send(supplierData).expect(201);
    const secondSupplier = await api.post(API_ROUTES.SUPPLIERS.CREATE).auth(owner, { type: 'bearer' })
      .set('X-RHS-Pharmacy', second).send(supplierData).expect(201);
    const publishOutletOffer = async (outletId: string, supplierId: string, medicineId: string, price: number) => {
      const csv = [MARKETPLACE_CSV_HEADERS.join(','), [
        'SHARED-PBF-SKU', 'Obat sintetis outlet', 'kotak', 100, price, 1, 20,
        new Date(Date.now() - 60_000).toISOString(), new Date(Date.now() + 90 * 86_400_000).toISOString(), 2,
      ].join(',')].join('\n');
      const uploaded = await api.post(API_ROUTES.MARKETPLACE.OFFER_IMPORTS).auth(owner, { type: 'bearer' })
        .set('X-RHS-Pharmacy', outletId).field('supplierId', supplierId)
        .attach('file', Buffer.from(csv), { filename: 'shared-pbf-sku.csv', contentType: 'text/csv' }).expect(201);
      const preview = await api.get(API_ROUTES.MARKETPLACE.OFFER_IMPORT_PREVIEW(uploaded.body.id))
        .auth(owner, { type: 'bearer' }).set('X-RHS-Pharmacy', outletId).expect(200);
      const row = preview.body.rows[0];
      await api.put(API_ROUTES.MARKETPLACE.OFFER_IMPORT_ROW_MAPPING(uploaded.body.id, row.id))
        .auth(owner, { type: 'bearer' }).set('X-RHS-Pharmacy', outletId)
        .send({ medicineId, catalogUnitName: 'kotak', expectedBaseUnit: 'Tablet',
          expectedMultiplierToBase: 100, expectedMappingRevision: row.mappingRevision }).expect(200);
      const review = await api.get(API_ROUTES.MARKETPLACE.OFFER_IMPORT_PUBLICATION_REVIEW(uploaded.body.id))
        .auth(owner, { type: 'bearer' }).set('X-RHS-Pharmacy', outletId).expect(200);
      await api.post(API_ROUTES.MARKETPLACE.PUBLISH_OFFER_IMPORT(uploaded.body.id))
        .auth(owner, { type: 'bearer' }).set('X-RHS-Pharmacy', outletId).set('Idempotency-Key', `outlet-offer-${outletId}`)
        .send({ reviewToken: review.body.reviewToken, publishRowIds: [row.id], excludeRowIds: [] }).expect(201);
    };
    await publishOutletOffer(first, firstSupplier.body.id, medicine.body.id, 20_000);
    await publishOutletOffer(second, secondSupplier.body.id, secondMedicine.body.id, 31_000);
    const outletCatalog = (outletId: string) => api.get(API_ROUTES.MARKETPLACE.CATALOG).auth(owner, { type: 'bearer' })
      .set('X-RHS-Pharmacy', outletId).query({ q: 'SHARED-PBF-SKU' }).expect(200);
    const [firstCatalog, secondCatalog] = await Promise.all([outletCatalog(first), outletCatalog(second)]);
    expect(firstCatalog.body.items).toHaveLength(1);
    expect(secondCatalog.body.items).toHaveLength(1);
    expect(firstCatalog.body.items[0].referenceOffer).toMatchObject({ supplierId: firstSupplier.body.id, pricePerPack: 20_000 });
    expect(secondCatalog.body.items[0].referenceOffer).toMatchObject({ supplierId: secondSupplier.body.id, pricePerPack: 31_000 });
    expect(firstCatalog.body.items[0].referenceOffer.supplierId).not.toBe(secondCatalog.body.items[0].referenceOffer.supplierId);

    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jg9sAAAAASUVORK5CYII=', 'base64');
    const uploaded = await api.post(API_ROUTES.MEDICINES.UPLOAD_IMAGE(medicine.body.id)).auth(owner, { type: 'bearer' })
      .set('X-RHS-Pharmacy', first).attach('file', png, 'obat-uji.png').expect(201);
    const path = uploaded.body.imagePath;
    expect(path).toMatch(/^\/api\/v1\/medicines\//);
    await api.get(path).auth(owner, { type: 'bearer' }).set('X-RHS-Pharmacy', first).expect('Content-Type', /image\/png/).expect(200);
    await api.get(path).auth(owner, { type: 'bearer' }).set('X-RHS-Pharmacy', second).expect(404);

    const other = await api.post(API_ROUTES.AUTH.REGISTER).send({
      email: 'another-outlet@rhs.test', fullName: 'Pemilik Apotek Lain', password, pharmacyName: 'Apotek Mawar',
    }).expect(201);
    await scoped(first, other.body.accessToken).expect(403);
    await api.post(API_ROUTES.OUTLETS.CREATE_STAFF(first)).auth(other.body.accessToken, { type: 'bearer' })
      .send({ email: 'foreign@rhs.test', fullName: 'Staf Lain', password }).expect(403);

    const staffEmail = 'attached-staff@rhs.test';
    const staff = await api.post(API_ROUTES.OUTLETS.CREATE_STAFF(first)).auth(owner, { type: 'bearer' })
      .send({ email: staffEmail, fullName: 'Staf Melati', password }).expect(201);
    await api.post(API_ROUTES.OUTLETS.CREATE_STAFF(second)).auth(owner, { type: 'bearer' })
      .send({ email: staffEmail, fullName: 'Staf Melati', password }).expect(409);
    await api.patch(API_ROUTES.USERS.UPDATE_ROLE_SIPA(staff.body.id)).auth(owner, { type: 'bearer' })
      .set('X-RHS-Pharmacy', first).send({ role: 'OWNER' }).expect(400);
    await api.patch(API_ROUTES.USERS.UPDATE_ROLE_SIPA(staff.body.id)).auth(owner, { type: 'bearer' })
      .set('X-RHS-Pharmacy', first).send({ role: 'PHARMACIST', noSipa: 'SIMULASI-01', sipaExpiryDate: '2099-12-31' }).expect(200);
    const signIn = await api.post(API_ROUTES.AUTH.LOGIN).send({ email: staffEmail, password }).expect(200);
    const staffToken = signIn.body.accessToken;
    expect(signIn.body.user).toMatchObject({ role: 'PHARMACIST', isSipaActive: true });
    await api.patch(API_ROUTES.AUTH.UPDATE_PROFILE).auth(staffToken, { type: 'bearer' })
      .send({ bio: 'Profil uji apoteker.' }).expect(200);
    const profile = await api.get(API_ROUTES.AUTH.ME).auth(staffToken, { type: 'bearer' }).expect(200);
    expect(profile.body).toMatchObject({ bio: 'Profil uji apoteker.', role: 'PHARMACIST' });
    const staffOutlets = await api.get(API_ROUTES.OUTLETS.LIST).auth(staffToken, { type: 'bearer' }).expect(200);
    expect(staffOutlets.body).toEqual({ mode: 'staff', outlets: [{ id: first, name: 'Apotek Melati' }] });
    await scoped(first, staffToken).expect(200);
    await scoped(second, staffToken).expect(403);
    await api.post(API_ROUTES.OUTLETS.CREATE).auth(staffToken, { type: 'bearer' }).send({ name: 'Apotek Staf' }).expect(403);

    const legacy = await api.post(API_ROUTES.AUTH.LOGIN).send({ email: 'owner@raddina.id', password: 'RaddinaOwner123!' }).expect(200);
    const legacyToken = legacy.body.accessToken;
    await api.get(API_ROUTES.OUTLETS.LIST).auth(legacyToken, { type: 'bearer' }).expect(200, { mode: 'legacy', outlets: [] });
    await scoped(first, legacyToken).expect(403);
    const legacyUsers = await api.get(API_ROUTES.USERS.LIST).auth(legacyToken, { type: 'bearer' }).expect(200);
    expect(legacyUsers.body.some((row: { id: string }) => row.id === staff.body.id)).toBe(false);
  });
});
