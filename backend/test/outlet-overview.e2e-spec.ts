import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { API_ROUTES } from '@shared/api-contracts';
import { AppModule } from '../src/app.module';
import { operationalDatabase } from '../src/db';
import { categories, expenseEntries, medicineBatches, medicines, pbfInvoices, saleItemBatchAllocations, saleItems, salesTransactions, suppliers } from '../src/db/schema';
import { configureApp } from '../src/main';
import { assertTestDatabase, closeDatabasePool, resetAndSeedDatabase } from './helpers/test-db.helper';

const period = { dateFrom: '2026-01-16', dateTo: '2026-01-16' };
const password = 'RhsOverviewTest2026!';

async function seedOverview(outlet: string, owner: string, revenue: number, cost: string, expense: number, currentStock: number) {
  const database = operationalDatabase(outlet);
  await database.transaction(async tx => {
    const [category] = await tx.insert(categories).values({ name: 'Kategori sintetis' }).returning();
    const [medicine] = await tx.insert(medicines).values({
      name: 'Obat sintetis', sku: 'UJI-01', categoryId: category.id,
      activeIngredient: 'Contoh', baseUnit: 'Tablet', minStockBaseUnit: 2,
    }).returning();
    const [supplier] = await tx.insert(suppliers).values({
      code: 'UJI-01', name: 'Pemasok sintetis', address: 'Alamat uji', phone: '123', email: 'supplier@rhs.test', izinPbfNo: 'TEST-01',
    }).returning();
    const [batch] = await tx.insert(medicineBatches).values({
      medicineId: medicine.id, supplierId: supplier.id, batchNumber: 'B-01', expiryDate: '2099-12-31',
      initialStock: 3, currentStock, costPricePerBaseUnit: cost,
    }).returning();

    const registerSale = async (receiptNumber: string, createdAt: string, subtotal: number) => {
      const [sale] = await tx.insert(salesTransactions).values({
        receiptNumber, cashierId: owner, totalAmount: subtotal, amountPaid: subtotal, changeAmount: 0, createdAt: new Date(createdAt),
      }).returning();
      const [item] = await tx.insert(saleItems).values({
        saleId: sale.id, medicineId: medicine.id, uomUnitName: 'Tablet', qtyInUom: 1, multiplierToBase: 1,
        totalBaseQty: 1, unitSellingPrice: subtotal, subtotal,
      }).returning();
      await tx.insert(saleItemBatchAllocations).values({
        saleItemId: item.id, batchId: batch.id, batchNumberSnapshot: batch.batchNumber,
        expiryDateSnapshot: batch.expiryDate, allocatedBaseQty: 1, unitCostPriceSnapshot: cost,
      });
    };

    await registerSale('STRUK-SAMA', '2026-01-15T17:00:00.000Z', revenue);
    await registerSale('SEBELUM-PERIODE', '2026-01-15T16:59:59.999Z', 999);
    await tx.insert(expenseEntries).values({
      recordedByUserId: owner, expenseDate: period.dateFrom, category: 'OTHER', description: 'Biaya sintetis', amount: expense, paymentMethod: 'CASH',
    });
    await tx.insert(pbfInvoices).values({
      invoiceNumber: 'FAKTUR-SAMA', receivedByUserId: owner, supplierId: supplier.id,
      invoiceDate: '2026-01-10', dueDate: '2026-02-10', totalAmount: 90,
    });
  });
}

describe('Ringkasan pemilik lintas apotek', () => {
  let app: NestExpressApplication;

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

  it('menjumlahkan hasil per skema dan menerapkan filter izin serta tanggal WIB', async () => {
    const api = request(app.getHttpServer());
    const register = (email: string, pharmacyName: string) => api.post(API_ROUTES.AUTH.REGISTER)
      .send({ email, fullName: 'Pemilik Uji Ringkasan', password, pharmacyName }).expect(201);
    const owner = (await register('overview@rhs.test', 'Apotek A')).body;
    const first = (await api.get(API_ROUTES.OUTLETS.LIST).auth(owner.accessToken, { type: 'bearer' }).expect(200)).body.outlets[0];
    const second = (await api.post(API_ROUTES.OUTLETS.CREATE).auth(owner.accessToken, { type: 'bearer' }).send({ name: 'Apotek B' }).expect(201)).body;
    const other = (await register('outside-overview@rhs.test', 'Apotek C')).body;
    const foreign = (await api.get(API_ROUTES.OUTLETS.LIST).auth(other.accessToken, { type: 'bearer' }).expect(200)).body.outlets[0];

    await seedOverview(first.id, owner.user.id, 1100, '125.7500', 70, 0);
    await seedOverview(second.id, owner.user.id, 2300, '50.5000', 80, 2);
    await seedOverview(foreign.id, other.user.id, 9000, '100.0000', 100, 0);

    const overview = (token = owner.accessToken, outletId?: string) =>
      api.get(API_ROUTES.OUTLETS.OVERVIEW).auth(token, { type: 'bearer' }).query({ ...period, ...(outletId ? { outletId } : {}) });

    const combined = await overview().set('X-RHS-Pharmacy', second.id).expect('Cache-Control', 'private, no-store').expect(200);
    const firstTotals = {
      revenue: 1100, costOfGoodsSold: 126, transactionCount: 1, expenseTotal: 70,
      unpaidInvoiceTotal: 90, unpaidInvoiceCount: 1, lowStockProducts: 0, outOfStockProducts: 1,
    };
    expect(combined.body).toMatchObject({
      filter: null,
      period: { ...period, timeZone: 'Asia/Jakarta' },
      outlets: [first, second],
      totals: {
        revenue: 3400, costOfGoodsSold: 177, transactionCount: 2, expenseTotal: 150,
        unpaidInvoiceTotal: 180, unpaidInvoiceCount: 2, lowStockProducts: 1, outOfStockProducts: 1,
      },
      rows: [{ ...first, totals: firstTotals }, { ...second, totals: { revenue: 2300, costOfGoodsSold: 51 } }],
    });
    const filtered = await overview(owner.accessToken, first.id).expect(200);
    expect(filtered.body).toMatchObject({ filter: first.id, outlets: [first, second], totals: firstTotals, rows: [{ ...first, totals: firstTotals }] });
    const existingReport = await api.get(API_ROUTES.ANALYTICS.FINANCIAL_REPORT).auth(owner.accessToken, { type: 'bearer' })
      .set('X-RHS-Pharmacy', first.id).query(period).expect(200);
    expect(existingReport.body.summary).toMatchObject({ revenue: 1100, costOfGoodsSold: 126, transactionCount: 1, expenseTotal: 70 });
    await overview(owner.accessToken, foreign.id).expect(403);
    await api.get(API_ROUTES.OUTLETS.OVERVIEW).auth(owner.accessToken, { type: 'bearer' })
      .query({ dateFrom: '2026-02-01', dateTo: '2026-01-01' }).expect(400);

    const firstAlerts = await api.get(API_ROUTES.NOTIFICATIONS.ACTIVE)
      .auth(owner.accessToken, { type: 'bearer' }).set('X-RHS-Pharmacy', first.id).expect(200);
    expect(firstAlerts.body.items).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'OUT_OF_STOCK' })]));
    const firstHistory = await api.get(API_ROUTES.NOTIFICATIONS.HISTORY)
      .auth(owner.accessToken, { type: 'bearer' }).set('X-RHS-Pharmacy', first.id).expect(200);
    const firstOccurrence = firstHistory.body.items.find((item: { type: string }) => item.type === 'OUT_OF_STOCK');
    expect(firstOccurrence).toBeDefined();

    const secondAlerts = await api.get(API_ROUTES.NOTIFICATIONS.ACTIVE)
      .auth(owner.accessToken, { type: 'bearer' }).set('X-RHS-Pharmacy', second.id).expect(200);
    expect(secondAlerts.body.items).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'LOW_STOCK' })]));
    const secondHistory = await api.get(API_ROUTES.NOTIFICATIONS.HISTORY)
      .auth(owner.accessToken, { type: 'bearer' }).set('X-RHS-Pharmacy', second.id).expect(200);
    const secondOccurrence = secondHistory.body.items.find((item: { type: string }) => item.type === 'LOW_STOCK');
    expect(secondOccurrence).toBeDefined();
    await api.post(API_ROUTES.NOTIFICATIONS.MARK_HISTORY_READ(secondOccurrence.id))
      .auth(owner.accessToken, { type: 'bearer' }).set('X-RHS-Pharmacy', first.id).expect(404);

    await api.post(API_ROUTES.OUTLETS.CREATE_STAFF(first.id)).auth(owner.accessToken, { type: 'bearer' })
      .send({ fullName: 'Staf Uji', email: 'staff-overview@rhs.test', password }).expect(201);
    const staff = (await api.post(API_ROUTES.AUTH.LOGIN).send({ email: 'staff-overview@rhs.test', password }).expect(200)).body;
    await overview(staff.accessToken).expect(403);

    const legacy = (await api.post(API_ROUTES.AUTH.LOGIN).send({ email: 'owner@raddina.id', password: 'RaddinaOwner123!' }).expect(200)).body;
    expect((await overview(legacy.accessToken).expect(200)).body.outlets).toEqual([{ id: null, name: 'Ruang kerja lama' }]);
    await overview(legacy.accessToken, first.id).expect(403);
  });
});
