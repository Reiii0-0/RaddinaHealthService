import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { and, asc, count, eq } from 'drizzle-orm';
import { API_ROUTES, MARKETPLACE_CSV_HEADERS, type CheckoutSaleRequestDto, type FefoItemPreviewDto, type MarketplacePurchaseReviewRequestDto, type PreviewFefoRequestDto, type PublishMarketplaceOfferImportRequestDto } from '@shared/api-contracts';
import { AppModule } from '../src/app.module';
import { db } from '../src/db';
import { categories, invoiceReceiptAttempts, marketplacePurchaseEmailAttempts, marketplacePurchaseIssueAttempts, medicineBatches, medicineUomConversions, medicines, pbfInvoiceItems, pbfInvoices, purchaseOrderItems, purchaseOrders, saleItems, salesTransactions, stockCards, suppliers } from '../src/db/operational.schema';
import { configureApp } from '../src/main';
import { MailService } from '../src/modules/mail/mail.service';
import { assertTestDatabase, closeDatabasePool, resetAndSeedDatabase } from './helpers/test-db.helper';

const FIXTURE_NOW = Date.now();
const VALID_UNTIL = new Date(FIXTURE_NOW + 90 * 24 * 60 * 60 * 1_000).toISOString();
const OBSERVED_AT = new Date(FIXTURE_NOW - 5 * 60 * 1_000).toISOString();
const UPDATED_OBSERVED_AT = new Date(FIXTURE_NOW - 60 * 1_000).toISOString();
interface OfferInput { supplierSku: string; pricePerPack: number; availablePacks: number; observedAt: string; catalogUnitName?: string }

describe('Marketplace purchase orders and receipts', () => {
  let app: NestExpressApplication;
  let mailMock: { sendPurchaseOrderEmail: jest.Mock };
  let ownerToken: string;
  let pharmacistToken: string;
  let expiredPharmacistToken: string;
  let cashierToken: string;
  let supplierAId: string;
  let supplierBId: string;
  let medicineId: string;

  beforeAll(async () => {
    assertTestDatabase();
    mailMock = { sendPurchaseOrderEmail: jest.fn().mockResolvedValue({}) };
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailService).useValue(mailMock).compile();
    app = module.createNestApplication<NestExpressApplication>();
    await configureApp(app);
    await app.init();
  });

  beforeEach(async () => {
    mailMock.sendPurchaseOrderEmail.mockReset().mockResolvedValue({});
    await resetAndSeedDatabase();
    const [[category], [supplierA]] = await Promise.all([
      db.select({ id: categories.id }).from(categories).limit(1),
      db.select({ id: suppliers.id }).from(suppliers).orderBy(asc(suppliers.code)).limit(1),
    ]);
    supplierAId = supplierA.id;
    const [supplierB] = await db.insert(suppliers).values({
      code: 'MVP-MARKETPLACE-PO-B', name: 'PBF B untuk Uji SP', email: 'pbf-b@example.invalid',
      phone: '080000000002', izinPbfNo: 'IZIN-UJI-PO-B', address: 'Alamat uji PBF B',
    }).returning({ id: suppliers.id });
    supplierBId = supplierB.id;
    const [medicine] = await db.insert(medicines).values({
      sku: 'MVP-MARKETPLACE-PO', name: 'Obat Uji SP Marketplace', categoryId: category.id,
      activeIngredient: 'Bahan aktif uji', baseUnit: 'tablet',
    }).returning({ id: medicines.id });
    medicineId = medicine.id;
    await db.insert(medicineUomConversions).values([
      { medicineId, unitName: 'tablet', multiplierToBase: 1, sellingPriceRegular: 1, sellingPricePartner: 1 },
      { medicineId, unitName: 'Kotak', multiplierToBase: 100, sellingPriceRegular: 100, sellingPricePartner: 100 },
    ]);
    [ownerToken, pharmacistToken, expiredPharmacistToken, cashierToken] = await Promise.all([
      login('owner@raddina.id', 'RaddinaOwner123!'), login('apt.rina@raddina.id', 'RaddinaApt123!'),
      login('apt.expired@raddina.id', 'RaddinaExp123!'), login('kasir.budi@raddina.id', 'RaddinaKasir123!'),
    ]);
  });

  afterAll(async () => {
    if (app) await app.close();
    await closeDatabasePool();
  });

  async function login(email: string, password: string): Promise<string> {
    const result = await request(app.getHttpServer()).post(API_ROUTES.AUTH.LOGIN).send({ email, password }).expect(200);
    return result.body.accessToken as string;
  }

  async function publishOffer(supplierId: string, offer: OfferInput, targetMedicineId = medicineId): Promise<string> {
    const csv = [MARKETPLACE_CSV_HEADERS.join(','), [offer.supplierSku, 'Obat uji SP marketplace', 'kotak', 100,
      offer.pricePerPack, 1, offer.availablePacks, offer.observedAt, VALID_UNTIL, 2].join(',')].join('\n');
    const uploaded = await request(app.getHttpServer()).post(API_ROUTES.MARKETPLACE.OFFER_IMPORTS)
      .set('Authorization', `Bearer ${ownerToken}`).field('supplierId', supplierId)
      .attach('file', Buffer.from(csv), { filename: `${offer.supplierSku}-${offer.pricePerPack}.csv`, contentType: 'text/csv' })
      .expect(201);
    const preview = await request(app.getHttpServer()).get(API_ROUTES.MARKETPLACE.OFFER_IMPORT_PREVIEW(uploaded.body.id))
      .set('Authorization', `Bearer ${ownerToken}`).expect(200);
    const row = preview.body.rows[0] as { id: string; mappingRevision: number | null };
    await request(app.getHttpServer()).put(API_ROUTES.MARKETPLACE.OFFER_IMPORT_ROW_MAPPING(uploaded.body.id, row.id))
      .set('Authorization', `Bearer ${ownerToken}`).send({ medicineId: targetMedicineId, catalogUnitName: offer.catalogUnitName ?? 'Kotak', expectedBaseUnit: 'tablet',
        expectedMultiplierToBase: 100, expectedMappingRevision: row.mappingRevision }).expect(200);
    const publicationReview = await request(app.getHttpServer())
      .get(API_ROUTES.MARKETPLACE.OFFER_IMPORT_PUBLICATION_REVIEW(uploaded.body.id))
      .set('Authorization', `Bearer ${ownerToken}`).expect(200);
    const body: PublishMarketplaceOfferImportRequestDto = {
      reviewToken: publicationReview.body.reviewToken, publishRowIds: [row.id], excludeRowIds: [],
    };
    await request(app.getHttpServer()).post(API_ROUTES.MARKETPLACE.PUBLISH_OFFER_IMPORT(uploaded.body.id))
      .set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', `publish-${offer.supplierSku}-${offer.pricePerPack}`)
      .send(body).expect(201);
    const offers = await request(app.getHttpServer()).get(`${API_ROUTES.MARKETPLACE.OFFERS}?medicineId=${targetMedicineId}`)
      .set('Authorization', `Bearer ${pharmacistToken}`).expect(200);
    const match = (offers.body.offers as Array<{ supplierId: string; offerVersionId: string; pricePerPack: number }>)
      .find((item) => item.supplierId === supplierId && item.pricePerPack === offer.pricePerPack);
    if (!match) throw new Error(`Published offer ${offer.supplierSku} did not appear in marketplace results.`);
    return match.offerVersionId;
  }

  async function createReview(selections: MarketplacePurchaseReviewRequestDto['selections'], requestedBaseQty = 10_000) {
    const body: MarketplacePurchaseReviewRequestDto = {
      origin: 'DEFEKTA', requirements: [{ medicineId, requestedBaseQty }], selections,
    };
    const result = await request(app.getHttpServer()).post(API_ROUTES.MARKETPLACE.REVIEW_PURCHASE_REQUEST)
      .set('Authorization', `Bearer ${pharmacistToken}`).send(body).expect(200);
    return result.body as { reviewToken: string; subtotal: number; drafts: Array<{ supplierId: string; subtotal: number }> };
  }

  async function sideEffectCounts() {
    const [[orders], [batches], [cards]] = await Promise.all([
      db.select({ total: count() }).from(purchaseOrders), db.select({ total: count() }).from(medicineBatches),
      db.select({ total: count() }).from(stockCards),
    ]);
    return [orders.total, batches.total, cards.total];
  }

  it('reviews 60/40, issues two SPs, and replays without duplicate mail or inventory changes', async () => {
    const offerA = await publishOffer(supplierAId, {
      supplierSku: 'MVP-PO-A', pricePerPack: 20_000, availablePacks: 60, observedAt: OBSERVED_AT,
    });
    const offerB = await publishOffer(supplierBId, {
      supplierSku: 'MVP-PO-B', pricePerPack: 21_000, availablePacks: 40, observedAt: OBSERVED_AT,
    });
    const review = await createReview([
      { offerVersionId: offerA, quantityPacks: 60 }, { offerVersionId: offerB, quantityPacks: 40 },
    ]);
    expect(review.subtotal).toBe(2_040_000);
    expect(review.drafts.map((draft) => draft.subtotal).sort((a, b) => a - b)).toEqual([840_000, 1_200_000]);
    const before = await sideEffectCounts();
    const first = await request(app.getHttpServer()).post(API_ROUTES.MARKETPLACE.ISSUE_PURCHASE_REQUEST)
      .set('Authorization', `Bearer ${pharmacistToken}`).set('Idempotency-Key', 'marketplace-issue-60-40')
      .send({ reviewToken: review.reviewToken }).expect(201);
    expect(first.body.state).toBe('ALL_ISSUED');
    expect(first.body.requirements[0]).toMatchObject({ requestedBaseQty: 10_000, orderedBaseQty: 10_000,
      notOrderedBaseQty: 0, receivedBaseQty: 0, awaitingReceiptBaseQty: 10_000 });
    expect(first.body.groups.map((group: { issueStatus: string; emailStatus: string; subtotal: number }) => ({
      issueStatus: group.issueStatus, emailStatus: group.emailStatus, subtotal: group.subtotal,
    })).sort((a: { subtotal: number }, b: { subtotal: number }) => a.subtotal - b.subtotal)).toEqual([
      { issueStatus: 'ISSUED', emailStatus: 'SENT', subtotal: 840_000 },
      { issueStatus: 'ISSUED', emailStatus: 'SENT', subtotal: 1_200_000 },
    ]);
    expect(mailMock.sendPurchaseOrderEmail).toHaveBeenCalledTimes(2);
    const after = await sideEffectCounts();
    expect(after[0] - before[0]).toBe(2);
    expect(after.slice(1)).toEqual(before.slice(1));
    const orderItems = await db.select().from(purchaseOrderItems);
    expect(orderItems).toHaveLength(2);
    expect(orderItems.map((item) => [item.quantityPacks, item.unitsPerPack, item.pricePerPack])
      .sort((a, b) => Number(a[0]) - Number(b[0]))).toEqual([[40, 100, 21_000], [60, 100, 20_000]]);

    await db.update(marketplacePurchaseIssueAttempts).set({
      state: 'IN_PROGRESS', leaseExpiresAt: new Date(Date.now() - 1_000), completedAt: null,
    }).where(eq(marketplacePurchaseIssueAttempts.idempotencyKey, 'marketplace-issue-60-40'));
    await db.update(marketplacePurchaseIssueAttempts).set({
      state: 'IN_PROGRESS', leaseExpiresAt: new Date(Date.now() - 1_000), completedAt: null,
    }).where(eq(marketplacePurchaseIssueAttempts.idempotencyKey, 'marketplace-issue-60-40'));
    const replay = await request(app.getHttpServer()).post(API_ROUTES.MARKETPLACE.ISSUE_PURCHASE_REQUEST)
      .set('Authorization', `Bearer ${pharmacistToken}`).set('Idempotency-Key', 'marketplace-issue-60-40')
      .send({ reviewToken: review.reviewToken }).expect(200);
    expect(replay.body.requestId).toBe(first.body.requestId);
    expect(replay.body.groups.map((group: { purchaseOrderId: string }) => group.purchaseOrderId))
      .toEqual(first.body.groups.map((group: { purchaseOrderId: string }) => group.purchaseOrderId));
    expect(mailMock.sendPurchaseOrderEmail).toHaveBeenCalledTimes(2);
    await request(app.getHttpServer()).get(API_ROUTES.MARKETPLACE.PURCHASE_REQUEST_DETAIL(first.body.requestId))
      .set('Authorization', `Bearer ${pharmacistToken}`).expect(200);
  });

  it('reviews two medicines and groups their lines into one SP per PBF', async () => {
    const [category] = await db.select({ id: categories.id }).from(categories).limit(1);
    const [secondMedicine] = await db.insert(medicines).values({
      sku: 'MVP-MARKETPLACE-MULTI', name: 'Obat Uji Multi Barang', categoryId: category.id,
      activeIngredient: 'Bahan aktif uji', baseUnit: 'tablet',
    }).returning({ id: medicines.id });
    await db.insert(medicineUomConversions).values([
      { medicineId: secondMedicine.id, unitName: 'tablet', multiplierToBase: 1, sellingPriceRegular: 1, sellingPricePartner: 1 },
      { medicineId: secondMedicine.id, unitName: 'Kotak', multiplierToBase: 100, sellingPriceRegular: 100, sellingPricePartner: 100 },
    ]);
    const offerA1 = await publishOffer(supplierAId, {
      supplierSku: 'MVP-MULTI-A1', pricePerPack: 20_000, availablePacks: 60, observedAt: OBSERVED_AT,
    });
    const offerB1 = await publishOffer(supplierBId, {
      supplierSku: 'MVP-MULTI-B1', pricePerPack: 21_000, availablePacks: 40, observedAt: OBSERVED_AT,
    });
    const offerA2 = await publishOffer(supplierAId, {
      supplierSku: 'MVP-MULTI-A2', pricePerPack: 25_000, availablePacks: 30, observedAt: OBSERVED_AT,
    }, secondMedicine.id);
    const review = await request(app.getHttpServer())
      .post(API_ROUTES.MARKETPLACE.REVIEW_PURCHASE_REQUEST)
      .set('Authorization', `Bearer ${pharmacistToken}`)
      .send({
        origin: 'MARKETPLACE',
        requirements: [
          { medicineId, requestedBaseQty: 200 },
          { medicineId: secondMedicine.id, requestedBaseQty: 100 },
        ],
        selections: [
          { offerVersionId: offerA1, quantityPacks: 1 },
          { offerVersionId: offerB1, quantityPacks: 1 },
          { offerVersionId: offerA2, quantityPacks: 1 },
        ],
      }).expect(200);
    expect(review.body.subtotal).toBe(66_000);
    expect(review.body.drafts).toHaveLength(2);
    expect(review.body.drafts.find((group: { supplierId: string }) => group.supplierId === supplierAId).items).toHaveLength(2);

    const issued = await request(app.getHttpServer())
      .post(API_ROUTES.MARKETPLACE.ISSUE_PURCHASE_REQUEST)
      .set('Authorization', `Bearer ${pharmacistToken}`)
      .set('Idempotency-Key', 'marketplace-multi-medicine-issue')
      .send({ reviewToken: review.body.reviewToken }).expect(201);
    expect(issued.body.requirements).toHaveLength(2);
    expect(issued.body.groups).toHaveLength(2);
    expect(issued.body.groups.find((group: { supplierId: string }) => group.supplierId === supplierAId).items).toHaveLength(2);
    expect(issued.body.groups.find((group: { supplierId: string }) => group.supplierId === supplierBId).items).toHaveLength(1);
    expect(mailMock.sendPurchaseOrderEmail).toHaveBeenCalledTimes(2);
  });

  it('receives 45 then 15 packs from SP A, keeps SP B waiting, and replays without duplicate stock', async () => {
    const offerA = await publishOffer(supplierAId, {
      supplierSku: 'MVP-RECEIPT-A', pricePerPack: 20_000, availablePacks: 60, observedAt: OBSERVED_AT,
    });
    const offerB = await publishOffer(supplierBId, {
      supplierSku: 'MVP-RECEIPT-B', pricePerPack: 21_000, availablePacks: 40, observedAt: OBSERVED_AT,
    });
    const review = await createReview([
      { offerVersionId: offerA, quantityPacks: 60 }, { offerVersionId: offerB, quantityPacks: 40 },
    ]);
    const issued = await request(app.getHttpServer()).post(API_ROUTES.MARKETPLACE.ISSUE_PURCHASE_REQUEST)
      .set('Authorization', `Bearer ${pharmacistToken}`).set('Idempotency-Key', 'marketplace-receipt-issue-60-40')
      .send({ reviewToken: review.reviewToken }).expect(201);
    const groupA = issued.body.groups.find((group: { supplierId: string }) => group.supplierId === supplierAId);
    const groupB = issued.body.groups.find((group: { supplierId: string }) => group.supplierId === supplierBId);
    const contextAResponse = await request(app.getHttpServer())
      .get(API_ROUTES.PROCUREMENT.PURCHASE_ORDER_RECEIPT_CONTEXT(groupA.purchaseOrderId))
      .set('Authorization', `Bearer ${pharmacistToken}`).expect(200);
    const contextBResponse = await request(app.getHttpServer())
      .get(API_ROUTES.PROCUREMENT.PURCHASE_ORDER_RECEIPT_CONTEXT(groupB.purchaseOrderId))
      .set('Authorization', `Bearer ${pharmacistToken}`).expect(200);
    const orderItemA = contextAResponse.body.items[0] as { purchaseOrderItemId: string };
    expect(contextAResponse.body).toMatchObject({ receiptStatus: 'NOT_RECEIVED' });
    expect(contextAResponse.body.items[0]).toMatchObject({ orderedQtyInUom: 60, receivedQtyInUom: 0, remainingQtyInUom: 60 });
    expect(contextBResponse.body.items[0]).toMatchObject({ orderedQtyInUom: 40, receivedQtyInUom: 0, remainingQtyInUom: 40 });
    await request(app.getHttpServer())
      .get(API_ROUTES.PROCUREMENT.PURCHASE_ORDER_RECEIPT_CONTEXT(groupA.purchaseOrderId))
      .set('Authorization', `Bearer ${cashierToken}`).expect(403);

    const invoiceDate = new Date().toISOString().slice(0, 10);
    const dueDate = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    const firstPayload = {
      invoiceNumber: 'MVP-RECEIPT-45', invoiceDate, dueDate,
      items: [
        { purchaseOrderItemId: orderItemA.purchaseOrderItemId, batchNumber: 'MVP-RECEIPT-A-20',
          expiryDate: '2030-12-31', qtyInUom: 20, purchasePricePerUom: 20_000 },
        { purchaseOrderItemId: orderItemA.purchaseOrderItemId, batchNumber: 'MVP-RECEIPT-A-25',
          expiryDate: '2030-12-31', qtyInUom: 25, purchasePricePerUom: 20_000 },
      ],
    };
    const blankPrice = await request(app.getHttpServer())
      .post(API_ROUTES.PROCUREMENT.PURCHASE_ORDER_RECEIPTS(groupA.purchaseOrderId))
      .set('Authorization', `Bearer ${pharmacistToken}`).set('Idempotency-Key', 'marketplace-receipt-empty-price')
      .send({ ...firstPayload, invoiceNumber: 'MVP-RECEIPT-EMPTY-PRICE',
        items: [{ ...firstPayload.items[0], purchasePricePerUom: '' }] }).expect(400);
    expect(blankPrice.body.errorCode).toBe('BAD_REQUEST');
    expect(await db.select().from(pbfInvoices).where(eq(pbfInvoices.invoiceNumber, 'MVP-RECEIPT-EMPTY-PRICE'))).toHaveLength(0);
    for (const [index, invalidPrice] of [false, true, null].entries()) {
      const invoiceNumber = `MVP-RECEIPT-INVALID-PRICE-${index}`;
      const invalidResponse = await request(app.getHttpServer())
        .post(API_ROUTES.PROCUREMENT.PURCHASE_ORDER_RECEIPTS(groupA.purchaseOrderId))
        .set('Authorization', `Bearer ${pharmacistToken}`)
        .set('Idempotency-Key', `marketplace-receipt-invalid-price-${index}`)
        .send({ ...firstPayload, invoiceNumber,
          items: [{ ...firstPayload.items[0], purchasePricePerUom: invalidPrice }] }).expect(400);
      expect(invalidResponse.body.errorCode).toBe('BAD_REQUEST');
      expect(await db.select().from(pbfInvoices).where(eq(pbfInvoices.invoiceNumber, invoiceNumber))).toHaveLength(0);
    }
    const uppercasePurchaseOrderId = (groupA.purchaseOrderId as string).toUpperCase();
    const postFirst = () => request(app.getHttpServer())
      .post(API_ROUTES.PROCUREMENT.PURCHASE_ORDER_RECEIPTS(uppercasePurchaseOrderId))
      .set('Authorization', `Bearer ${pharmacistToken}`).set('Idempotency-Key', 'marketplace-receipt-a-45')
      .send(firstPayload);
    const first = await postFirst().expect(201);
    expect(first.body.invoice).toMatchObject({ invoiceNumber: 'MVP-RECEIPT-45', purchaseOrderId: groupA.purchaseOrderId });
    expect(first.body.progressAtPosting.purchaseOrder.items[0]).toMatchObject({
      purchaseOrderItemId: orderItemA.purchaseOrderItemId, orderedBaseQty: 6_000, receivedBaseQty: 4_500, remainingBaseQty: 1_500,
    });
    expect(first.body.progressAtPosting.request.requirements[0]).toMatchObject({
      requestedBaseQty: 10_000, orderedBaseQty: 10_000, notOrderedBaseQty: 0,
      receivedBaseQty: 4_500, awaitingReceiptBaseQty: 5_500,
    });
    const requestAfterFirstReceipt = await request(app.getHttpServer())
      .get(API_ROUTES.MARKETPLACE.PURCHASE_REQUEST_DETAIL(issued.body.requestId))
      .set('Authorization', `Bearer ${pharmacistToken}`).expect(200);
    expect(requestAfterFirstReceipt.body.requirements[0]).toMatchObject({
      receivedBaseQty: 4_500, awaitingReceiptBaseQty: 5_500,
    });
    expect(requestAfterFirstReceipt.body.groups.find((group: { supplierId: string }) => group.supplierId === supplierAId))
      .toMatchObject({ receiptStatus: 'PARTIALLY_RECEIVED', items: [{ receivedPacks: 45, remainingPacks: 15 }] });
    expect(requestAfterFirstReceipt.body.groups.find((group: { supplierId: string }) => group.supplierId === supplierBId))
      .toMatchObject({ receiptStatus: 'NOT_RECEIVED', items: [{ receivedPacks: 0, remainingPacks: 40 }] });
    const firstBatches = await db.select().from(medicineBatches).where(and(
      eq(medicineBatches.medicineId, medicineId), eq(medicineBatches.supplierId, supplierAId),
    ));
    expect(firstBatches.reduce((total, batch) => total + batch.currentStock, 0)).toBe(4_500);
    expect(firstBatches).toHaveLength(2);

    const batchConflict = await request(app.getHttpServer())
      .post(API_ROUTES.PROCUREMENT.PURCHASE_ORDER_RECEIPTS(groupA.purchaseOrderId))
      .set('Authorization', `Bearer ${pharmacistToken}`).set('Idempotency-Key', 'marketplace-receipt-batch-ed-conflict')
      .send({ ...firstPayload, invoiceNumber: 'MVP-RECEIPT-BATCH-CONFLICT',
        items: [{ ...firstPayload.items[0], expiryDate: '2031-12-31', qtyInUom: 1 }] }).expect(409);
    expect(batchConflict.body.errorCode).toBe('RECEIPT_BATCH_CONFLICT');
    expect(await db.select().from(pbfInvoices).where(eq(pbfInvoices.invoiceNumber, 'MVP-RECEIPT-BATCH-CONFLICT'))).toHaveLength(0);

    const replay = await postFirst().expect(200);
    expect(replay.body).toMatchObject({ replayed: true, invoice: { id: first.body.invoice.id },
      progressAtPosting: first.body.progressAtPosting });
    const changedPayload = await request(app.getHttpServer()).post(API_ROUTES.PROCUREMENT.PURCHASE_ORDER_RECEIPTS(groupA.purchaseOrderId))
      .set('Authorization', `Bearer ${pharmacistToken}`).set('Idempotency-Key', 'marketplace-receipt-a-45')
      .send({ ...firstPayload, items: [{ ...firstPayload.items[0], qtyInUom: 21 }, firstPayload.items[1]] }).expect(409);
    expect(changedPayload.body.errorCode).toBe('IDEMPOTENCY_KEY_CONFLICT');
    await request(app.getHttpServer()).post(API_ROUTES.PROCUREMENT.PURCHASE_ORDER_RECEIPTS(groupA.purchaseOrderId))
      .set('Authorization', `Bearer ${pharmacistToken}`).set('Idempotency-Key', 'marketplace-receipt-a-45-new-key')
      .send(firstPayload).expect(409);
    expect(await db.select().from(pbfInvoices).where(eq(pbfInvoices.purchaseOrderId, groupA.purchaseOrderId))).toHaveLength(1);
    expect(await db.select().from(invoiceReceiptAttempts).where(eq(invoiceReceiptAttempts.purchaseOrderId, groupA.purchaseOrderId))).toHaveLength(1);
    expect(await db.select().from(pbfInvoiceItems).where(eq(pbfInvoiceItems.invoiceId, first.body.invoice.id))).toHaveLength(2);
    expect(await db.select().from(stockCards).where(eq(stockCards.referenceId, 'MVP-RECEIPT-45'))).toHaveLength(2);

    const second = await request(app.getHttpServer())
      .post(API_ROUTES.PROCUREMENT.PURCHASE_ORDER_RECEIPTS(groupA.purchaseOrderId))
      .set('Authorization', `Bearer ${pharmacistToken}`).set('Idempotency-Key', 'marketplace-receipt-a-15')
      .send({ ...firstPayload, invoiceNumber: 'MVP-RECEIPT-15',
        items: [{ ...firstPayload.items[0], batchNumber: 'MVP-RECEIPT-A-15', qtyInUom: 15 }] }).expect(201);
    expect(second.body.progressAtPosting.purchaseOrder.items[0]).toMatchObject({
      orderedBaseQty: 6_000, receivedBaseQty: 6_000, remainingBaseQty: 0,
    });
    expect(second.body.progressAtPosting.request.requirements[0]).toMatchObject({
      receivedBaseQty: 6_000, awaitingReceiptBaseQty: 4_000,
    });
    const contextAAfter = await request(app.getHttpServer())
      .get(API_ROUTES.PROCUREMENT.PURCHASE_ORDER_RECEIPT_CONTEXT(groupA.purchaseOrderId))
      .set('Authorization', `Bearer ${pharmacistToken}`).expect(200);
    const contextBAfter = await request(app.getHttpServer())
      .get(API_ROUTES.PROCUREMENT.PURCHASE_ORDER_RECEIPT_CONTEXT(groupB.purchaseOrderId))
      .set('Authorization', `Bearer ${pharmacistToken}`).expect(200);
    expect(contextAAfter.body).toMatchObject({ receiptStatus: 'COMPLETE' });
    expect(contextAAfter.body.items[0]).toMatchObject({ receivedQtyInUom: 60, remainingQtyInUom: 0 });
    expect(contextBAfter.body).toMatchObject({ receiptStatus: 'NOT_RECEIVED' });
    expect(contextBAfter.body.items[0]).toMatchObject({ receivedQtyInUom: 0, remainingQtyInUom: 40 });
    const requestAfterSecondReceipt = await request(app.getHttpServer())
      .get(API_ROUTES.MARKETPLACE.PURCHASE_REQUEST_DETAIL(issued.body.requestId))
      .set('Authorization', `Bearer ${pharmacistToken}`).expect(200);
    expect(requestAfterSecondReceipt.body.requirements[0]).toMatchObject({
      receivedBaseQty: 6_000, awaitingReceiptBaseQty: 4_000,
    });
    expect(requestAfterSecondReceipt.body.groups.find((group: { supplierId: string }) => group.supplierId === supplierAId))
      .toMatchObject({ receiptStatus: 'COMPLETE', items: [{ receivedPacks: 60, remainingPacks: 0 }] });
    expect(requestAfterSecondReceipt.body.groups.find((group: { supplierId: string }) => group.supplierId === supplierBId))
      .toMatchObject({ receiptStatus: 'NOT_RECEIVED', items: [{ receivedPacks: 0, remainingPacks: 40 }] });
    const batchesA = await db.select().from(medicineBatches).where(and(
      eq(medicineBatches.medicineId, medicineId), eq(medicineBatches.supplierId, supplierAId),
    ));
    expect(batchesA.reduce((total, batch) => total + batch.currentStock, 0)).toBe(6_000);
    expect(await db.select().from(pbfInvoices).where(eq(pbfInvoices.purchaseOrderId, groupA.purchaseOrderId))).toHaveLength(2);

    const previewRequest: PreviewFefoRequestDto = {
      pricingTier: 'REGULAR', items: [{ medicineId, uomUnitName: 'Kotak', qtyInUom: 1 }],
    };
    const previewResponse = await request(app.getHttpServer()).post(API_ROUTES.SALES.PREVIEW_FEFO)
      .set('Authorization', `Bearer ${cashierToken}`).send(previewRequest).expect(200);
    const [preview] = previewResponse.body as FefoItemPreviewDto[];
    expect(preview).toMatchObject({ medicineId, uomUnitName: 'Kotak', qtyInUom: 1,
      multiplierToBase: 100, requiredBaseQty: 100, totalAvailableActiveStock: 6_000,
      isSufficient: true, shortageBaseQty: 0 });
    expect(preview.allocations.reduce((total, allocation) => total + allocation.allocatedBaseQty, 0)).toBe(100);

    const checkoutRequest: CheckoutSaleRequestDto = {
      idempotencyKey: 'marketplace-pos-after-receipt', expectedTotal: preview.subtotal,
      pricingTier: 'REGULAR', paymentMethod: 'CASH', amountPaid: preview.subtotal,
      items: [{ medicineId, uomUnitName: 'Kotak', qtyInUom: 1,
        expectedMultiplierToBase: preview.multiplierToBase,
        expectedUnitSellingPrice: preview.unitSellingPrice }],
    };
    const checkout = await request(app.getHttpServer()).post(API_ROUTES.SALES.CHECKOUT)
      .set('Authorization', `Bearer ${cashierToken}`)
      .set('Idempotency-Key', checkoutRequest.idempotencyKey!)
      .send(checkoutRequest).expect(201);
    expect(checkout.body.items).toHaveLength(1);
    expect(checkout.body.items[0]).toMatchObject({ medicineId, uomUnitName: 'Kotak',
      qtyInUom: 1, multiplierToBase: 100, totalBaseQty: 100, subtotal: preview.subtotal });
    const previewAllocations = preview.allocations
      .map(({ batchId, allocatedBaseQty }) => [batchId, allocatedBaseQty])
      .sort((left, right) => String(left[0]).localeCompare(String(right[0])));
    const saleAllocations = (checkout.body.items[0].batchAllocations as Array<{
      batchId: string; allocatedBaseQty: number;
    }>).map(({ batchId, allocatedBaseQty }) => [batchId, allocatedBaseQty])
      .sort((left, right) => String(left[0]).localeCompare(String(right[0])));
    expect(saleAllocations).toEqual(previewAllocations);

    const checkoutReplay = await request(app.getHttpServer()).post(API_ROUTES.SALES.CHECKOUT)
      .set('Authorization', `Bearer ${cashierToken}`)
      .set('Idempotency-Key', checkoutRequest.idempotencyKey!)
      .send(checkoutRequest).expect(201);
    expect(checkoutReplay.body).toMatchObject({ id: checkout.body.id, receiptNumber: checkout.body.receiptNumber });
    const saleRows = await db.select().from(salesTransactions)
      .where(eq(salesTransactions.receiptNumber, checkout.body.receiptNumber));
    expect(saleRows).toHaveLength(1);
    const saleLines = await db.select().from(saleItems).where(eq(saleItems.saleId, checkout.body.id));
    expect(saleLines).toHaveLength(1);
    const saleCards = await db.select().from(stockCards).where(eq(stockCards.referenceId, checkout.body.receiptNumber));
    expect(saleCards).toHaveLength(1);
    expect(saleCards[0]).toMatchObject({ movementType: 'OUT_SALE', medicineId, qtyChange: -100 });

    const batchesAfterSale = await db.select().from(medicineBatches).where(and(
      eq(medicineBatches.medicineId, medicineId), eq(medicineBatches.supplierId, supplierAId),
    ));
    expect(batchesAfterSale.reduce((total, batch) => total + batch.currentStock, 0)).toBe(5_900);
    const requestAfterSale = await request(app.getHttpServer())
      .get(API_ROUTES.MARKETPLACE.PURCHASE_REQUEST_DETAIL(issued.body.requestId))
      .set('Authorization', `Bearer ${pharmacistToken}`).expect(200);
    expect(requestAfterSale.body.groups.find((group: { supplierId: string }) => group.supplierId === supplierBId))
      .toMatchObject({ receiptStatus: 'NOT_RECEIVED', items: [{ receivedPacks: 0, remainingPacks: 40 }] });
  });

  it('serializes competing receipts so only one can consume the final 60 packs', async () => {
    const offer = await publishOffer(supplierAId, {
      supplierSku: 'MVP-RECEIPT-RACE', pricePerPack: 20_000, availablePacks: 60, observedAt: OBSERVED_AT,
    });
    const review = await createReview([{ offerVersionId: offer, quantityPacks: 60 }], 6_000);
    const issued = await request(app.getHttpServer()).post(API_ROUTES.MARKETPLACE.ISSUE_PURCHASE_REQUEST)
      .set('Authorization', `Bearer ${pharmacistToken}`).set('Idempotency-Key', 'marketplace-receipt-race-issue')
      .send({ reviewToken: review.reviewToken }).expect(201);
    const purchaseOrderId = issued.body.groups[0].purchaseOrderId as string;
    const context = await request(app.getHttpServer())
      .get(API_ROUTES.PROCUREMENT.PURCHASE_ORDER_RECEIPT_CONTEXT(purchaseOrderId))
      .set('Authorization', `Bearer ${pharmacistToken}`).expect(200);
    const purchaseOrderItemId = context.body.items[0].purchaseOrderItemId as string;
    const body = (invoiceNumber: string) => ({
      invoiceNumber, invoiceDate: new Date().toISOString().slice(0, 10),
      dueDate: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
      items: [{ purchaseOrderItemId, batchNumber: `MVP-RACE-${invoiceNumber}`, expiryDate: '2030-12-31',
        qtyInUom: 40, purchasePricePerUom: 20_000 }],
    });
    const race = await Promise.all([
      request(app.getHttpServer()).post(API_ROUTES.PROCUREMENT.PURCHASE_ORDER_RECEIPTS(purchaseOrderId))
        .set('Authorization', `Bearer ${pharmacistToken}`).set('Idempotency-Key', 'marketplace-receipt-race-1')
        .send(body('MVP-RACE-1')),
      request(app.getHttpServer()).post(API_ROUTES.PROCUREMENT.PURCHASE_ORDER_RECEIPTS(purchaseOrderId))
        .set('Authorization', `Bearer ${pharmacistToken}`).set('Idempotency-Key', 'marketplace-receipt-race-2')
        .send(body('MVP-RACE-2')),
    ]);
    expect(race.map((result) => result.status).sort()).toEqual([201, 409]);
    expect(race.find((result) => result.status === 409)?.body.errorCode).toBe('RECEIPT_EXCEEDS_REMAINING');
    const batches = await db.select().from(medicineBatches).where(eq(medicineBatches.medicineId, medicineId));
    expect(batches.reduce((total, batch) => total + batch.currentStock, 0)).toBe(4_000);
    expect(await db.select().from(pbfInvoices).where(eq(pbfInvoices.purchaseOrderId, purchaseOrderId))).toHaveLength(1);
    const successfulInvoiceNumber = race.find((result) => result.status === 201)?.body.invoice.invoiceNumber as string;
    expect(await db.select().from(stockCards).where(eq(stockCards.referenceId, successfulInvoiceNumber))).toHaveLength(1);
  });

  it('posts with the exact catalog unit when a unit name contains a SQL LIKE wildcard', async () => {
    await db.insert(medicineUomConversions).values([
      { medicineId, unitName: 'KotakX', multiplierToBase: 2, sellingPriceRegular: 2, sellingPricePartner: 2 },
      { medicineId, unitName: 'Kotak_', multiplierToBase: 100, sellingPriceRegular: 100, sellingPricePartner: 100 },
    ]);
    const offer = await publishOffer(supplierAId, {
      supplierSku: 'MVP-RECEIPT-WILDCARD', pricePerPack: 20_000, availablePacks: 10,
      observedAt: OBSERVED_AT, catalogUnitName: 'Kotak_',
    });
    const review = await createReview([{ offerVersionId: offer, quantityPacks: 10 }], 1_000);
    const issued = await request(app.getHttpServer()).post(API_ROUTES.MARKETPLACE.ISSUE_PURCHASE_REQUEST)
      .set('Authorization', `Bearer ${pharmacistToken}`).set('Idempotency-Key', 'marketplace-receipt-wildcard-issue')
      .send({ reviewToken: review.reviewToken }).expect(201);
    const purchaseOrderId = issued.body.groups[0].purchaseOrderId as string;
    const context = await request(app.getHttpServer())
      .get(API_ROUTES.PROCUREMENT.PURCHASE_ORDER_RECEIPT_CONTEXT(purchaseOrderId))
      .set('Authorization', `Bearer ${pharmacistToken}`).expect(200);
    const result = await request(app.getHttpServer())
      .post(API_ROUTES.PROCUREMENT.PURCHASE_ORDER_RECEIPTS(purchaseOrderId))
      .set('Authorization', `Bearer ${pharmacistToken}`).set('Idempotency-Key', 'marketplace-receipt-wildcard-1')
      .send({ invoiceNumber: 'MVP-RECEIPT-WILDCARD-1', invoiceDate: new Date().toISOString().slice(0, 10),
        dueDate: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
        items: [{ purchaseOrderItemId: context.body.items[0].purchaseOrderItemId, batchNumber: 'MVP-WILDCARD-LOT',
          expiryDate: '2030-12-31', qtyInUom: 3, purchasePricePerUom: 20_000 }] }).expect(201);
    expect(result.body.invoice.items[0]).toMatchObject({ qtyInUom: 3, multiplierToBase: 100, receivedBaseQty: 300 });
    const [batch] = await db.select().from(medicineBatches).where(eq(medicineBatches.batchNumber, 'MVP-WILDCARD-LOT'));
    expect(batch.currentStock).toBe(300);
  });

  it('issues the unchanged PBF and reviews the other PBF again when its price changes', async () => {
    const offerA = await publishOffer(supplierAId, {
      supplierSku: 'MVP-STALE-A', pricePerPack: 20_000, availablePacks: 60, observedAt: OBSERVED_AT,
    });
    const offerB = await publishOffer(supplierBId, {
      supplierSku: 'MVP-STALE-B', pricePerPack: 21_000, availablePacks: 40, observedAt: OBSERVED_AT,
    });
    const review = await createReview([
      { offerVersionId: offerA, quantityPacks: 60 }, { offerVersionId: offerB, quantityPacks: 40 },
    ]);
    await publishOffer(supplierBId, {
      supplierSku: 'MVP-STALE-B', pricePerPack: 22_000, availablePacks: 40, observedAt: UPDATED_OBSERVED_AT,
    });
    const partial = await request(app.getHttpServer()).post(API_ROUTES.MARKETPLACE.ISSUE_PURCHASE_REQUEST)
      .set('Authorization', `Bearer ${pharmacistToken}`).set('Idempotency-Key', 'marketplace-issue-stale-b')
      .send({ reviewToken: review.reviewToken }).expect(201);
    expect(partial.body.state).toBe('PARTIALLY_ISSUED');
    expect(partial.body.requirements[0]).toMatchObject({ orderedBaseQty: 6_000, notOrderedBaseQty: 4_000 });
    expect(partial.body.groups.find((group: { supplierId: string }) => group.supplierId === supplierAId))
      .toMatchObject({ issueStatus: 'ISSUED', subtotal: 1_200_000 });
    expect(partial.body.groups.find((group: { supplierId: string }) => group.supplierId === supplierBId))
      .toMatchObject({ issueStatus: 'REVIEW_REQUIRED', issue: { previousPricePerPack: 21_000, currentPricePerPack: 22_000 } });

    const offers = await request(app.getHttpServer()).get(`${API_ROUTES.MARKETPLACE.OFFERS}?medicineId=${medicineId}`)
      .set('Authorization', `Bearer ${pharmacistToken}`).expect(200);
    const currentB = offers.body.offers.find((item: { supplierId: string; pricePerPack: number }) =>
      item.supplierId === supplierBId && item.pricePerPack === 22_000);
    const continuation: MarketplacePurchaseReviewRequestDto = {
      requestId: partial.body.requestId, selections: [{ offerVersionId: currentB.offerVersionId, quantityPacks: 40 }],
    };
    const nextReview = await request(app.getHttpServer()).post(API_ROUTES.MARKETPLACE.REVIEW_PURCHASE_REQUEST)
      .set('Authorization', `Bearer ${pharmacistToken}`).send(continuation).expect(200);
    expect(nextReview.body.subtotal).toBe(880_000);
    const completed = await request(app.getHttpServer()).post(API_ROUTES.MARKETPLACE.ISSUE_PURCHASE_REQUEST)
      .set('Authorization', `Bearer ${pharmacistToken}`).set('Idempotency-Key', 'marketplace-issue-current-b')
      .send({ reviewToken: nextReview.body.reviewToken }).expect(200);
    expect(completed.body.state).toBe('ALL_ISSUED');
    expect(completed.body.requirements[0]).toMatchObject({ orderedBaseQty: 10_000, notOrderedBaseQty: 0 });
    expect(completed.body.groups.find((group: { supplierId: string }) => group.supplierId === supplierBId))
      .toMatchObject({ issueStatus: 'ISSUED', subtotal: 880_000 });
    expect(mailMock.sendPurchaseOrderEmail).toHaveBeenCalledTimes(2);
  });

  it('retries a definite SMTP rejection with a new key while keeping the original SP', async () => {
    const offer = await publishOffer(supplierAId, {
      supplierSku: 'MVP-EMAIL-RETRY', pricePerPack: 20_000, availablePacks: 100, observedAt: OBSERVED_AT,
    });
    const review = await createReview([{ offerVersionId: offer, quantityPacks: 100 }]);
    mailMock.sendPurchaseOrderEmail.mockRejectedValueOnce(Object.assign(new Error('SMTP rejected'), { responseCode: 550 }));
    const issued = await request(app.getHttpServer()).post(API_ROUTES.MARKETPLACE.ISSUE_PURCHASE_REQUEST)
      .set('Authorization', `Bearer ${pharmacistToken}`).set('Idempotency-Key', 'marketplace-email-failed')
      .send({ reviewToken: review.reviewToken }).expect(201);
    const group = issued.body.groups[0];
    expect(group).toMatchObject({ issueStatus: 'ISSUED', emailStatus: 'FAILED',
      emailIssue: { code: 'SMTP_REJECTED', retryable: true } });
    const orderId = group.purchaseOrderId as string;
    const retry = () => request(app.getHttpServer()).post(API_ROUTES.PROCUREMENT.RESEND_PURCHASE_ORDER(orderId))
      .set('Authorization', `Bearer ${pharmacistToken}`).set('Idempotency-Key', 'marketplace-email-retry-1');
    const sent = await retry().expect(200);
    expect(sent.body.id).toBe(orderId);
    expect(sent.body.emailDelivery).toMatchObject({ status: 'SENT' });
    await retry().expect(200);
    expect(mailMock.sendPurchaseOrderEmail).toHaveBeenCalledTimes(2);
    expect(await db.select().from(purchaseOrders).where(eq(purchaseOrders.id, orderId))).toHaveLength(1);
  });

  it('blocks uncertain email retries and enforces role and active SIPA at issuance', async () => {
    const offer = await publishOffer(supplierAId, {
      supplierSku: 'MVP-EMAIL-UNKNOWN', pricePerPack: 20_000, availablePacks: 100, observedAt: OBSERVED_AT,
    });
    const review = await createReview([{ offerVersionId: offer, quantityPacks: 100 }]);
    mailMock.sendPurchaseOrderEmail.mockRejectedValueOnce(new Error('Connection ended without SMTP response'));
    const issued = await request(app.getHttpServer()).post(API_ROUTES.MARKETPLACE.ISSUE_PURCHASE_REQUEST)
      .set('Authorization', `Bearer ${pharmacistToken}`).set('Idempotency-Key', 'marketplace-email-unknown')
      .send({ reviewToken: review.reviewToken }).expect(201);
    const orderId = issued.body.groups[0].purchaseOrderId as string;
    expect(issued.body.groups[0].emailStatus).toBe('DELIVERY_UNKNOWN');
    await request(app.getHttpServer()).post(API_ROUTES.PROCUREMENT.RESEND_PURCHASE_ORDER(orderId))
      .set('Authorization', `Bearer ${pharmacistToken}`).set('Idempotency-Key', 'marketplace-email-unknown-retry')
      .expect(409);
    await request(app.getHttpServer()).post(API_ROUTES.MARKETPLACE.ISSUE_PURCHASE_REQUEST)
      .set('Authorization', `Bearer ${expiredPharmacistToken}`).set('Idempotency-Key', 'marketplace-expired-sipa')
      .send({ reviewToken: review.reviewToken }).expect(403);
    await request(app.getHttpServer()).post(API_ROUTES.MARKETPLACE.ISSUE_PURCHASE_REQUEST)
      .set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', 'marketplace-owner')
      .send({ reviewToken: review.reviewToken }).expect(403);
    await request(app.getHttpServer()).post(API_ROUTES.MARKETPLACE.ISSUE_PURCHASE_REQUEST)
      .set('Authorization', `Bearer ${cashierToken}`).set('Idempotency-Key', 'marketplace-cashier')
      .send({ reviewToken: review.reviewToken }).expect(403);
    expect(mailMock.sendPurchaseOrderEmail).toHaveBeenCalledTimes(1);
  });

  it('turns an expired in-progress email lease into an uncertain result before any retry', async () => {
    const offer = await publishOffer(supplierAId, {
      supplierSku: 'MVP-EMAIL-LEASE', pricePerPack: 20_000, availablePacks: 100, observedAt: OBSERVED_AT,
    });
    const review = await createReview([{ offerVersionId: offer, quantityPacks: 100 }]);
    const issued = await request(app.getHttpServer()).post(API_ROUTES.MARKETPLACE.ISSUE_PURCHASE_REQUEST)
      .set('Authorization', `Bearer ${pharmacistToken}`).set('Idempotency-Key', 'marketplace-email-lease')
      .send({ reviewToken: review.reviewToken }).expect(201);
    const orderId = issued.body.groups[0].purchaseOrderId as string;
    await db.update(marketplacePurchaseEmailAttempts).set({
      status: 'IN_PROGRESS', issueCode: null, leaseExpiresAt: new Date(Date.now() - 1_000), completedAt: null,
    }).where(eq(marketplacePurchaseEmailAttempts.purchaseOrderId, orderId));
    const detail = await request(app.getHttpServer()).get(API_ROUTES.PROCUREMENT.PURCHASE_ORDER_DETAIL(orderId))
      .set('Authorization', `Bearer ${pharmacistToken}`).expect(200);
    expect(detail.body.emailDelivery).toMatchObject({
      status: 'DELIVERY_UNKNOWN', issue: { code: 'SMTP_RESULT_UNKNOWN', retryable: false },
    });
    await request(app.getHttpServer()).post(API_ROUTES.PROCUREMENT.RESEND_PURCHASE_ORDER(orderId))
      .set('Authorization', `Bearer ${pharmacistToken}`).set('Idempotency-Key', 'marketplace-email-lease-retry')
      .expect(409);
    expect(mailMock.sendPurchaseOrderEmail).toHaveBeenCalledTimes(1);
  });
});
