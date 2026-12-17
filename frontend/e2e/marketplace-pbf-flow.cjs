const assert = require('node:assert/strict');
const { mkdir } = require('node:fs/promises');
const { existsSync } = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const base = process.env.RHS_BASE_URL;
const screenshotDir = process.env.RHS_SCREENSHOT_DIR;
const bravePath = process.env.RHS_BRAVE_PATH || '/usr/bin/brave';
const viewport = { width: 1440, height: 900 };
const checkedSizes = [viewport, { width: 1280, height: 800 }, { width: 768, height: 1024 }];

if (!base || !screenshotDir) {
  throw new Error('Set RHS_BASE_URL and RHS_SCREENSHOT_DIR before running the local visual flow.');
}
const baseUrl = new URL(base);
if (baseUrl.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(baseUrl.hostname)) {
  throw new Error('Refusing browser work outside an HTTP loopback address.');
}
if (process.env.RHS_DISPOSABLE_DATABASE !== '1' || process.env.RHS_LOCAL_MAIL_SINK !== '1') {
  throw new Error('Set RHS_DISPOSABLE_DATABASE=1 and RHS_LOCAL_MAIL_SINK=1 only for the isolated local visual stack.');
}
if (!existsSync(bravePath)) throw new Error(`Brave was not found at ${bravePath}.`);

const screenshots = path.resolve(screenshotDir);
const runTag = Date.now().toString(36).toUpperCase();
const observedAt = new Date(Date.now() - 60_000).toISOString();
const validUntil = new Date(Date.now() + 14 * 86_400_000).toISOString();
const expiryDate = new Date(Date.now() + 730 * 86_400_000).toISOString().slice(0, 10);
const browserErrors = [];

function ensure(condition, message) {
  assert.ok(condition, message);
}

function addBrowserError(page) {
  page.on('pageerror', (error) => browserErrors.push(error.message));
}

async function signIn(page, email, password, destination) {
  await page.goto(`${baseUrl.origin}/login`, { waitUntil: 'domcontentloaded' });
  await page.getByLabel('Email').fill(email);
  await page.locator('#login-password').fill(password);
  await page.getByRole('button', { name: 'Masuk' }).click();
  await page.waitForFunction(() => {
    try {
      const stored = JSON.parse(sessionStorage.getItem('rhs_auth_session') || '{}');
      return Boolean(stored.state?.accessToken);
    } catch {
      return false;
    }
  }, { timeout: 15_000 });
  await page.goto(`${baseUrl.origin}${destination}`, { waitUntil: 'domcontentloaded' });
}

async function sessionToken(page) {
  return page.evaluate(() => {
    try {
      const stored = JSON.parse(sessionStorage.getItem('rhs_auth_session') || '{}');
      return stored.state?.accessToken || '';
    } catch {
      return '';
    }
  });
}

async function api(token, endpoint, options = {}) {
  const headers = { Authorization: `Bearer ${token}`, ...(options.headers || {}) };
  if (options.body && !(options.body instanceof FormData)) headers['Content-Type'] = 'application/json';
  const response = await fetch(`${baseUrl.origin}${endpoint}`, {
    method: options.method || 'GET',
    headers,
    body: options.body instanceof FormData ? options.body : options.body ? JSON.stringify(options.body) : undefined,
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const message = typeof body?.message === 'string' ? body.message : 'respons server kosong';
    throw new Error(`${options.method || 'GET'} ${endpoint} gagal (${response.status}): ${message}`);
  }
  return body;
}

async function importOfferThroughUi(ownerPage, ownerToken, supplier, medicine, supplierSku, pricePerPack, availablePacks, mappingScreenshot) {
  const csv = [
    'supplier_sku,product_name,package_label,units_per_pack,price_per_pack,min_order_packs,available_packs,observed_at,valid_until,estimated_delivery_days',
    `${supplierSku},${medicine.name},Kotak,100,${pricePerPack},1,${availablePacks},${observedAt},${validUntil},2`,
  ].join('\n');
  await ownerPage.goto(`${baseUrl.origin}/marketplace-imports`, { waitUntil: 'domcontentloaded' });
  await ownerPage.getByRole('heading', { name: 'Impor penawaran PBF' }).waitFor({ timeout: 15_000 });
  await ownerPage.getByLabel('PBF aktif').selectOption(supplier.id);
  await ownerPage.locator('input[type="file"]').setInputFiles({
    name: `${supplierSku}.csv`,
    mimeType: 'text/csv',
    buffer: Buffer.from(csv),
  });
  await ownerPage.getByRole('button', { name: 'Unggah dan periksa CSV' }).click();
  await ownerPage.getByRole('button', { name: 'Pilih padanan' }).waitFor({ timeout: 20_000 });
  const importId = new URL(ownerPage.url()).searchParams.get('importId');
  ensure(importId, 'Unggahan CSV tidak membuka pratinjau impor yang tersimpan.');
  await ownerPage.getByRole('button', { name: 'Pilih padanan' }).click();
  const medicineSelect = ownerPage.getByLabel('Pilih obat RHS').last();
  await medicineSelect.selectOption(medicine.id);
  const conversion = ownerPage.getByLabel('Konversi katalog').last();
  await conversion.waitFor({ timeout: 15_000 });
  await conversion.selectOption('Kotak');
  await ownerPage.getByText('Isi pada file: 100 Tablet per Kotak.', { exact: true }).last().waitFor({ timeout: 10_000 });
  await ownerPage.getByRole('button', { name: /Konfirmasi padanan baris/ }).last().click();
  await ownerPage.getByRole('status').filter({ hasText: 'tersimpan. Pratinjau sedang diperbarui' }).waitFor({ timeout: 20_000 });
  const preview = await api(ownerToken, `/api/v1/marketplace/offer-imports/${importId}`);
  const row = preview.rows[0];
  ensure(row?.status === 'READY_TO_PUBLISH' && row.mapping?.catalogUnitName === 'Kotak', 'Padanan melalui UI belum tersimpan sebagai Kotak ×100.');
  const refreshReview = ownerPage.getByRole('button', { name: 'Muat ulang review' });
  await refreshReview.waitFor({ timeout: 15_000 });
  await refreshReview.click();
  const publishButton = ownerPage.getByRole('button', { name: /^Terbitkan 1 penawaran$/u });
  try {
    await publishButton.waitFor({ timeout: 15_000 });
  } catch {
    throw new Error(`Baris ${supplierSku} belum siap dipublikasikan dari UI. Isi halaman: ${(await ownerPage.locator('body').innerText()).slice(-2400)}`);
  }
  const mappingMeasurements = mappingScreenshot ? await screenshot(ownerPage, mappingScreenshot) : [];
  await publishButton.click();
  await ownerPage.getByText('Publikasi terakhir tersimpan', { exact: false }).waitFor({ timeout: 20_000 });
  const publishedPreview = await api(ownerToken, `/api/v1/marketplace/offer-imports/${importId}`);
  ensure(publishedPreview.rows[0]?.publishedOfferVersionId, `CSV ${supplierSku} belum terbit melalui UI review publikasi.`);
  return { supplierSku, supplierId: supplier.id, supplierName: supplier.name, mappingMeasurements };
}

async function screenshot(page, filename) {
  await page.setViewportSize(viewport);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: path.join(screenshots, filename), fullPage: true });
  const measurements = [];
  for (const size of checkedSizes) {
    await page.setViewportSize(size);
    const measurement = await page.evaluate(() => ({
      width: window.innerWidth,
      documentWidth: document.documentElement.scrollWidth,
      bodyWidth: document.body.scrollWidth,
    }));
    ensure(
      measurement.documentWidth <= size.width + 1 && measurement.bodyWidth <= size.width + 1,
      `Overflow pada ${size.width}x${size.height}: ${JSON.stringify(measurement)}`,
    );
    measurements.push(measurement);
  }
  await page.setViewportSize(viewport);
  return measurements;
}

async function receiptForSupplier(page, supplierName) {
  const buttons = page.getByRole('button', { name: 'Terima faktur' });
  for (let index = 0; index < await buttons.count(); index += 1) {
    const button = buttons.nth(index);
    const groupText = await button.evaluate((element) => element.closest('li')?.innerText || '');
    if (groupText.includes(supplierName)) {
      await button.click();
      await page.waitForURL((url) => url.pathname === '/invoices' && url.searchParams.has('purchaseOrderId'), { timeout: 15_000 });
      await page.getByLabel('Nomor faktur resmi').waitFor({ timeout: 15_000 });
      return;
    }
  }
  throw new Error(`Aksi Terima faktur untuk ${supplierName} tidak ditemukan pada Pesanan terbaru.`);
}

async function expandMarketplaceGroups(page, spNumbers) {
  ensure(spNumbers.length === 2 && spNumbers.every(Boolean), 'Dua nomor SP diperlukan untuk bukti Pesanan terbaru.');
  for (const spNumber of spNumbers) {
    await page.getByText(spNumber, { exact: false }).last().waitFor({ timeout: 15_000 });
  }
  const summaries = page.locator('summary').filter({ hasText: 'Lihat rincian SP' });
  await summaries.nth(1).waitFor({ state: 'visible', timeout: 15_000 });
  ensure(await summaries.count() === 2, 'Pesanan terbaru harus menampilkan tepat dua rincian SP.');
  await summaries.nth(0).click();
  await summaries.nth(1).click();
}

async function fillAndSaveReceipt(page, { invoiceNumber, quantity }) {
  await page.getByLabel('Nomor faktur resmi').fill(invoiceNumber);
  await page.getByLabel('Nomor batch').first().fill(`PR06-${runTag}-A`);
  await page.locator('form input[type="date"]').nth(2).fill(expiryDate);
  await page.locator('form input[type="number"]').nth(0).fill(String(quantity));
  await page.locator('form input[type="number"]').nth(1).fill('20000');
  await page.getByRole('button', { name: 'Simpan faktur masuk' }).click();
  await page.getByRole('heading', { name: `Faktur ${invoiceNumber} tersimpan` }).waitFor({ timeout: 20_000 });
}

async function latestMarketplaceRequest(pharmacistToken, supplierIds, medicineId) {
  const response = await api(pharmacistToken, '/api/v1/procurement/marketplace-requests');
  const requests = Array.isArray(response) ? response : response.items;
  const match = requests.find((request) =>
    request.requirements?.some((requirement) => requirement.medicineId === medicineId) &&
    supplierIds.every((id) => request.groups?.some((group) => group.supplierId === id)));
  ensure(match, 'Permintaan marketplace dengan dua PBF tidak ditemukan.');
  return match;
}

async function verifyRequestProgress(pharmacistToken, requestId, supplierAId, supplierBId, expected) {
  const request = await api(pharmacistToken, `/api/v1/procurement/marketplace-requests/${requestId}`);
  const groupA = request.groups.find((group) => group.supplierId === supplierAId);
  const groupB = request.groups.find((group) => group.supplierId === supplierBId);
  ensure(groupA && groupB, 'Dua kelompok PBF tidak ditemukan pada detail permintaan.');
  ensure(request.requirements[0].receivedBaseQty === expected.receivedBaseQty, 'Jumlah diterima pada kebutuhan tidak sesuai.');
  ensure(request.requirements[0].awaitingReceiptBaseQty === expected.awaitingReceiptBaseQty, 'Jumlah menunggu pada kebutuhan tidak sesuai.');
  ensure(groupA.items[0].receivedPacks === expected.receivedA, 'Jumlah penerimaan PBF A tidak sesuai.');
  ensure(groupA.items[0].remainingPacks === expected.remainingA, 'Sisa SP PBF A tidak sesuai.');
  ensure(groupB.items[0].receivedPacks === 0 && groupB.items[0].remainingPacks === 40, 'Sisa SP PBF B harus tetap 40 kotak.');
  return { request, groupA, groupB };
}

async function main() {
  await mkdir(screenshots, { recursive: true });
  const browser = await chromium.launch({ headless: true, executablePath: bravePath, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const ownerContext = await browser.newContext({ viewport });
  const pharmacistContext = await browser.newContext({ viewport });
  const cashierContext = await browser.newContext({ viewport });
  const ownerPage = await ownerContext.newPage();
  const pharmacistPage = await pharmacistContext.newPage();
  const cashierPage = await cashierContext.newPage();
  [ownerPage, pharmacistPage, cashierPage].forEach(addBrowserError);

  try {
    await signIn(ownerPage, 'owner@raddina.id', 'RaddinaOwner123!', '/marketplace-imports');
    const ownerToken = await sessionToken(ownerPage);
    ensure(ownerToken, 'Token pemilik tidak ditemukan setelah masuk.');
    const [suppliers, categories] = await Promise.all([
      api(ownerToken, '/api/v1/suppliers'),
      api(ownerToken, '/api/v1/categories'),
    ]);
    const selectedSuppliers = [...suppliers].sort((a, b) => a.code.localeCompare(b.code)).slice(0, 2);
    ensure(selectedSuppliers.length === 2, 'Seed lokal harus memiliki sekurangnya dua pemasok PBF.');
    ensure(categories.length > 0, 'Seed lokal harus memiliki sekurangnya satu kategori obat.');
    const medicine = await api(ownerToken, '/api/v1/medicines', {
      method: 'POST',
      body: {
        sku: `PR06-${runTag}`,
        name: `Obat Marketplace Uji ${runTag}`,
        categoryId: categories[0].id,
        activeIngredient: 'Bahan aktif uji PR-06',
        baseUnit: 'Tablet',
        classification: 'BEBAS',
        minStockBaseUnit: 0,
        uomConversions: [
          { unitName: 'Tablet', multiplierToBase: 1, sellingPriceRegular: 1, sellingPricePartner: 1 },
          { unitName: 'Kotak', multiplierToBase: 100, sellingPriceRegular: 1000, sellingPricePartner: 1000 },
        ],
      },
    });
    ensure(medicine.uomConversions?.some((unit) => unit.unitName === 'Kotak' && unit.multiplierToBase === 100), 'Konversi Kotak 100 Tablet tidak tersimpan.');
    const publishedA = await importOfferThroughUi(ownerPage, ownerToken, selectedSuppliers[0], medicine,
      `PR06-${runTag}-A`, 20_000, 60, '00-impor-csv-mapping.png');
    const publishedB = await importOfferThroughUi(ownerPage, ownerToken, selectedSuppliers[1], medicine,
      `PR06-${runTag}-B`, 21_000, 40);
    const published = [publishedA, publishedB];

    await signIn(pharmacistPage, 'apt.rina@raddina.id', 'RaddinaApt123!', `/marketplace?medicineId=${medicine.id}&origin=MARKETPLACE&requestedBaseQty=10000`);
    await pharmacistPage.locator('input[id^="offer-packs-"]').first().waitFor({ timeout: 15_000 });
    const pharmacistToken = await sessionToken(pharmacistPage);
    ensure(pharmacistToken, 'Token apoteker tidak ditemukan setelah masuk.');
    const visibleOffers = await api(pharmacistToken, `/api/v1/marketplace/offers?medicineId=${medicine.id}`);
    const offersA = visibleOffers.offers.filter((offer) => offer.supplierSku === published[0].supplierSku);
    const offersB = visibleOffers.offers.filter((offer) => offer.supplierSku === published[1].supplierSku);
    ensure(offersA.length === 1 && offersB.length === 1, 'Dua versi penawaran uji harus tampil tepat satu kali.');
    const offerA = offersA[0];
    const offerB = offersB[0];
    await pharmacistPage.locator(`#offer-packs-${offerA.offerVersionId}`).fill('60');
    await pharmacistPage.locator(`#offer-packs-${offerB.offerVersionId}`).fill('40');
    const marketplaceMeasurements = await screenshot(pharmacistPage, '01-marketplace-offers.png');

    await pharmacistPage.getByRole('button', { name: 'Validasi pilihan penawaran' }).click();
    await pharmacistPage.getByRole('button', { name: 'Tinjau draf SP' }).waitFor({ timeout: 15_000 });
    await pharmacistPage.getByRole('button', { name: 'Tinjau draf SP' }).click();
    await pharmacistPage.getByRole('heading', { name: 'Review draf SP' }).waitFor({ timeout: 15_000 });
    await pharmacistPage.getByText(/2\.040\.000/u).last().waitFor({ timeout: 15_000 });
    const reviewText = await pharmacistPage.locator('body').innerText();
    ensure(reviewText.includes('2.040.000') && reviewText.includes('60') && reviewText.includes('40'), `Review draf SP tidak menampilkan total atau jumlah 60/40: ${reviewText}`);
    const reviewMeasurements = await screenshot(pharmacistPage, '02-review-60-40.png');
    await pharmacistPage.getByRole('button', { name: /Terbitkan 2 SP dan kirim email/ }).click();
    await pharmacistPage.getByText(/Kebutuhan tersimpan/).waitFor({ timeout: 20_000 });
    await pharmacistPage.getByRole('button', { name: 'Buka Pesanan terbaru' }).click();
    await pharmacistPage.getByRole('heading', { name: 'Pesanan terbaru' }).waitFor({ timeout: 15_000 });
    const purchaseRequest = await latestMarketplaceRequest(pharmacistToken, selectedSuppliers.map((supplier) => supplier.id), medicine.id);
    ensure(purchaseRequest.requirements[0].requestedBaseQty === 10_000 && purchaseRequest.requirements[0].orderedBaseQty === 10_000, 'Permintaan 100 kotak tidak seluruhnya terbit sebagai SP.');
    const groupA = purchaseRequest.groups.find((group) => group.supplierId === selectedSuppliers[0].id);
    const groupB = purchaseRequest.groups.find((group) => group.supplierId === selectedSuppliers[1].id);
    ensure(groupA?.purchaseOrderId && groupB?.purchaseOrderId, 'Dua nomor purchase order tidak tersedia setelah terbit.');
    ensure(groupA.items[0].receivedPacks === 0 && groupA.items[0].remainingPacks === 60 &&
      groupB.items[0].receivedPacks === 0 && groupB.items[0].remainingPacks === 40,
    'Status awal dua SP harus menunjukkan 0/60 dan 0/40 kotak.');
    const initial = await verifyRequestProgress(pharmacistToken, purchaseRequest.requestId, selectedSuppliers[0].id, selectedSuppliers[1].id,
      { receivedBaseQty: 0, awaitingReceiptBaseQty: 10_000, receivedA: 0, remainingA: 60 });
    await expandMarketplaceGroups(pharmacistPage, [groupA.spNumber, groupB.spNumber]);
    const initialOrdersMeasurements = await screenshot(pharmacistPage, '03-pesanan-terbaru.png');

    await receiptForSupplier(pharmacistPage, selectedSuppliers[0].name);
    const orderAId = new URL(pharmacistPage.url()).searchParams.get('purchaseOrderId');
    ensure(orderAId === groupA.purchaseOrderId, 'Tombol PBF A membuka purchase order yang berbeda.');
    const initialReceipt = await api(pharmacistToken, `/api/v1/procurement/purchase-orders/${orderAId}/receipt-context`);
    ensure(initialReceipt.items[0].remainingQtyInUom === 60, 'Form faktur tidak dimulai dari sisa 60 kotak.');
    await fillAndSaveReceipt(pharmacistPage, { invoiceNumber: `PR06-${runTag}-45`, quantity: 45 });
    const partialContext = await api(pharmacistToken, `/api/v1/procurement/purchase-orders/${orderAId}/receipt-context`);
    ensure(partialContext.items[0].receivedQtyInUom === 45 && partialContext.items[0].remainingQtyInUom === 15, 'Penerimaan pertama harus 45 kotak dengan sisa 15.');
    const partial = await verifyRequestProgress(pharmacistToken, purchaseRequest.requestId, selectedSuppliers[0].id, selectedSuppliers[1].id,
      { receivedBaseQty: 4_500, awaitingReceiptBaseQty: 5_500, receivedA: 45, remainingA: 15 });

    await pharmacistPage.goto(`${baseUrl.origin}/defekta`, { waitUntil: 'domcontentloaded' });
    await pharmacistPage.getByRole('heading', { name: 'Pesanan terbaru' }).waitFor({ timeout: 15_000 });
    await expandMarketplaceGroups(pharmacistPage, [groupA.spNumber, groupB.spNumber]);
    const partialOrdersText = await pharmacistPage.locator('body').innerText();
    ensure(partialOrdersText.includes('45 Kotak diterima · 15 menunggu'), 'Pesanan terbaru tidak menampilkan penerimaan 45/60 dan sisa 15 PBF A.');
    ensure(partialOrdersText.includes('0 Kotak diterima · 40 menunggu'), 'Pesanan terbaru tidak menampilkan sisa 40 PBF B.');
    const partialOrdersMeasurements = await screenshot(pharmacistPage, '04-terima-45-sisa-15-40.png');

    await receiptForSupplier(pharmacistPage, selectedSuppliers[0].name);
    await fillAndSaveReceipt(pharmacistPage, { invoiceNumber: `PR06-${runTag}-15`, quantity: 15 });
    const completeContext = await api(pharmacistToken, `/api/v1/procurement/purchase-orders/${orderAId}/receipt-context`);
    ensure(completeContext.receiptStatus === 'COMPLETE', 'PBF A belum berstatus faktur lengkap setelah 45+15.');
    ensure(completeContext.items[0].receivedQtyInUom === 60 && completeContext.items[0].remainingQtyInUom === 0, 'PBF A harus lengkap pada 60 kotak.');
    const complete = await verifyRequestProgress(pharmacistToken, purchaseRequest.requestId, selectedSuppliers[0].id, selectedSuppliers[1].id,
      { receivedBaseQty: 6_000, awaitingReceiptBaseQty: 4_000, receivedA: 60, remainingA: 0 });
    const receiptText = await pharmacistPage.locator('body').innerText();
    ensure(receiptText.includes('60 diterima dari 60 Kotak') && receiptText.includes('sisa 0 Kotak'), 'Form faktur tidak menampilkan status A 60/60.');
    ensure(!receiptText.includes('Jumlah pada baris SP sudah diterima seluruhnya.'), 'Faktur lengkap masih menampilkan pesan blokir.');
    const completedReceiptMeasurements = await screenshot(pharmacistPage, '05-terima-faktur-lengkap-a60.png');

    await pharmacistPage.goto(`${baseUrl.origin}/defekta`, { waitUntil: 'domcontentloaded' });
    await pharmacistPage.getByRole('heading', { name: 'Pesanan terbaru' }).waitFor({ timeout: 15_000 });
    await expandMarketplaceGroups(pharmacistPage, [groupA.spNumber, groupB.spNumber]);
    const completedOrdersText = await pharmacistPage.locator('body').innerText();
    ensure(completedOrdersText.includes('60 Kotak diterima · 0 menunggu'), 'Pesanan terbaru tidak menampilkan PBF A lengkap pada 60/60.');
    ensure(completedOrdersText.includes('0 Kotak diterima · 40 menunggu'), 'Pesanan terbaru tidak menampilkan PBF B yang masih menunggu 40 kotak.');
    const completedOrdersMeasurements = await screenshot(pharmacistPage, '06-pesanan-lengkap-a60-b40.png');

    await signIn(cashierPage, 'kasir.budi@raddina.id', 'RaddinaKasir123!', '/pos');
    await cashierPage.getByRole('heading', { name: 'Kasir' }).waitFor({ timeout: 15_000 });
    const cashierToken = await sessionToken(cashierPage);
    ensure(cashierToken, 'Token kasir tidak ditemukan setelah masuk.');
    const search = cashierPage.getByRole('combobox', { name: 'Cari obat, zat aktif, atau SKU' });
    await search.fill(medicine.name);
    const result = cashierPage.getByRole('option').filter({ hasText: medicine.sku });
    await result.waitFor({ timeout: 15_000 });
    await result.click();
    await cashierPage.keyboard.press('Escape');
    const unit = cashierPage.locator('table select[aria-label^="Ubah satuan untuk"]').first();
    await unit.selectOption('Kotak');
    await cashierPage.locator('table input[aria-label^="Jumlah "]').first().fill('1');
    await cashierPage.getByText('Total terverifikasi', { exact: true }).first().waitFor({ timeout: 15_000 });
    await cashierPage.getByRole('button', { name: /Lanjut bayar/ }).waitFor({ state: 'visible' });
    ensure(await cashierPage.getByRole('button', { name: /Lanjut bayar/ }).isEnabled(), 'Kasir belum mengizinkan pembayaran untuk stok 1 Box.');
    const posPreview = await api(cashierToken, '/api/v1/sales/preview-fefo', {
      method: 'POST',
      body: { pricingTier: 'REGULAR', items: [{ medicineId: medicine.id, uomUnitName: 'Kotak', qtyInUom: 1 }] },
    });
    const fefoPreview = Array.isArray(posPreview) ? posPreview[0] : posPreview.items[0];
    ensure(fefoPreview.isSufficient && fefoPreview.requiredBaseQty === 100 && fefoPreview.totalAvailableActiveStock === 6_000, 'Preview FEFO tidak mengonfirmasi satu Kotak dari stok 6.000 tablet.');
    const cashierMeasurements = await screenshot(cashierPage, '07-kasir-keranjang.png');
    await cashierPage.getByRole('button', { name: /Lanjut bayar/ }).click();
    await cashierPage.getByRole('heading', { name: 'Pembayaran kasir' }).waitFor({ timeout: 15_000 });
    const checkoutResponsePromise = cashierPage.waitForResponse(
      (response) => response.url().includes('/api/v1/sales/checkout') && response.request().method() === 'POST',
      { timeout: 20_000 },
    );
    await cashierPage.getByRole('button', { name: 'Catat pembayaran (F8)' }).click();
    const checkoutResponse = await checkoutResponsePromise;
    const checkoutBody = await checkoutResponse.json().catch(() => null);
    ensure(
      checkoutResponse.ok(),
      `Checkout API gagal (${checkoutResponse.status()}): ${JSON.stringify(checkoutBody)}. UI: ${(await cashierPage.locator('body').innerText()).slice(-1800)}`,
    );
    await cashierPage.getByRole('heading', { name: 'Pembayaran tercatat' }).waitFor({ timeout: 20_000 });
    const cashierReceiptText = await cashierPage.locator('body').innerText();
    const receiptNumber = cashierReceiptText.match(/TRX-[A-Z0-9-]+/iu)?.[0];
    ensure(receiptNumber, 'Nomor struk tidak ditemukan pada hasil checkout kasir.');
    const checkoutSale = checkoutBody?.data ?? checkoutBody;
    ensure(
      checkoutSale?.receiptNumber === receiptNumber && checkoutSale?.id,
      `Respons checkout tidak cocok dengan nomor struk pada UI: ${JSON.stringify(checkoutBody)}`,
    );
    const sale = checkoutSale;
    ensure(sale.items.length === 1 && sale.items[0].uomUnitName === 'Kotak' && sale.items[0].qtyInUom === 1, 'Struk harus mencatat satu Kotak.');
    ensure(sale.items[0].totalBaseQty === 100, 'Struk harus memotong tepat 100 Tablet.');
    ensure(sale.items[0].batchAllocations.reduce((sum, allocation) => sum + allocation.allocatedBaseQty, 0) === 100, 'Alokasi batch struk harus berjumlah 100 Tablet.');
    ensure(JSON.stringify(sale.items[0].batchAllocations.map((allocation) => allocation.batchId).sort()) === JSON.stringify(fefoPreview.allocations.map((allocation) => allocation.batchId).sort()), 'Checkout kasir memakai batch yang berbeda dari preview FEFO.');
    const receiptMeasurements = await screenshot(cashierPage, '08-struk-kasir.png');

    const stockCards = await api(pharmacistToken, `/api/v1/inventory/stock-cards?search=${encodeURIComponent(medicine.name)}&page=1&limit=100`);
    const cardRows = Array.isArray(stockCards) ? stockCards : stockCards.items;
    const medicineCards = cardRows.filter((card) => card.medicineId === medicine.id);
    const invoiceCards = medicineCards.filter((card) => card.movementType === 'IN_INVOICE');
    const saleCards = medicineCards.filter((card) => card.movementType === 'OUT_SALE');
    ensure(invoiceCards.reduce((sum, card) => sum + card.qtyChange, 0) === 6_000, 'Kartu stok harus tetap mencatat total masuk 6.000 Tablet.');
    ensure(saleCards.length === 1 && saleCards[0].qtyChange === -100 && saleCards[0].balanceAfter === 5_900, 'Kartu stok harus mencatat satu penjualan -100 dengan saldo 5.900.');
    await pharmacistPage.goto(`${baseUrl.origin}/stock-cards`, { waitUntil: 'domcontentloaded' });
    await pharmacistPage.getByRole('heading', { name: 'Kartu stok' }).waitFor({ timeout: 15_000 });
    await pharmacistPage.getByLabel('Cari mutasi stok').fill(medicine.name);
    await pharmacistPage.getByLabel('Filter jenis mutasi stok').selectOption('OUT_SALE');
    const saleCardRow = pharmacistPage.locator('table tbody tr').filter({ hasText: medicine.name }).filter({ hasText: '-100' });
    await saleCardRow.waitFor({ timeout: 15_000 });
    const cardText = await saleCardRow.last().innerText();
    ensure(
      cardText.includes('-100') && cardText.includes('Tablet') && cardText.includes('5.900'),
      `Baris kartu stok UI tidak memperlihatkan pengeluaran 100 dan saldo 5.900 Tablet: ${cardText}`,
    );
    const stockMeasurements = await screenshot(pharmacistPage, '09-kartu-stok-setelah-jual.png');

    ensure(browserErrors.length === 0, `Browser melaporkan runtime error: ${browserErrors.join(' | ')}`);
    console.log(JSON.stringify({
      status: 'PASS',
      browser: 'Brave headless',
      purchaseRequestId: purchaseRequest.requestId,
      receiptProgress: {
        afterIssue: { receivedA: initial.groupA.items[0].receivedPacks, remainingA: initial.groupA.items[0].remainingPacks, receivedB: initial.groupB.items[0].receivedPacks, remainingB: initial.groupB.items[0].remainingPacks },
        after45: { receivedA: partial.groupA.items[0].receivedPacks, remainingA: partial.groupA.items[0].remainingPacks, receivedB: partial.groupB.items[0].receivedPacks, remainingB: partial.groupB.items[0].remainingPacks },
        after60: { receivedA: complete.groupA.items[0].receivedPacks, remainingA: complete.groupA.items[0].remainingPacks, receivedB: complete.groupB.items[0].receivedPacks, remainingB: complete.groupB.items[0].remainingPacks },
      },
      sale: { receiptNumber, uom: sale.items[0].uomUnitName, qty: sale.items[0].qtyInUom, baseQty: sale.items[0].totalBaseQty, total: sale.totalAmount },
      stock: { receivedBaseQty: invoiceCards.reduce((sum, card) => sum + card.qtyChange, 0), soldBaseQty: saleCards[0].qtyChange, balanceAfter: saleCards[0].balanceAfter },
      responsive: { mappingMeasurements: publishedA.mappingMeasurements, secondMappingMeasurements: publishedB.mappingMeasurements, marketplaceMeasurements, reviewMeasurements, initialOrdersMeasurements, partialOrdersMeasurements, completedReceiptMeasurements, completedOrdersMeasurements, cashierMeasurements, receiptMeasurements, stockMeasurements },
      screenshots: [
        '00-impor-csv-mapping.png', '01-marketplace-offers.png', '02-review-60-40.png', '03-pesanan-terbaru.png', '04-terima-45-sisa-15-40.png',
        '05-terima-faktur-lengkap-a60.png', '06-pesanan-lengkap-a60-b40.png', '07-kasir-keranjang.png', '08-struk-kasir.png', '09-kartu-stok-setelah-jual.png',
      ].map((filename) => path.join(screenshots, filename)),
    }));
  } finally {
    await Promise.allSettled([ownerContext.close(), pharmacistContext.close(), cashierContext.close(), browser.close()]);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack : String(error));
  process.exitCode = 1;
});
