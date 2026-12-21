const assert = require('node:assert/strict');
const { chromium } = require('playwright');

const baseUrl = process.env.ORDER_UI_BASE_URL || 'http://127.0.0.1:5173';
const medicineId = '11111111-1111-4111-8111-111111111111';
const supplierAId = '22222222-2222-4222-8222-222222222222';
const supplierBId = '33333333-3333-4333-8333-333333333333';
const user = {
  id: '44444444-4444-4444-8444-444444444444',
  email: 'apoteker.uji@example.invalid',
  fullName: 'Apoteker Uji Lokal',
  bio: null,
  role: 'PHARMACIST',
  noSipa: 'SIPA-LOKAL-001',
  sipaExpiryDate: '2099-12-31',
  isSipaActive: true,
  isActive: true,
  createdAt: '2026-01-01T00:00:00.000Z',
};

const suppliers = [
  { supplierId: supplierAId, supplierName: 'PBF A Farma', location: 'Malang', logoUrl: null, offerCount: 1, selectableOfferCount: 1, latestObservedAt: '2026-12-20T02:00:00.000Z', blockedReason: null },
  { supplierId: supplierBId, supplierName: 'PBF B Sehat', location: 'Surabaya', logoUrl: null, offerCount: 1, selectableOfferCount: 1, latestObservedAt: '2026-12-20T03:00:00.000Z', blockedReason: null },
];

const offerA = {
  offerVersionId: '55555555-5555-4555-8555-555555555555',
  supplierId: supplierAId,
  supplierName: 'PBF A Farma',
  supplierSku: 'A-001',
  productName: 'Parasetamol 500 mg Tablet',
  packageLabel: 'kotak',
  unitsPerPack: 100,
  pricePerPack: 20000,
  pricePerBaseUnit: '200',
  minOrderPacks: 1,
  availablePacks: 60,
  availability: 'REPORTED_AVAILABLE',
  observedAt: '2026-12-20T02:00:00.000Z',
  validUntil: '2026-12-31T23:59:59.000Z',
  estimatedDeliveryDays: 2,
  selectable: true,
  blockedReason: null,
};
const offerB = {
  ...offerA,
  offerVersionId: '66666666-6666-4666-8666-666666666666',
  supplierId: supplierBId,
  supplierName: 'PBF B Sehat',
  supplierSku: 'B-001',
  pricePerPack: 22000,
  pricePerBaseUnit: '220',
  availablePacks: 25,
};

const referenceSnapshot = {
  snapshotKey: 'farmacare-outlet-8947-2026-12-21',
  source: 'Farmacare',
  capturedAt: '2026-12-21T00:00:00+07:00',
  orderable: false,
  suppliers: [
    { name: 'PBF PT Floday Jaya Abadi', rowCount: 1 },
    { name: 'PBF PT Sehat Makmur', rowCount: 2 },
  ],
  items: [
    { sourceRowId: '1-01', sourcePage: 1, productNameRaw: 'CENDO POLYDEX MD 0,6 ML-- NO RETUR', supplierNameRaw: 'PBF PT Floday Jaya Abadi', offerPriceRaw: 'Rp27.062', referencePriceRaw: 'Rp29.415', discountRaw: '- 8.00%', packageDisplayRaw: '20 str', availabilityRaw: '-', labelRaw: '-' },
    { sourceRowId: '1-02', sourcePage: 1, productNameRaw: 'PRODUK | PAKET UJI', supplierNameRaw: 'PBF PT Sehat Makmur', offerPriceRaw: 'Rp12.181', referencePriceRaw: '-', discountRaw: '-', packageDisplayRaw: '-', availabilityRaw: 'Stok kosong', labelRaw: 'Promo' },
    { sourceRowId: '1-03', sourcePage: 1, productNameRaw: 'CENDO POLYDEX MD 0,6 ML-- NO RETUR', supplierNameRaw: 'PBF PT Sehat Makmur', offerPriceRaw: 'Rp29.415', referencePriceRaw: '-', discountRaw: '-', packageDisplayRaw: '20 str', availabilityRaw: '-', labelRaw: '-' },
  ],
  meta: { page: 1, limit: 25, totalItems: 3, totalPages: 1 },
};

function paginated(items, page = 1, limit = 10) {
  return { items, meta: { page, limit, totalItems: items.length, totalPages: Math.max(1, Math.ceil(items.length / limit)) } };
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  await context.addInitScript((sessionUser) => {
    sessionStorage.setItem('rhs_auth_session', JSON.stringify({
      state: { accessToken: 'local-ui-fixture-token', refreshToken: null, user: sessionUser, outletId: null },
      version: 0,
    }));
  }, user);

  const writes = [];
  const page = await context.newPage();
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (request.method() !== 'GET') writes.push(`${request.method()} ${path}`);

    if (path === '/api/v1/outlets') return route.fulfill({ json: { mode: 'legacy', outlets: [] } });
    if (path === '/api/v1/notifications') return route.fulfill({ json: { activeCount: 0, items: [] } });
    if (path === '/api/v1/notifications/history') return route.fulfill({ json: { unreadCount: 0, items: [] } });
    if (path === '/api/v1/marketplace/suppliers') {
      const q = url.searchParams.get('q')?.toLocaleLowerCase('id');
      const productQ = url.searchParams.get('productQ')?.toLocaleLowerCase('id');
      const items = suppliers.filter((supplier) => !q || supplier.supplierName.toLocaleLowerCase('id').includes(q))
        .filter((supplier) => !productQ || 'parasetamol 500 mg rhs-par-500 a-001 b-001'.includes(productQ));
      return route.fulfill({ json: paginated(items, Number(url.searchParams.get('page') || 1), Number(url.searchParams.get('limit') || 10)) });
    }
    if (path === '/api/v1/marketplace/catalog') {
      const supplierId = url.searchParams.get('supplierId');
      const q = url.searchParams.get('q')?.toLocaleLowerCase('id');
      const matches = !q || 'parasetamol 500 mg tablet rhs-par-500 a-001 b-001'.includes(q);
      const referenceOffer = supplierId === supplierBId ? offerB : offerA;
      const item = {
        medicineId,
        medicineName: 'Parasetamol 500 mg Tablet',
        sku: 'RHS-PAR-500',
        baseUnit: 'tablet',
        offerCount: supplierId ? 1 : 2,
        supplierCount: supplierId ? 1 : 2,
        referenceOffer,
        latestObservedAt: '2026-12-20T03:00:00.000Z',
      };
      return route.fulfill({ json: paginated(matches ? [item] : [], Number(url.searchParams.get('page') || 1), Number(url.searchParams.get('limit') || 25)) });
    }
    if (path === '/api/v1/marketplace/reference-snapshot') {
      const supplierName = url.searchParams.get('supplierName');
      const productName = url.searchParams.get('productName');
      const q = url.searchParams.get('q')?.toLocaleLowerCase('id');
      const items = referenceSnapshot.items.filter((item) => !supplierName || item.supplierNameRaw === supplierName)
        .filter((item) => !productName || item.productNameRaw === productName)
        .filter((item) => !q || `${item.productNameRaw} ${item.supplierNameRaw}`.toLocaleLowerCase('id').includes(q));
      return route.fulfill({ json: { ...referenceSnapshot, items, meta: { ...referenceSnapshot.meta, totalItems: items.length, totalPages: items.length ? 1 : 0 } } });
    }
    if (path === '/api/v1/marketplace/offers') {
      return route.fulfill({ json: { medicineId, baseUnit: 'tablet', asOf: '2026-12-21T00:00:00.000Z', offers: [offerA, offerB] } });
    }
    if (path === `/api/v1/medicines/${medicineId}`) {
      return route.fulfill({ json: { id: medicineId, sku: 'RHS-PAR-500', name: 'Parasetamol 500 mg Tablet', baseUnit: 'tablet' } });
    }
    if (path === '/api/v1/procurement/defekta') {
      return route.fulfill({ json: [{
        medicineId, sku: 'RHS-PAR-500', name: 'Parasetamol 500 mg Tablet', activeIngredient: 'Parasetamol',
        baseUnit: 'tablet', paretoClass: 'A', currentActiveStock: 250, minStockBaseUnit: 300,
        soldLast30DaysBase: 900, avgDailyConsumption: 30, reorderPointRop: 600, recommendedOrderQty: 1200,
        recommendedSupplier: { supplierId: supplierAId, supplierName: 'PBF A Farma', supplierEmail: 'pbf-a@example.invalid', lowestCostPerBaseUnit: '200', lastInvoiceDate: '2026-12-01' },
      }] });
    }
    return route.fulfill({ json: [] });
  });

  try {
    await page.goto(`${baseUrl}/marketplace?data=worst`, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { name: 'Order Barang', level: 1 }).waitFor();
    await page.getByRole('heading', { name: 'Katalog produk' }).waitFor();
    await page.getByRole('link', { name: 'Penawaran aktif' }).click();
    await page.getByText('Parasetamol 500 mg Tablet').first().waitFor();
    await page.screenshot({ path: '../.audit/order-barang-desktop.png', fullPage: true });

    await page.getByRole('button', { name: /PBF A Farma/ }).click();
    await page.getByRole('heading', { name: 'PBF A Farma' }).waitFor();
    assert.equal(new URL(page.url()).searchParams.get('supplierId'), supplierAId);
    await page.getByRole('link', { name: 'Kembali ke daftar PBF' }).click();
    await page.getByRole('heading', { name: 'Direktori PBF' }).waitFor();
    await page.waitForFunction((id) => document.activeElement?.id === id, `pbf-${supplierAId}`);
    const directorySearch = page.getByLabel('Nama PBF');
    await directorySearch.fill('PBF B');
    await directorySearch.press('Enter');
    await page.getByRole('link', { name: /PBF B Sehat/ }).waitFor();
    await directorySearch.fill('');
    await directorySearch.press('Enter');
    await page.getByRole('link', { name: /PBF A Farma/ }).waitFor();

    await page.getByRole('link', { name: 'Penawaran aktif' }).click();
    await page.getByRole('link', { name: 'Bandingkan 2 PBF' }).click();
    await page.getByRole('heading', { name: 'Parasetamol 500 mg Tablet' }).waitFor();
    await page.getByLabel('Kebutuhan (tablet)').fill('1000');
    await page.getByLabel(/Jumlah kotak.*PBF A Farma/).fill('5');
    await page.getByRole('button', { name: 'Tambahkan ke draf' }).click();
    await page.getByRole('heading', { name: 'Keranjang order' }).waitFor();
    await page.getByText(/Kebutuhan 1\.000 tablet · 1 pilihan kemasan/).waitFor();

    await page.getByRole('link', { name: 'Buku Defekta' }).click();
    await page.getByRole('heading', { name: 'Buku Defekta' }).waitFor();
    await page.getByRole('checkbox').check();
    await page.getByLabel(/Kebutuhan Parasetamol 500 mg Tablet/).fill('1200');
    await page.getByRole('button', { name: 'Bandingkan penawaran' }).click();
    await page.getByRole('heading', { name: 'Parasetamol 500 mg Tablet' }).waitFor();
    assert.equal(await page.getByLabel('Kebutuhan (tablet)').inputValue(), '1200');
    await page.getByRole('button', { name: 'Kembali ke hasil' }).click();
    await page.getByRole('heading', { name: 'Keranjang order' }).waitFor();

    await page.getByRole('link', { name: 'Cari barang' }).click();
    await page.getByRole('heading', { name: 'Katalog produk' }).waitFor();
    await page.getByText('Rp27.062', { exact: true }).waitFor();
    await page.getByRole('heading', { name: 'PRODUK | PAKET UJI' }).waitFor();
    await page.screenshot({ path: '../.audit/order-barang-reference.png', fullPage: true });
    await page.getByRole('searchbox', { name: 'Cari produk atau PBF' }).fill('PRODUK |');
    await page.getByRole('button', { name: 'Cari', exact: true }).click();
    await page.getByRole('heading', { name: 'PRODUK | PAKET UJI' }).waitFor();
    await page.getByRole('heading', { name: /CENDO POLYDEX/ }).first().waitFor({ state: 'hidden' });
    await page.getByRole('link', { name: 'Pilih PBF', exact: true }).click();
    await page.getByRole('link', { name: /PBF PT Floday Jaya Abadi.*Lihat katalog/ }).click();
    await page.getByRole('heading', { name: 'PBF PT Floday Jaya Abadi' }).waitFor();
    await page.getByRole('heading', { name: /CENDO POLYDEX/ }).waitFor();
    assert.equal(await page.getByRole('heading', { name: 'PRODUK | PAKET UJI' }).count(), 0, 'PBF catalog must only show its own products');
    await page.getByRole('link', { name: 'Bandingkan PBF' }).click();
    await page.getByRole('heading', { name: 'PBF PT Sehat Makmur' }).waitFor();
    await page.getByRole('link', { name: 'PBF PT Sehat Makmur', exact: true }).click();
    await page.getByRole('heading', { name: 'PRODUK | PAKET UJI' }).waitFor();
    await page.goBack();
    const comparisonOffer = page.locator('.pbf-market__comparison li').filter({ has: page.getByRole('heading', { name: 'PBF PT Sehat Makmur' }) });
    await comparisonOffer.getByLabel('Jumlah kemasan').fill('3');
    await comparisonOffer.getByRole('button', { name: /Tambah ke keranjang CENDO POLYDEX/ }).click();
    await page.getByRole('button', { name: /Keranjang \(/ }).click();
    await page.getByRole('heading', { name: 'Keranjang order' }).waitFor();
    const referenceDraft = page.getByRole('region', { name: 'Pilihan katalog PBF' });
    await referenceDraft.getByText(/PBF PT Sehat Makmur/).waitFor();
    assert.equal(await referenceDraft.getByLabel('Jumlah kemasan').inputValue(), '3');
    await page.reload();
    assert.equal(await referenceDraft.getByLabel('Jumlah kemasan').inputValue(), '3');

    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('link', { name: 'Penawaran aktif' }).click();
    await page.getByRole('button', { name: /^Filter/ }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('heading', { name: 'Filter katalog' }).waitFor();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => document.activeElement?.textContent?.includes('Filter'));
    await page.getByRole('button', { name: /^Filter/ }).click();
    await dialog.getByLabel('Ketersediaan').selectOption('BLOCKED');
    await dialog.getByRole('button', { name: 'Lihat hasil' }).click();
    await page.screenshot({ path: '../.audit/order-barang-mobile.png', fullPage: true });
    for (const width of [320, 390, 640, 768, 1024, 1280, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      const horizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      assert.equal(horizontalOverflow, false, `${width} px Order Barang layout should not overflow horizontally`);
    }
    assert.deepEqual(writes, [], 'The browsing and draft smoke flow must not send API writes');
    console.log('PASS: active catalog, Defekta, imported PBF catalogs, exact comparison, reference draft persistence, keyboard filter, responsive layout, and zero API writes.');
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
