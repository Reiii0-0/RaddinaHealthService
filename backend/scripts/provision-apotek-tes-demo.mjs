import { randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const backendDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const frontendDir = resolve(backendDir, '../frontend');
const backendEnvPath = resolve(backendDir, '.env.apotek-tes.local');
const credentialsPath = resolve(backendDir, '.apotek-tes.credentials.local');
const frontendEnvPath = resolve(frontendDir, '.env.development.local');

function applyEnvValues(content, values) {
  const pending = new Map(Object.entries(values));
  const lines = content.split(/\r?\n/).map((line) => {
    const key = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=/)?.[1];
    if (!key || !pending.has(key)) return line;
    const value = pending.get(key);
    pending.delete(key);
    return `${key}=${JSON.stringify(value)}`;
  });
  for (const [key, value] of pending) lines.push(`${key}=${JSON.stringify(value)}`);
  return `${lines.join('\n').replace(/\n+$/, '')}\n`;
}

const backendEnvText = await readFile(backendEnvPath, 'utf8');
const backendEnv = dotenv.parse(backendEnvText);
const credentials = JSON.parse(await readFile(credentialsPath, 'utf8'));
const databaseUrl = new URL(backendEnv.DATABASE_URL ?? 'postgresql://invalid');
if (!['localhost', '127.0.0.1', '::1'].includes(databaseUrl.hostname) || databaseUrl.pathname.slice(1) !== 'rhs_apotek_tes') {
  throw new Error('Provisioner demo berhenti karena database bukan rhs_apotek_tes pada loopback.');
}
if (!credentials.email || !credentials.password || credentials.password.length < 16) {
  throw new Error('Kredensial pemilik Apotek Tes tidak lengkap. Jalankan setup lokal terlebih dahulu.');
}

const demoPassword = credentials.demoPassword ?? randomBytes(30).toString('base64url');
const nextCredentials = { ...credentials, demoPassword };
const nextBackendEnv = { ...backendEnv, APOTEK_TES_DEMO_PASSWORD: demoPassword };
const frontendEnvValues = {
  VITE_APOTEK_TES_DEMO_OWNER_EMAIL: credentials.email,
  VITE_APOTEK_TES_DEMO_OWNER_PASSWORD: credentials.password,
  VITE_APOTEK_TES_DEMO_PHARMACIST_ACTIVE_EMAIL: 'apoteker.aktif@apotek-tes.local',
  VITE_APOTEK_TES_DEMO_PHARMACIST_EXPIRED_EMAIL: 'apoteker.kedaluwarsa@apotek-tes.local',
  VITE_APOTEK_TES_DEMO_CASHIER_EMAIL: 'kasir@apotek-tes.local',
  VITE_APOTEK_TES_DEMO_PASSWORD: demoPassword,
};

await writeFile(credentialsPath, `${JSON.stringify(nextCredentials, null, 2)}\n`, { mode: 0o600 });
await writeFile(backendEnvPath, applyEnvValues(backendEnvText, { APOTEK_TES_DEMO_PASSWORD: demoPassword }), { mode: 0o600 });
let frontendEnvText = '';
try {
  frontendEnvText = await readFile(frontendEnvPath, 'utf8');
} catch (error) {
  if (error?.code !== 'ENOENT') throw error;
}
await writeFile(frontendEnvPath, applyEnvValues(frontendEnvText, frontendEnvValues), { mode: 0o600 });

const result = spawnSync('pnpm', ['exec', 'tsx', 'scripts/provision-apotek-tes.ts'], {
  cwd: backendDir,
  env: {
    ...process.env,
    ...nextBackendEnv,
    APOTEK_TES_EMAIL: credentials.email,
    APOTEK_TES_PASSWORD: credentials.password,
    APOTEK_TES_DEMO_PASSWORD: demoPassword,
  },
  stdio: 'inherit',
});
if (result.error) throw result.error;
if (result.status !== 0) throw new Error(`Provisioner akun demo lokal gagal dengan kode ${result.status ?? 'tidak diketahui'}.`);
console.log('Kredensial empat peran demo disimpan pada berkas lokal yang diabaikan Git.');
