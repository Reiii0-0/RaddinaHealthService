import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { asc, count, eq } from 'drizzle-orm';
import { API_ROUTES, MARKETPLACE_CSV_HEADERS, type MarketplacePurchaseReviewRequestDto, type PublishMarketplaceOfferImportRequestDto } from '@shared/api-contracts';
import { AppModule } from '../src/app.module';
import { db } from '../src/db';
import { categories, marketplacePurchaseEmailAttempts, marketplacePurchaseIssueAttempts, medicineBatches, medicineUomConversions, medicines, purchaseOrderItems, purchaseOrders, stockCards, suppliers } from '../src/db/schema';
import { configureApp } from '../src/main';
import { MailService } from '../src/modules/mail/mail.service';
import { assertTestDatabase, closeDatabasePool, resetAndSeedDatabase } from './helpers/test-db.helper';

const FIXTURE_NOW = Date.now();
const VALID_UNTIL = new Date(FIXTURE_NOW + 90 * 24 * 60 * 60 * 1_000).toISOString();
const OBSERVED_AT = new Date(FIXTURE_NOW - 5 * 60 * 1_000).toISOString();
const UPDATED_OBSERVED_AT = new Date(FIXTURE_NOW - 60 * 1_000).toISOString();
interface OfferInput { supplierSku: string; pricePerPack: number; availablePacks: number; observedAt: string }

describe('PR-04 Marketplace purchase review and purchase orders', () => {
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

  async function publishOffer(supplierId: string, offer: OfferInput): Promise<string> {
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
      .set('Authorization', `Bearer ${ownerToken}`).send({ medicineId, catalogUnitName: 'Kotak', expectedBaseUnit: 'tablet',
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
    const offers = await request(app.getHttpServer()).get(`${API_ROUTES.MARKETPLACE.OFFERS}?medicineId=${medicineId}`)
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
