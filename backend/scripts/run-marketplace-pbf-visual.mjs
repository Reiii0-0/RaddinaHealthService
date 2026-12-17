import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { existsSync, readFileSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'dotenv';
import pg from 'pg';

const { Client } = pg;
const backendDir = dirname(fileURLToPath(import.meta.url)).replace(/\/scripts$/u, '');
const repositoryRoot = resolve(backendDir, '..');
const frontendDir = join(repositoryRoot, 'frontend');
const envPath = process.env.RHS_LOCAL_ENV_FILE || join(backendDir, '.env');
if (!existsSync(envPath)) throw new Error('Atur RHS_LOCAL_ENV_FILE ke berkas env lokal yang berisi DATABASE_URL.');

const localConfig = parse(readFileSync(envPath));
if (!localConfig.DATABASE_URL) throw new Error('Env file lokal tidak memiliki DATABASE_URL.');
const sourceUrl = new URL(localConfig.DATABASE_URL);
const loopbackHosts = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
if (!['postgres:', 'postgresql:'].includes(sourceUrl.protocol) || sourceUrl.search || sourceUrl.hash ||
    !loopbackHosts.has(sourceUrl.hostname) || sourceUrl.port !== '5432' || sourceUrl.pathname !== '/raddina_health_db') {
  throw new Error('Runner ditolak. DATABASE_URL harus menunjuk PostgreSQL lokal port 5432 database /raddina_health_db.');
}

const databaseName = `rhs_test_pr06_visual_${Date.now()}_${randomBytes(4).toString('hex')}`;
const testUrl = new URL(sourceUrl);
testUrl.pathname = `/${databaseName}`;
const adminUrl = new URL(sourceUrl);
adminUrl.pathname = '/postgres';
const uploadDir = await mkdtemp(join(tmpdir(), 'rhs-pr06-uploads-'));
const screenshotDir = await mkdtemp(join(tmpdir(), 'rhs-pr06-screenshots-'));
const evidenceDir = resolve(repositoryRoot, 'docs/marketplace-pbf/evidence/pr06');
const screenshotNames = [
  '00-impor-csv-mapping.png', '01-marketplace-offers.png', '02-review-60-40.png', '03-pesanan-terbaru.png',
  '04-terima-45-sisa-15-40.png', '05-terima-faktur-lengkap-a60.png', '06-pesanan-lengkap-a60-b40.png',
  '07-kasir-keranjang.png', '08-struk-kasir.png', '09-kartu-stok-setelah-jual.png',
];
const obsoleteScreenshotNames = [
  '05-terima-lengkap-a60.png', '06-kasir-keranjang.png', '07-struk-kasir.png', '08-kartu-stok-setelah-jual.png',
];
const admin = new Client({ connectionString: adminUrl.toString() });
const smtpServer = createLocalSmtpSink();
const services = [];
let databaseCreated = false;
let shuttingDown = false;

async function freeLoopbackPort() {
  const server = createServer();
  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(0, '127.0.0.1', resolveListen);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Tidak dapat memilih port loopback.');
  const port = address.port;
  await new Promise((resolveClose) => server.close(resolveClose));
  return port;
}

function spawnCommand(command, args, options = {}) {
  const child = spawn(command, args, {
    cwd: repositoryRoot,
    env: appEnv,
    stdio: 'inherit',
    ...options,
  });
  child.once('error', (error) => console.error(`${command} gagal dijalankan: ${error.message}`));
  return child;
}

function runOnce(command, args, options = {}) {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawnCommand(command, args, options);
    child.once('error', rejectRun);
    child.once('exit', (code, signal) => {
      if (code === 0) resolveRun();
      else rejectRun(new Error(`${command} selesai dengan ${signal || code}.`));
    });
  });
}

function startService(command, args, options = {}) {
  const child = spawnCommand(command, args, { detached: true, ...options });
  services.push(child);
  return child;
}

async function waitFor(url, label) {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.status < 500) return;
    } catch {
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 300));
      continue;
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 300));
  }
  throw new Error(`${label} tidak merespons di localhost dalam 90 detik.`);
}

function createLocalSmtpSink() {
  let server;
  return {
    async start() {
      server = createServer((socket) => {
        let buffer = '';
        let readingMessage = false;
        socket.write('220 rhs-local-test.invalid ESMTP\r\n');
        socket.on('data', (chunk) => {
          buffer += chunk.toString('utf8');
          let lineEnd = buffer.indexOf('\r\n');
          while (lineEnd >= 0) {
            const line = buffer.slice(0, lineEnd);
            buffer = buffer.slice(lineEnd + 2);
            if (readingMessage) {
              if (line === '.') {
                readingMessage = false;
                socket.write('250 2.0.0 accepted by local test sink\r\n');
              }
            } else if (/^EHLO\b|^HELO\b/iu.test(line)) {
              socket.write('250-rhs-local-test.invalid\r\n250 PIPELINING\r\n');
            } else if (/^MAIL FROM:|^RCPT TO:|^RSET\b/iu.test(line)) {
              socket.write('250 2.1.0 accepted\r\n');
            } else if (/^DATA\b/iu.test(line)) {
              readingMessage = true;
              socket.write('354 end with <CRLF>.<CRLF>\r\n');
            } else if (/^QUIT\b/iu.test(line)) {
              socket.write('221 2.0.0 closing connection\r\n');
              socket.end();
            } else if (/^NOOP\b/iu.test(line)) {
              socket.write('250 2.0.0 ok\r\n');
            } else {
              socket.write('250 2.0.0 accepted\r\n');
            }
            lineEnd = buffer.indexOf('\r\n');
          }
        });
      });
      await new Promise((resolveListen, rejectListen) => {
        server.once('error', rejectListen);
        server.listen(0, '127.0.0.1', resolveListen);
      });
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('SMTP lokal gagal memilih port.');
      return address.port;
    },
    async close() {
      if (server?.listening) await new Promise((resolveClose) => server.close(resolveClose));
    },
  };
}

async function cleanup() {
  if (shuttingDown) return;
  shuttingDown = true;
  await Promise.all(services.map((child) => new Promise((resolveExit) => {
    if (child.exitCode !== null || !child.pid) return resolveExit();
    try { process.kill(-child.pid, 'SIGTERM'); } catch { child.kill('SIGTERM'); }
    const timeout = setTimeout(() => {
      try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
    }, 5_000);
    child.once('exit', () => { clearTimeout(timeout); resolveExit(); });
  })));
  await smtpServer.close();
  try {
    if (databaseCreated) await admin.query(`DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`);
  } finally {
    await admin.end().catch(() => {});
    await rm(uploadDir, { recursive: true, force: true });
    await rm(screenshotDir, { recursive: true, force: true });
    console.log(`Database ${databaseName}, server lokal, dan upload sementara sudah dibersihkan.`);
  }
}

process.once('SIGINT', () => { void cleanup().finally(() => process.exit(130)); });
process.once('SIGTERM', () => { void cleanup().finally(() => process.exit(143)); });

const backendPort = await freeLoopbackPort();
const frontendPort = await freeLoopbackPort();
const smtpPort = await smtpServer.start();
const appEnv = {
  ...process.env,
  ...localConfig,
  DATABASE_URL: testUrl.toString(),
  NODE_ENV: 'development',
  PORT: String(backendPort),
  HOST: '127.0.0.1',
  UPLOAD_DIR: uploadDir,
  SMTP_HOST: '127.0.0.1',
  SMTP_PORT: String(smtpPort),
  SMTP_SECURE: 'false',
  SMTP_USER: '',
  SMTP_PASS: '',
  SMTP_FROM: 'RHS Local Test <noreply@rhs-local-test.invalid>',
  API_PROXY_TARGET: `http://127.0.0.1:${backendPort}`,
  CORS_ORIGINS: `http://127.0.0.1:${frontendPort}`,
  RHS_BASE_URL: `http://127.0.0.1:${frontendPort}`,
  RHS_SCREENSHOT_DIR: screenshotDir,
  RHS_BRAVE_PATH: process.env.RHS_BRAVE_PATH || '/usr/bin/brave',
  RHS_DISPOSABLE_DATABASE: '1',
  RHS_LOCAL_MAIL_SINK: '1',
};

try {
  await admin.connect();
  await admin.query(`CREATE DATABASE "${databaseName}"`);
  databaseCreated = true;
  console.log(`Database sementara lokal: ${databaseName}`);
  await runOnce('pnpm', ['--filter', 'backend', 'exec', 'drizzle-kit', 'push', '--force']);
  await runOnce('pnpm', ['--filter', 'backend', 'db:seed']);
  startService(process.execPath, [join(backendDir, 'node_modules/@nestjs/cli/bin/nest.js'), 'start', '--watch'], { cwd: backendDir });
  startService(process.execPath, [join(frontendDir, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(frontendPort), '--strictPort'], { cwd: frontendDir });
  await waitFor(`http://127.0.0.1:${backendPort}/api/v1/health`, 'Backend');
  await waitFor(`http://127.0.0.1:${frontendPort}/`, 'Frontend');
  console.log(`Aplikasi uji tersedia hanya di ${appEnv.RHS_BASE_URL}; email diterima sink lokal.`);
  await runOnce(process.execPath, [join(repositoryRoot, 'frontend/e2e/marketplace-pbf-flow.cjs')]);
  const missingScreenshots = screenshotNames.filter((filename) => !existsSync(join(screenshotDir, filename)));
  if (missingScreenshots.length > 0) throw new Error(`Screenshot hasil alur tidak lengkap: ${missingScreenshots.join(', ')}.`);
  await mkdir(evidenceDir, { recursive: true });
  await Promise.all(screenshotNames.map((filename) => copyFile(join(screenshotDir, filename), join(evidenceDir, filename))));
  await Promise.all(obsoleteScreenshotNames.map((filename) => rm(join(evidenceDir, filename), { force: true })));
  console.log(`Bukti Brave headless tersimpan: ${evidenceDir} (${screenshotNames.length} gambar).`);
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Alur visual lokal gagal.');
  process.exitCode = 1;
} finally {
  await cleanup();
}
