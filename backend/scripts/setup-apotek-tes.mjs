import { randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import pg from 'pg';

const { Client } = pg;
const backendDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const baseValues = dotenv.parse(await readFile(resolve(backendDir, '.env')));
const baseUrl = new URL(baseValues.DATABASE_URL);
if (!['localhost', '127.0.0.1', '::1'].includes(baseUrl.hostname) || baseUrl.pathname.slice(1) !== 'raddina_health_db') {
  throw new Error('Setup dibatasi pada PostgreSQL lokal yang dikonfigurasi di backend/.env. Periksa host dan database sumber.');
}

const targetName = 'rhs_apotek_tes';
const adminUrl = new URL(baseUrl);
adminUrl.pathname = '/postgres';
const admin = new Client({ connectionString: adminUrl.href });
await admin.connect();
try {
  const existing = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [targetName]);
  if (existing.rowCount) throw new Error('Database rhs_apotek_tes sudah ada. Setup awal berhenti untuk menjaga isi database yang ada.');
  await admin.query(`CREATE DATABASE ${targetName} TEMPLATE template0 ENCODING 'UTF8'`);
} finally {
  await admin.end();
}

const targetUrl = new URL(baseUrl);
targetUrl.pathname = `/${targetName}`;
const email = 'apotek.tes@rhs.local';
const password = randomBytes(30).toString('base64url');
const localEnv = {
  ...baseValues,
  DATABASE_URL: targetUrl.href,
  PORT: '3000',
  NODE_ENV: 'development',
  PUBLIC_REGISTRATION_MODE: 'owner_managed',
};
await writeFile(resolve(backendDir, '.env.apotek-tes.local'), `${Object.entries(localEnv).map(([key, value]) => `${key}=${JSON.stringify(value)}`).join('\n')}\n`, { mode: 0o600 });
await writeFile(resolve(backendDir, '.apotek-tes.credentials.local'), `${JSON.stringify({ email, password }, null, 2)}\n`, { mode: 0o600 });

function run(command, args, env) {
  const result = spawnSync(command, args, { cwd: backendDir, env, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} ${args[0]} gagal dengan kode ${result.status ?? 'tidak diketahui'}. Database khusus tetap terpisah; jangan jalankan seed umum.`);
}

const env = { ...process.env, ...localEnv, APOTEK_TES_EMAIL: email, APOTEK_TES_PASSWORD: password };
run('pnpm', ['exec', 'drizzle-kit', 'push', '--force'], env);
run('node', ['scripts/provision-apotek-tes-demo.mjs'], env);
console.log('Setup selesai pada database lokal rhs_apotek_tes. Kredensial ada pada backend/.apotek-tes.credentials.local.');
console.log('Jalankan pnpm --filter backend dev:apotek-tes untuk membuka RHS terhadap Apotek Tes.');
