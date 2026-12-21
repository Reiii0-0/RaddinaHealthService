import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const backendDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const envFile = resolve(backendDir, '.env.apotek-tes.local');
const values = dotenv.parse(await readFile(envFile));
const databaseUrl = new URL(values.DATABASE_URL ?? 'postgresql://invalid');
if (!['localhost', '127.0.0.1', '::1'].includes(databaseUrl.hostname) || databaseUrl.pathname.slice(1) !== 'rhs_apotek_tes') {
  throw new Error('Server lokal ditolak karena database bukan rhs_apotek_tes pada loopback.');
}
const child = spawn('pnpm', ['exec', 'nest', 'start', '--watch'], {
  cwd: backendDir,
  env: { ...process.env, ...values },
  stdio: 'inherit',
});
child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exitCode = code ?? 1;
});
