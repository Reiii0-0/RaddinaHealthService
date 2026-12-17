import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { join, resolve } from 'path';
import { mkdirSync } from 'fs';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { bootstrapInitialOwner } from './db/bootstrap-owner';

export function configuredCorsOrigins(): string[] {
  const allowedOrigins = (process.env.CORS_ORIGINS ?? 'http://localhost:5173,http://127.0.0.1:5173')
    .split(',').map((origin) => origin.trim()).filter(Boolean);
  if (process.env.NODE_ENV === 'production') {
    const validOrigin = (origin: string) => {
      try {
        const url = new URL(origin);
        return url.protocol === 'https:' && url.origin === origin && !url.username && !url.password;
      } catch { return false; }
    };
    if (!process.env.CORS_ORIGINS || !allowedOrigins.length || !allowedOrigins.every(validOrigin)) {
      throw new Error('CORS_ORIGINS produksi wajib berisi origin HTTPS tertentu.');
    }
  }
  return allowedOrigins;
}

export async function configureApp(app: NestExpressApplication) {
  const allowedOrigins = configuredCorsOrigins();
  const uploadsRoot = resolve(process.env.UPLOAD_DIR || join(process.cwd(), 'uploads'));
  const medicinesUploadDir = join(uploadsRoot, 'medicines');
  mkdirSync(medicinesUploadDir, { recursive: true });
  mkdirSync(join(uploadsRoot, 'invoices'), { recursive: true });

  app.enableCors({
    origin: allowedOrigins,
    credentials: false,
  });

  app.useGlobalFilters(new AllExceptionsFilter());

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );

  // Expose only public medicine photos statically; invoice scans are served via RBAC controller.
  app.useStaticAssets(medicinesUploadDir, {
    prefix: '/uploads/medicines/',
    setHeaders: (res) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
    },
  });

  return app;
}

async function bootstrap() {
  if (process.env.BOOTSTRAP_OWNER_EMAIL && process.env.BOOTSTRAP_OWNER_PASSWORD) {
    const result = await bootstrapInitialOwner();
    if (result.created) {
      console.log(`Akun OWNER awal berhasil diinisialisasi untuk ${result.email}.`);
    }
  }

  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  await configureApp(app);
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST;
  if (host) await app.listen(port, host);
  else await app.listen(port);
  console.log(`Raddina Health Service Backend berjalan di http://${host || 'localhost'}:${port}`);
}

if (require.main === module) {
  bootstrap();
}
