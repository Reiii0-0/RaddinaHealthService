import { readFile } from 'node:fs/promises';
import { HttpStatus } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { API_ROUTES } from '@shared/api-contracts';
import { AppModule } from '../src/app.module';
import { pgPool } from '../src/db';
import { configureApp } from '../src/main';
import { assertTestDatabase, closeDatabasePool, resetAndSeedDatabase } from './helpers/test-db.helper';

describe('SATUSEHAT prescription simulation', () => {
  const number = 'DEMO-RESEP-001';
  let app: NestExpressApplication;
  let pharmacistToken: string;
  let expiredToken: string;
  const previousMode = process.env.SATUSEHAT_PRESCRIPTIONS_MODE;

  beforeAll(async () => {
    assertTestDatabase();
    process.env.SATUSEHAT_PRESCRIPTIONS_MODE = 'fixture';
    await pgPool.query(await readFile('migrations/20261211_prescription_simulations.sql', 'utf8'));
    await resetAndSeedDatabase();
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication<NestExpressApplication>();
    await configureApp(app);
    await app.init();
    const pharmacy = await request(app.getHttpServer()).post(API_ROUTES.AUTH.LOGIN)
      .send({ email: 'apt.rina@raddina.id', password: 'RaddinaApt123!' }).expect(HttpStatus.OK);
    pharmacistToken = pharmacy.body.accessToken;
    const expired = await request(app.getHttpServer()).post(API_ROUTES.AUTH.LOGIN)
      .send({ email: 'apt.expired@raddina.id', password: 'RaddinaExp123!' }).expect(HttpStatus.OK);
    expiredToken = expired.body.accessToken;
  });

  afterAll(async () => {
    if (previousMode === undefined) delete process.env.SATUSEHAT_PRESCRIPTIONS_MODE;
    else process.env.SATUSEHAT_PRESCRIPTIONS_MODE = previousMode;
    if (app) await app.close();
    await closeDatabasePool();
  });

  it('looks up a synthetic prescription and confirms it only once', async () => {
    await request(app.getHttpServer()).get(API_ROUTES.DISPENSINGS.CONFIG)
      .auth(pharmacistToken, { type: 'bearer' }).expect(HttpStatus.OK, { mode: 'fixture' });
    const lookup = () => request(app.getHttpServer()).post(API_ROUTES.DISPENSINGS.LOOKUP)
      .auth(pharmacistToken, { type: 'bearer' }).send({ number }).expect(HttpStatus.OK);
    const firstLookup = await lookup();
    expect(firstLookup.headers['cache-control']).toBe('no-store');
    expect(firstLookup.body).toMatchObject({ mode: 'fixture', confirmedAt: null, items: [{ alreadyRedeemed: false }] });
    const confirm = (patientConfirmed: boolean) => request(app.getHttpServer()).post(API_ROUTES.DISPENSINGS.CONFIRM)
      .auth(pharmacistToken, { type: 'bearer' }).send({ number, patientConfirmed });
    await confirm(false).expect(HttpStatus.BAD_REQUEST);
    const [first, second] = await Promise.all([
      confirm(true).expect(HttpStatus.OK),
      confirm(true).expect(HttpStatus.OK),
    ]);
    expect(typeof first.body.confirmedAt).toBe('string');
    expect(second.body.confirmedAt).toBe(first.body.confirmedAt);
    expect((await lookup()).body).toMatchObject({
      confirmedAt: first.body.confirmedAt,
      items: [{ alreadyRedeemed: true }],
    });
  });

  it('rejects lookup when SIPA is expired', async () => {
    await request(app.getHttpServer()).post(API_ROUTES.DISPENSINGS.LOOKUP)
      .auth(expiredToken, { type: 'bearer' }).send({ number }).expect(HttpStatus.FORBIDDEN);
  });
  it('explains disabled access and rejects a non-example number in fixture mode', async () => {
    const previousUser = process.env.SATUSEHAT_ERESEP_USER;
    const previousPassword = process.env.SATUSEHAT_ERESEP_PASSWORD;
    delete process.env.SATUSEHAT_ERESEP_USER;
    delete process.env.SATUSEHAT_ERESEP_PASSWORD;
    process.env.SATUSEHAT_PRESCRIPTIONS_MODE = 'disabled';
    try {
      await request(app.getHttpServer()).get(API_ROUTES.DISPENSINGS.CONFIG)
        .auth(pharmacistToken, { type: 'bearer' }).expect(HttpStatus.OK, { mode: 'disabled' });
      await request(app.getHttpServer()).post(API_ROUTES.DISPENSINGS.LOOKUP)
        .auth(pharmacistToken, { type: 'bearer' }).send({ number }).expect(HttpStatus.SERVICE_UNAVAILABLE);

      process.env.SATUSEHAT_PRESCRIPTIONS_MODE = 'fixture';
      await request(app.getHttpServer()).post(API_ROUTES.DISPENSINGS.LOOKUP)
        .auth(pharmacistToken, { type: 'bearer' }).send({ number: 'NOMOR-SALAH' }).expect(HttpStatus.NOT_FOUND);
    } finally {
      process.env.SATUSEHAT_PRESCRIPTIONS_MODE = 'fixture';
      if (previousUser === undefined) delete process.env.SATUSEHAT_ERESEP_USER;
      else process.env.SATUSEHAT_ERESEP_USER = previousUser;
      if (previousPassword === undefined) delete process.env.SATUSEHAT_ERESEP_PASSWORD;
      else process.env.SATUSEHAT_ERESEP_PASSWORD = previousPassword;
    }
  });
  it('reads a sandbox prescription and keeps it separate from local confirmation', async () => {
    const previousUser = process.env.SATUSEHAT_ERESEP_USER;
    const previousPassword = process.env.SATUSEHAT_ERESEP_PASSWORD;
    process.env.SATUSEHAT_PRESCRIPTIONS_MODE = 'sandbox';
    process.env.SATUSEHAT_ERESEP_USER = 'fixture-user';
    process.env.SATUSEHAT_ERESEP_PASSWORD = 'fixture-password';
    const now = Math.floor(Date.now() / 1000);
    const remote = jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ status: 200, data: { token: 'fixture-token', expired: now + 3600 } }))
      .mockResolvedValueOnce(Response.json({
        status: 200,
        data: {
          patient: { full_name: 'Pasien Sandbox', id: 'private-ihs-example' },
          healthcare: { name: 'Klinik Sandbox' },
          medicines: [{
            id: 'example-item', name: 'Produk contoh', code: '93000001',
            package_remain: 4, package_unit: 'TAB', has_redeemed: false,
          }],
        },
      }));

    try {
      const sandboxNumber = '241201-TEST';
      const result = await request(app.getHttpServer()).post(API_ROUTES.DISPENSINGS.LOOKUP)
        .auth(pharmacistToken, { type: 'bearer' }).send({ number: sandboxNumber }).expect(HttpStatus.OK);
      expect(remote.mock.calls.map(([url]) => url)).toEqual([
        'https://api-stg.dto.kemkes.go.id/eresep/v2/sign/in',
        'https://api-stg.dto.kemkes.go.id/eresep/v2/prescriptions/241201-TEST',
      ]);
      expect(result.body).toMatchObject({
        number: sandboxNumber, mode: 'sandbox', patientName: 'Pasien Sandbox', confirmedAt: null,
        items: [{ kfaCode: '93000001', quantity: 4, unit: 'TAB' }],
      });
      expect(JSON.stringify(result.body)).not.toContain('private-ihs-example');
      await request(app.getHttpServer()).post(API_ROUTES.DISPENSINGS.CONFIRM)
        .auth(pharmacistToken, { type: 'bearer' })
        .send({ number: sandboxNumber, patientConfirmed: true }).expect(HttpStatus.FORBIDDEN);
      expect(remote).toHaveBeenCalledTimes(2);

      remote.mockReset()
        .mockResolvedValueOnce(new Response(null, { status: HttpStatus.UNAUTHORIZED }))
        .mockResolvedValueOnce(Response.json({
          status: HttpStatus.OK,
          data: { token: 'refreshed-fixture-token', expired: now + 7200 },
        }))
        .mockResolvedValueOnce(Response.json({
          status: HttpStatus.OK,
          data: {
            patient: { full_name: 'Pasien Uji' },
            healthcare: { name: 'Klinik Uji' },
            medicines: [{ id: 'item-uji', name: '', code: null, package_remain: -1, has_redeemed: true }],
          },
        }));
      const refreshed = await request(app.getHttpServer()).post(API_ROUTES.DISPENSINGS.LOOKUP)
        .auth(pharmacistToken, { type: 'bearer' }).send({ number: '241201-REFRESH' }).expect(HttpStatus.OK);
      expect(remote).toHaveBeenCalledTimes(3);
      expect(refreshed.body.items).toMatchObject([{
        id: 'item-uji', name: 'Obat tanpa nama pada sumber resep', kfaCode: null, quantity: null, alreadyRedeemed: true,
      }]);

      remote.mockReset().mockResolvedValueOnce(Response.json({ status: HttpStatus.OK, data: { patient: null } }));
      await request(app.getHttpServer()).post(API_ROUTES.DISPENSINGS.LOOKUP)
        .auth(pharmacistToken, { type: 'bearer' }).send({ number: '241201-INCOMPLETE' }).expect(HttpStatus.BAD_GATEWAY);

      const lookupSandbox = (prescriptionNumber: string) => request(app.getHttpServer())
        .post(API_ROUTES.DISPENSINGS.LOOKUP)
        .auth(pharmacistToken, { type: 'bearer' }).send({ number: prescriptionNumber });
      remote.mockReset().mockResolvedValueOnce(new Response(null, { status: HttpStatus.NOT_FOUND }));
      await lookupSandbox('241201-MISSING').expect(HttpStatus.NOT_FOUND);

      remote.mockReset().mockResolvedValueOnce(Response.json({ status: HttpStatus.NOT_FOUND, data: {} }));
      await lookupSandbox('241201-ENVELOPE-MISSING').expect(HttpStatus.NOT_FOUND);

      remote.mockReset().mockResolvedValueOnce(Response.json({ status: HttpStatus.SERVICE_UNAVAILABLE, data: {} }));
      await lookupSandbox('241201-REMOTE-UNAVAILABLE').expect(HttpStatus.SERVICE_UNAVAILABLE);

      remote.mockReset().mockResolvedValueOnce(Response.json({
        status: HttpStatus.OK,
        data: { patient: { full_name: 'Pasien Uji' }, healthcare: { name: 'Klinik Uji' } },
      }));
      await lookupSandbox('241201-NO-MEDICINES').expect(HttpStatus.BAD_GATEWAY);

      remote.mockReset().mockResolvedValueOnce(Response.json({
        status: HttpStatus.OK,
        data: {
          patient: { full_name: 'Pasien Uji' }, healthcare: { name: 'Klinik Uji' },
          medicines: [{ id: 'item-tanpa-status', has_redeemed: 'unknown' }],
        },
      }));
      await lookupSandbox('241201-INVALID-ITEM').expect(HttpStatus.BAD_GATEWAY);
    } finally {
      remote.mockRestore();
      process.env.SATUSEHAT_PRESCRIPTIONS_MODE = 'fixture';
      if (previousUser === undefined) delete process.env.SATUSEHAT_ERESEP_USER;
      else process.env.SATUSEHAT_ERESEP_USER = previousUser;
      if (previousPassword === undefined) delete process.env.SATUSEHAT_ERESEP_PASSWORD;
      else process.env.SATUSEHAT_ERESEP_PASSWORD = previousPassword;
    }
  });

});
