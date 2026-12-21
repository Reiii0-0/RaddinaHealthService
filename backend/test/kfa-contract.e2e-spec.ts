import { BadRequestException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { KfaService } from '../src/modules/kfa/kfa.service';

const product = {
  kfa_code: '93001234',
  name: 'Produk sintetis 500 mg Tablet',
  active: true,
  farmalkes_type: { code: 'medicine' },
  nama_dagang: 'Produk sintetis',
  active_ingredients: [{ kekuatan_zat_aktif: '500 mg' }],
  dosage_form: { name: 'Tablet' },
  manufacturer: 'Produsen sintetis',
  nie: 'NIE-SYNTHETIC',
};

const json = (body: unknown, status = 200, headers?: Record<string, string>) =>
  new Response(JSON.stringify(body), { status, headers });

describe('Kontrak lokal adapter KFA', () => {
  const original = {
    mode: process.env.KFA_MODE,
    clientId: process.env.KFA_CLIENT_ID,
    clientSecret: process.env.KFA_CLIENT_SECRET,
    nodeEnv: process.env.NODE_ENV,
  };

  beforeEach(() => {
    process.env.KFA_MODE = 'sandbox';
    process.env.KFA_CLIENT_ID = 'synthetic-client-id';
    process.env.KFA_CLIENT_SECRET = 'synthetic-client-secret';
  });

  afterEach(() => {
    jest.restoreAllMocks();
    for (const [name, value] of Object.entries({
      KFA_MODE: original.mode,
      KFA_CLIENT_ID: original.clientId,
      KFA_CLIENT_SECRET: original.clientSecret,
      NODE_ENV: original.nodeEnv,
    })) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it('memetakan hasil search dan detail produk aktif tanpa memuat produk lain', async () => {
    const fetchMock = jest.spyOn(global, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/accesstoken')) return json({ access_token: 'synthetic-token', expires_in: 3600 });
      if (url.includes('/products/all')) return json({
        total: 1,
        items: { data: [product, { ...product, kfa_code: '93001235', active: false },
          { ...product, kfa_code: '93001236', farmalkes_type: { code: 'device' } }] },
      });
      return json({ result: product });
    });
    const service = new KfaService();
    const found = await service.search('produk', '1');
    expect(found).toMatchObject({ mode: 'sandbox', page: 1, hasMore: false });
    expect(found.items).toEqual([{
      code: '93001234', name: product.name, tradeName: product.nama_dagang,
      strength: '500 mg', dosageForm: 'Tablet', manufacturer: 'Produsen sintetis',
      registrationNumber: 'NIE-SYNTHETIC',
    }]);
    expect(await service.detail('93001234')).toMatchObject({ mode: 'sandbox', product: { code: '93001234' } });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(String(fetchMock.mock.calls[1][0])).toContain('product_type=farmasi');
    expect(String(fetchMock.mock.calls[2][0])).toContain('code=93001234');
  });

  it('memperbarui token sekali setelah 401 lalu mengulangi baca', async () => {
    let issued = 0;
    const fetchMock = jest.spyOn(global, 'fetch').mockImplementation(async (input, init) => {
      if (String(input).includes('/accesstoken')) {
        issued += 1;
        return json({ access_token: `synthetic-token-${issued}`, expires_in: 3600 });
      }
      if ((init?.headers as Record<string, string>).Authorization.endsWith('-1')) return json({}, 401);
      return json({ result: product });
    });
    expect((await new KfaService().detail('93001234')).product.code).toBe('93001234');
    expect(issued).toBe(2);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('menahan retry setelah batas 429 dan membedakan 404', async () => {
    const throttled = jest.spyOn(global, 'fetch').mockImplementation(async (input) =>
      String(input).includes('/accesstoken')
        ? json({ access_token: 'synthetic-token', expires_in: 3600 })
        : json({}, 429, { 'Retry-After': '60' }));
    const service = new KfaService();
    await expect(service.search('produk', '1')).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(service.search('produk', '1')).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(throttled).toHaveBeenCalledTimes(2);

    throttled.mockRestore();
    jest.spyOn(global, 'fetch').mockImplementation(async (input) =>
      String(input).includes('/accesstoken')
        ? json({ access_token: 'synthetic-token', expires_in: 3600 }) : json({}, 404));
    await expect(new KfaService().detail('93001234')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('menolak input tidak sah, respons rusak, dan mode tanpa akses', async () => {
    const service = new KfaService();
    await expect(service.search('p', '1')).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.search('produk', '0')).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.detail('92001234')).rejects.toBeInstanceOf(BadRequestException);

    jest.spyOn(global, 'fetch').mockImplementation(async (input) =>
      String(input).includes('/accesstoken')
        ? json({ access_token: 'synthetic-token', expires_in: 3600 }) : json({ items: { data: [] } }));
    await expect(service.search('produk', '1')).rejects.toBeInstanceOf(ServiceUnavailableException);

    delete process.env.KFA_CLIENT_SECRET;
    expect(service.mode()).toBe('disabled');
    await expect(service.search('produk', '1')).rejects.toBeInstanceOf(ServiceUnavailableException);
    process.env.KFA_MODE = 'fixture';
    expect((await service.search('paracetamol', '1')).mode).toBe('fixture');
  });
});
