import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { NestExpressApplication } from '@nestjs/platform-express';
import { and, eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp, configuredCorsOrigins } from '../src/main';
import { seedDatabase } from '../src/db/seed';
import { db } from '../src/db';
import { medicineBatches, medicines, salesTransactions, stockCards, purchaseOrders } from '../src/db/schema';
import { pbfInvoices } from '../src/db/marketplace.schema';
import { MailService } from '../src/modules/mail/mail.service';
import { assertTestDatabase, closeDatabasePool, resetAndSeedDatabase } from './helpers/test-db.helper';

describe('Regresi integritas transaksi dan pemulihan RHS', () => {
  let app: INestApplication;
  let owner: string;
  let pharmacist: string;
  let cashier: string;
  let medicine: typeof medicines.$inferSelect;
  let batch: typeof medicineBatches.$inferSelect;
  const today = () => new Date().toISOString().slice(0, 10);
  const invoice = (number: string, overrides: Record<string, unknown> = {}) => ({
    invoiceNumber: number, supplierId: batch.supplierId, invoiceDate: today(), dueDate: today(),
    items: [{ medicineId: medicine.id, batchNumber: batch.batchNumber, expiryDate: batch.expiryDate,
      uomUnitName: medicine.baseUnit, qtyInUom: 1, purchasePricePerUom: 500, ...overrides }],
  });
  const checkout = (overrides: Record<string, unknown> = {}) => ({
    pricingTier: 'REGULAR', paymentMethod: 'CASH', amountPaid: 100000,
    items: [{ medicineId: medicine.id, uomUnitName: medicine.baseUnit, qtyInUom: 1 }], ...overrides,
  });
  const postInvoice = (number: string, overrides?: Record<string, unknown>) => request(app.getHttpServer())
    .post('/api/v1/invoices').set('Authorization', `Bearer ${pharmacist}`).send(invoice(number, overrides));
  const postSale = (overrides?: Record<string, unknown>) => request(app.getHttpServer())
    .post('/api/v1/sales/checkout').set('Authorization', `Bearer ${cashier}`).send(checkout(overrides));
  const freshBatch = async () => (await db.select().from(medicineBatches).where(eq(medicineBatches.id, batch.id)))[0];

  beforeAll(async () => {
    assertTestDatabase();
    const fixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    const expressApp = fixture.createNestApplication<NestExpressApplication>();
    await configureApp(expressApp);
    app = expressApp;
    await app.listen(0);
  });

  beforeEach(async () => {
    await resetAndSeedDatabase();
    [medicine] = await db.select().from(medicines).where(eq(medicines.sku, 'MED-PCM-500'));
    [batch] = await db.select().from(medicineBatches).where(and(eq(medicineBatches.medicineId, medicine.id), sql`${medicineBatches.expiryDate} > CURRENT_DATE`));
    const login = async (email: string, password: string) => {
      const result = await request(app.getHttpServer()).post('/api/v1/auth/login').send({ email, password }).expect(200);
      return result.body.accessToken as string;
    };
    [owner, pharmacist, cashier] = await Promise.all([
      login('owner@raddina.id', 'RaddinaOwner123!'),
      login('apt.rina@raddina.id', 'RaddinaApt123!'),
      login('kasir.budi@raddina.id', 'RaddinaKasir123!'),
    ]);
  });

  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => { await app?.close(); await closeDatabasePool(); });

  it('menolak reset database aplikasi sebelum seed dijalankan', () => {
    expect(() => assertTestDatabase('postgresql://test:test@localhost/raddina_health_db')).toThrow('Reset ditolak');
    expect(() => assertTestDatabase('postgresql://test:test@localhost/rhs_test_safe')).not.toThrow();
  });

  it('perubahan environment setelah pool dibuat tidak dapat mengarahkan ulang pemeriksaan reset', async () => {
    const previousUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = 'postgresql://test:test@localhost/rhs_test_other';
    try { await expect(resetAndSeedDatabase()).rejects.toThrow('koneksi pool'); }
    finally { process.env.DATABASE_URL = previousUrl; }
    expect((await freshBatch()).currentStock).toBe(batch.currentStock);
  });

  it('produksi menolak seed demo dan CORS yang kosong atau bukan origin HTTPS', async () => {
    const previousMode = process.env.NODE_ENV;
    const previousOrigins = process.env.CORS_ORIGINS;
    process.env.NODE_ENV = 'production';
    try {
      await expect(seedDatabase()).rejects.toThrow();
      for (const origin of ['', ' , ', '*', 'https://', 'http://example.test', 'https://example.test/path', 'https://user:pass@example.test']) {
        process.env.CORS_ORIGINS = origin;
        expect(() => configuredCorsOrigins()).toThrow();
      }
      process.env.CORS_ORIGINS = 'https://pharmacy.example.test,https://staff.example.test';
      expect(configuredCorsOrigins()).toHaveLength(2);
    } finally {
      process.env.NODE_ENV = previousMode;
      if (previousOrigins === undefined) delete process.env.CORS_ORIGINS;
      else process.env.CORS_ORIGINS = previousOrigins;
    }
  });

  it('12 faktur bersamaan menambah batch yang sama tepat 12 satuan', async () => {
    const results = await Promise.all(Array.from({ length: 12 }, (_, n) => postInvoice(`RACE-EXISTING-${n}`)));
    expect(results.map((r) => r.status)).toEqual(Array(12).fill(201));
    const after = await freshBatch();
    expect(after.currentStock).toBe(batch.currentStock + 12);
    expect(after.initialStock).toBe(batch.initialStock + 12);
    const cards = await db.select().from(stockCards).where(and(eq(stockCards.batchId, batch.id), sql`${stockCards.referenceId} LIKE 'RACE-EXISTING-%'`));
    expect(cards).toHaveLength(12);
    expect(cards.map((c) => c.balanceAfter).sort((a, b) => a - b)).toEqual(Array.from({ length: 12 }, (_, n) => batch.currentStock + n + 1));
  });

  it('jalur faktur manual tetap tidak tertaut ke SP dan hanya menambah stok satu kali', async () => {
    const invoiceNumber = 'MANUAL-INVOICE-RECEIPT-REGRESSION';
    const stockBefore = await freshBatch();
    const created = await postInvoice(invoiceNumber).expect(201);
    const [storedInvoice] = await db.select().from(pbfInvoices).where(eq(pbfInvoices.invoiceNumber, invoiceNumber));
    expect(storedInvoice.purchaseOrderId).toBeNull();
    expect(created.body.invoiceNumber).toBe(invoiceNumber);
    expect((await freshBatch()).currentStock).toBe(stockBefore.currentStock + 1);
    expect(await db.select().from(stockCards).where(eq(stockCards.referenceId, invoiceNumber))).toHaveLength(1);
  });

  it('6 faktur bersamaan membuat satu batch baru dengan saldo lengkap', async () => {
    const results = await Promise.all(Array.from({ length: 6 }, (_, n) => postInvoice(`RACE-NEW-${n}`, { batchNumber: 'RACE-NEW-LOT', expiryDate: '2030-12-31' })));
    expect(results.map((r) => r.status)).toEqual(Array(6).fill(201));
    const rows = await db.select().from(medicineBatches).where(eq(medicineBatches.batchNumber, 'RACE-NEW-LOT'));
    expect(rows).toHaveLength(1);
    expect(rows[0].currentStock).toBe(6);
  });

  it('tanggal ED berbeda pada batch yang sama ditolak dan tidak menambah saldo', async () => {
    await postInvoice('WRONG-EXPIRY', { expiryDate: '2035-01-01' }).expect(409);
    expect((await freshBatch()).currentStock).toBe(batch.currentStock);
  });

  it('faktur dan checkout bersamaan mempertahankan saldo stok akhir', async () => {
    const operations = [
      ...Array.from({ length: 6 }, (_, n) => postInvoice(`RACE-MIXED-${n}`)),
      ...Array.from({ length: 4 }, (_, n) => postSale({ idempotencyKey: `mixed-${n}` })),
    ];
    const results = await Promise.all(operations);
    expect(results.map((r) => r.status)).toEqual(Array(10).fill(201));
    expect((await freshBatch()).currentStock).toBe(batch.currentStock + 6 - 4);
  });

  it('6 checkout dengan kunci sama hanya membuat satu struk dan satu potongan', async () => {
    const results = await Promise.all(Array.from({ length: 6 }, () => postSale({ idempotencyKey: 'same-logical-checkout' })));
    expect(results.map((r) => r.status)).toEqual(Array(6).fill(201));
    expect(new Set(results.map((r) => r.body.id)).size).toBe(1);
    expect((await freshBatch()).currentStock).toBe(batch.currentStock - 1);
    expect(results[0].body.cashierName).toBe('Budi Santoso, A.Md.Farm.');
    expect(results[0].body.items[0].batchAllocations[0].batchNumber).toBe(batch.batchNumber);
  });

  it('kunci checkout yang dipakai untuk payload berbeda ditolak 409', async () => {
    await postSale({ idempotencyKey: 'payload-conflict' }).expect(201);
    await postSale({ idempotencyKey: 'payload-conflict', amountPaid: 200000 }).expect(409);
    expect((await freshBatch()).currentStock).toBe(batch.currentStock - 1);
  });

  it('nominal kutipan usang ditolak tanpa menyimpan penjualan', async () => {
    const [{ count: before }] = await db.select({ count: sql<number>`count(*)::int` }).from(salesTransactions);
    await postSale({ expectedTotal: 1, idempotencyKey: 'old-price' }).expect(409);
    const [{ count: after }] = await db.select({ count: sql<number>`count(*)::int` }).from(salesTransactions);
    expect(after).toBe(before);
    expect((await freshBatch()).currentStock).toBe(batch.currentStock);
  });

  it('konversi kemasan dan harga item yang berubah ditolak walaupun total tidak dikirim', async () => {
    for (const expected of [{ expectedMultiplierToBase: 999 }, { expectedUnitSellingPrice: 1 }]) {
      await postSale({ items: [{ medicineId: medicine.id, uomUnitName: medicine.baseUnit, qtyInUom: 1, ...expected }] }).expect(409);
    }
    expect((await freshBatch()).currentStock).toBe(batch.currentStock);
  });

  it('pratinjau dua satuan obat yang sama tidak memakai stok yang sama dua kali', async () => {
    const result = await request(app.getHttpServer()).post('/api/v1/sales/preview-fefo').set('Authorization', `Bearer ${cashier}`)
      .send({ pricingTier: 'REGULAR', items: [
        { medicineId: medicine.id, uomUnitName: 'Box', qtyInUom: 2 },
        { medicineId: medicine.id, uomUnitName: medicine.baseUnit, qtyInUom: batch.currentStock - 199 },
      ] }).expect(200);
    expect(result.body[0].isSufficient).toBe(true);
    expect(result.body[1].isSufficient).toBe(false);
    expect(result.body[1].shortageBaseQty).toBe(1);
  });

  it('delapan refresh serentak hanya menerbitkan satu pasangan token', async () => {
    const login = await request(app.getHttpServer()).post('/api/v1/auth/login')
      .send({ email: 'kasir.budi@raddina.id', password: 'RaddinaKasir123!' }).expect(200);
    const results = await Promise.all(Array.from({ length: 8 }, () => request(app.getHttpServer()).post('/api/v1/auth/refresh')
      .send({ refreshToken: login.body.refreshToken })));
    expect(results.filter((result) => result.status === 200)).toHaveLength(1);
    expect(results.filter((result) => result.status === 401)).toHaveLength(7);
  });

  it('kasir hanya melihat struk sendiri dan tidak menerima harga pokok batch', async () => {
    const own = await postSale().expect(201);
    expect(own.body.items[0].batchAllocations[0]).not.toHaveProperty('unitCostPrice');
    const medicineDetail = await request(app.getHttpServer()).get(`/api/v1/medicines/${medicine.id}`).set('Authorization', `Bearer ${cashier}`).expect(200);
    for (const row of medicineDetail.body.batches) expect(row).not.toHaveProperty('costPricePerBaseUnit');
    const other = await request(app.getHttpServer()).post('/api/v1/sales/checkout').set('Authorization', `Bearer ${pharmacist}`).send(checkout()).expect(201);
    await request(app.getHttpServer()).get(`/api/v1/sales/${other.body.id}`).set('Authorization', `Bearer ${cashier}`).expect(404);
    const list = await request(app.getHttpServer()).get('/api/v1/sales').set('Authorization', `Bearer ${cashier}`).expect(200);
    expect(list.body.items.every((sale: { cashierId: string }) => sale.cashierId === own.body.cashierId)).toBe(true);
  });

  it('checkout multi-obat gagal seluruhnya jika item kedua kekurangan stok', async () => {
    const [other] = await db.select().from(medicines).where(eq(medicines.sku, 'MED-AMX-500'));
    const [{ count: before }] = await db.select({ count: sql<number>`count(*)::int` }).from(salesTransactions);
    await postSale({ amountPaid: 100000000, items: [
      { medicineId: medicine.id, uomUnitName: medicine.baseUnit, qtyInUom: 1 },
      { medicineId: other.id, uomUnitName: other.baseUnit, qtyInUom: 10000 },
    ] }).expect(422);
    const [{ count: after }] = await db.select({ count: sql<number>`count(*)::int` }).from(salesTransactions);
    expect(after).toBe(before);
    expect((await freshBatch()).currentStock).toBe(batch.currentStock);
  });

  it('kasir dilarang membaca analitik, faktur, dan kartu stok melalui URL langsung', async () => {
    for (const path of ['/analytics/pareto', '/invoices', '/inventory/stock-cards']) {
      await request(app.getHttpServer()).get(`/api/v1${path}`).set('Authorization', `Bearer ${cashier}`).expect(403);
    }
  });

  it('periode analitik tidak valid menjadi 400 dan bukan error server', async () => {
    for (const days of ['Infinity', '0', '-1', '1.5', '999999']) {
      await request(app.getHttpServer()).get(`/api/v1/analytics/pareto?days=${days}`).set('Authorization', `Bearer ${pharmacist}`).expect(400);
    }
  });

  it('rekalkulasi memakai periode 7 hari yang diminta', async () => {
    const expected = await request(app.getHttpServer()).get('/api/v1/analytics/pareto?days=7').set('Authorization', `Bearer ${pharmacist}`).expect(200);
    const actual = await request(app.getHttpServer()).post('/api/v1/analytics/pareto/recalculate?days=7').set('Authorization', `Bearer ${pharmacist}`).expect(200);
    expect(actual.body.days).toBe(7);
    expect(actual.body.items).toEqual(expected.body);
  });

  it('satuan dasar obat dengan histori stok tidak bisa diganti diam-diam', async () => {
    const response = await request(app.getHttpServer()).patch(`/api/v1/medicines/${medicine.id}`).set('Authorization', `Bearer ${pharmacist}`)
      .send({ baseUnit: 'Botol' });
    expect({ status: response.status, body: response.body }).toMatchObject({ status: 409 });
    const [after] = await db.select().from(medicines).where(eq(medicines.id, medicine.id));
    expect(after.baseUnit).toBe(medicine.baseUnit);
  });

  it('kartu stok mendukung pencarian dan halaman server dengan total yang sama', async () => {
    const fetchPage = (page: number) => request(app.getHttpServer()).get(`/api/v1/inventory/stock-cards?search=${encodeURIComponent(medicine.name)}&page=${page}&limit=1`)
      .set('Authorization', `Bearer ${pharmacist}`).expect(200);
    const first = await fetchPage(1);
    const second = await fetchPage(2);
    expect(first.body.meta.totalItems).toBeGreaterThan(1);
    expect(first.body.meta.totalItems).toBe(second.body.meta.totalItems);
    expect(first.body.items[0].medicineId).toBe(medicine.id);
    expect(second.body.items[0].id).not.toBe(first.body.items[0].id);
  });

  it('6 penerbitan SP bersamaan memiliki nomor unik', async () => {
    const results = await Promise.all(Array.from({ length: 6 }, () => request(app.getHttpServer()).post('/api/v1/procurement/purchase-orders')
      .set('Authorization', `Bearer ${pharmacist}`).send({ supplierId: batch.supplierId, items: [{ medicineId: medicine.id, orderedBaseQty: 10 }] })));
    expect(results.map((r) => r.status)).toEqual(Array(6).fill(201));
    expect(new Set(results.map((r) => r.body.spNumber)).size).toBe(6);
  });

  it('24 penerbitan SP serentak selesai melampaui kapasitas pool tanpa menunggu koneksi bersarang', async () => {
    jest.spyOn(app.get(MailService), 'sendPurchaseOrderEmail').mockResolvedValue(undefined);
    const results = await Promise.all(Array.from({ length: 24 }, () => request(app.getHttpServer()).post('/api/v1/procurement/purchase-orders')
      .set('Authorization', `Bearer ${pharmacist}`).send({ supplierId: batch.supplierId, items: [{ medicineId: medicine.id, orderedBaseQty: 10 }] })));
    expect(results.map((r) => r.status)).toEqual(Array(24).fill(201));
    expect(new Set(results.map((r) => r.body.spNumber)).size).toBe(24);
    expect(results.every((r) => r.body.status === 'SENT_EMAIL')).toBe(true);
  });

  it('SMTP gagal menyisakan SP ISSUED yang dapat dikirim ulang tanpa membuat SP baru', async () => {
    const sender = jest.spyOn(app.get(MailService), 'sendPurchaseOrderEmail').mockRejectedValueOnce(new Error('SMTP offline fixture'));
    const created = await request(app.getHttpServer()).post('/api/v1/procurement/purchase-orders').set('Authorization', `Bearer ${pharmacist}`)
      .send({ supplierId: batch.supplierId, items: [{ medicineId: medicine.id, orderedBaseQty: 10 }] }).expect(201);
    expect(created.body.status).toBe('ISSUED');
    sender.mockRestore();
    const sent = await request(app.getHttpServer()).post(`/api/v1/procurement/purchase-orders/${created.body.id}/resend`)
      .set('Authorization', `Bearer ${pharmacist}`).expect(200);
    expect(sent.body.id).toBe(created.body.id);
    expect(sent.body.status).toBe('SENT_EMAIL');
    const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(purchaseOrders);
    expect(count).toBe(1);
  });

  it('biaya SP nonnumerik dan jumlah di luar batas ditolak sebelum database', async () => {
    await request(app.getHttpServer()).post('/api/v1/procurement/purchase-orders').set('Authorization', `Bearer ${pharmacist}`)
      .send({ supplierId: batch.supplierId, items: [{ medicineId: medicine.id, orderedBaseQty: 1, estimatedUnitCost: 'bukan-angka' }] }).expect(400);
    await postSale({ items: [{ medicineId: medicine.id, uomUnitName: medicine.baseUnit, qtyInUom: Number.MAX_SAFE_INTEGER }] }).expect(400);
  });

  it('endpoint health mengembalikan status ok, database connected, dan zona waktu Asia/Jakarta', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/health')
      .expect(200);

    expect(response.body).toEqual({
      status: 'ok',
      database: 'connected',
      timezone: 'Asia/Jakarta',
    });
  });

  it('mode owner_managed menutup autofill demo, menolak daftar staf tanpa undangan, dan menerima pemilik', async () => {
    const openConfig = await request(app.getHttpServer())
      .get('/api/v1/auth/config')
      .expect(200);

    expect(openConfig.body).toMatchObject({
      registrationMode: 'demo_open',
      publicRegistrationEnabled: true,
      isDemoMode: true,
      businessTimezone: 'Asia/Jakarta',
    });
    expect(openConfig.body.businessDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    const previousMode = process.env.PUBLIC_REGISTRATION_MODE;
    process.env.PUBLIC_REGISTRATION_MODE = 'owner_managed';
    try {
      const managedConfig = await request(app.getHttpServer())
        .get('/api/v1/auth/config')
        .expect(200);

      expect(managedConfig.body).toMatchObject({
        registrationMode: 'owner_managed',
        publicRegistrationEnabled: true,
        isDemoMode: false,
        businessTimezone: 'Asia/Jakarta',
      });
      expect(managedConfig.body.businessDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);

      await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send({
          email: `blocked.${Date.now()}@raddina.id`,
          password: 'BlockedUser123!',
          fullName: 'Pendaftar Ditolak',
        })
        .expect(400)
        .expect((response) => {
          expect(response.body.message).toMatch(/hanya dapat dibuat melalui undangan/);
        });

      const owner = await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send({
          email: 'owner-managed-integrity@example.invalid',
          password: 'OwnerManagedTest123!',
          fullName: 'Pemilik Uji Registrasi',
          pharmacyName: 'Apotek Uji Registrasi',
        })
        .expect(201);
      expect(owner.body.user.role).toBe('OWNER');
      const outlets = await request(app.getHttpServer())
        .get('/api/v1/outlets')
        .set('Authorization', `Bearer ${owner.body.accessToken}`)
        .expect(200);
      expect(outlets.body).toMatchObject({ mode: 'owner', outlets: [{ name: 'Apotek Uji Registrasi' }] });

    } finally {
      if (previousMode === undefined) {
        delete process.env.PUBLIC_REGISTRATION_MODE;
      } else {
        process.env.PUBLIC_REGISTRATION_MODE = previousMode;
      }
    }
  });

  it('pindaian faktur hanya dapat diakses lewat API berizin RBAC dan jalur statis /uploads/invoices ditutup 404', async () => {
    const createdInvoice = await postInvoice('INV-SCAN-RBAC-001').expect(201);
    const invoiceId = createdInvoice.body.id as string;

    const validPdfBuffer = Buffer.from(
      '%PDF-1.4\n%âãÏÓ\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF',
    );

    const uploaded = await request(app.getHttpServer())
      .post(`/api/v1/invoices/${invoiceId}/scan`)
      .set('Authorization', `Bearer ${pharmacist}`)
      .attach('file', validPdfBuffer, 'faktur-rbac.pdf')
      .expect(201);

    const scanFilePath = uploaded.body.scanFilePath as string;
    expect(scanFilePath).toMatch(/^\/uploads\/invoices\/.+\.pdf$/i);

    // Jalur statis langsung wajib tertutup 404
    await request(app.getHttpServer())
      .get(scanFilePath)
      .expect(404);

    // Tanpa token wajib 401
    await request(app.getHttpServer())
      .get(`/api/v1/invoices/${invoiceId}/scan`)
      .expect(401);

    // Peran CASHIER wajib 403
    await request(app.getHttpServer())
      .get(`/api/v1/invoices/${invoiceId}/scan`)
      .set('Authorization', `Bearer ${cashier}`)
      .expect(403);

    // Peran PHARMACIST dan OWNER wajib 200 dengan header privasi & nosniff
    for (const token of [pharmacist, owner]) {
      const scanRes = await request(app.getHttpServer())
        .get(`/api/v1/invoices/${invoiceId}/scan`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(scanRes.headers['cache-control']).toContain('private');
      expect(scanRes.headers['cache-control']).toContain('no-store');
      expect(scanRes.headers['x-content-type-options']).toBe('nosniff');
      expect(scanRes.headers['content-type']).toContain('application/pdf');
    }
  });

  it('idempotensi penerbitan SP mengembalikan SP identik untuk payload sama dan menolak 409 untuk payload berbeda', async () => {
    const mailSpy = jest
      .spyOn(app.get(MailService), 'sendPurchaseOrderEmail')
      .mockResolvedValue(undefined);

    const idempotencyKey = `po-idem-${Date.now()}`;
    const payload = {
      idempotencyKey,
      supplierId: batch.supplierId,
      notes: 'Pemesanan rutin paracetamol',
      items: [{ medicineId: medicine.id, orderedBaseQty: 25 }],
    };

    const first = await request(app.getHttpServer())
      .post('/api/v1/procurement/purchase-orders')
      .set('Authorization', `Bearer ${pharmacist}`)
      .send(payload)
      .expect(201);

    const second = await request(app.getHttpServer())
      .post('/api/v1/procurement/purchase-orders')
      .set('Authorization', `Bearer ${pharmacist}`)
      .send(payload)
      .expect(201);

    expect(second.body.id).toBe(first.body.id);
    expect(second.body.spNumber).toBe(first.body.spNumber);
    expect(mailSpy).toHaveBeenCalledTimes(1);

    await request(app.getHttpServer())
      .post('/api/v1/procurement/purchase-orders')
      .set('Authorization', `Bearer ${pharmacist}`)
      .send({
        ...payload,
        items: [{ medicineId: medicine.id, orderedBaseQty: 50 }],
      })
      .expect(409);

    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(purchaseOrders);
    expect(count).toBe(1);
  });
});
