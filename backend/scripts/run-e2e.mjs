import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { config } from 'dotenv';
import pg from 'pg';

config();
const adminUrl = process.env.TEST_ADMIN_DATABASE_URL || process.env.DATABASE_URL;
if (!adminUrl) throw new Error('Isi TEST_ADMIN_DATABASE_URL atau DATABASE_URL lokal dengan hak CREATE DATABASE.');
const databaseName = `rhs_test_${Date.now()}_${randomBytes(4).toString('hex')}`;
const testUrl = new URL(adminUrl);
testUrl.pathname = `/${databaseName}`;
const uploadDir = await mkdtemp(join(tmpdir(), 'rhs-test-'));
const admin = new pg.Client({ connectionString: adminUrl });
const env = { ...process.env, DATABASE_URL: testUrl.toString(), NODE_ENV: 'test', UPLOAD_DIR: uploadDir };
let created = false;
let activeChild;
let interrupted = false;
const stop = () => { interrupted = true; activeChild?.kill('SIGTERM'); };
process.once('SIGINT', stop);
process.once('SIGTERM', stop);

function run(args) {
  if (interrupted) return Promise.reject(new Error('Pengujian dibatalkan.'));
  return new Promise((resolve, reject) => {
    activeChild = spawn('pnpm', ['exec', ...args], { env, stdio: 'inherit' });
    activeChild.once('error', reject);
    activeChild.once('exit', (code, signal) => {
      activeChild = undefined;
      if (code === 0) resolve();
      else reject(new Error(`Perintah ${args[0]} berhenti (${signal || code}).`));
    });
  });
}

try {
  await admin.connect();
  await admin.query(`CREATE DATABASE "${databaseName}"`);
  created = true;
  console.log(`Database pengujian terisolasi: ${databaseName}`);
  await run(['drizzle-kit', 'push', '--force']);
  await run(['jest', '--config', './test/jest-e2e.json', '--runInBand', ...process.argv.slice(2)]);
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Pengujian gagal.');
  process.exitCode = interrupted ? 130 : 1;
} finally {
  try {
    if (created) await admin.query(`DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`);
  } catch {
    console.error(`Pembersihan database ${databaseName} gagal. Hapus database pengujian ini secara manual.`);
    process.exitCode = 1;
  } finally {
    const cleanup = await Promise.allSettled([admin.end(), rm(uploadDir, { recursive: true, force: true })]);
    if (cleanup.some((result) => result.status === 'rejected')) {
      console.error(`Pembersihan koneksi atau direktori pengujian ${uploadDir} belum selesai.`);
      process.exitCode = 1;
    }
  }
  if (!process.exitCode) console.log('Database dan unggahan sementara pengujian telah dibersihkan.');
}
