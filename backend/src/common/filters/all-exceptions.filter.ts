import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { MulterError } from 'multer';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();
    const path = request.originalUrl || request.url || '/';
    const timestamp = new Date().toISOString();

    if (this.isMulterError(exception)) {
      if (exception.code === 'LIMIT_FILE_SIZE') {
        response.status(HttpStatus.PAYLOAD_TOO_LARGE).json({
          statusCode: HttpStatus.PAYLOAD_TOO_LARGE,
          errorCode: 'PAYLOAD_TOO_LARGE',
          message:
            'Pengunggahan berkas ditolak. Ukuran berkas yang dikirim melebihi batas maksimum 5 MB (5.242.880 byte). Silakan kompres gambar atau dokumen PDF Anda hingga berukuran di bawah 5 MB lalu unggah kembali.',
          timestamp,
          path,
        });
        return;
      }

      response.status(HttpStatus.BAD_REQUEST).json({
        statusCode: HttpStatus.BAD_REQUEST,
        errorCode: 'FILE_UPLOAD_ERROR',
        message: `Pengunggahan berkas gagal diproses karena kendala format multipart (${exception.code}: ${exception.message}). Silakan periksa kembali field berkas pada formulir dan coba lagi.`,
        timestamp,
        path,
      });
      return;
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const rawResponse = exception.getResponse();

      let message = exception.message;
      let errorCode = this.mapStatusToErrorCode(status);

      let details: unknown = undefined;

      if (typeof rawResponse === 'string') {
        message = rawResponse;
      } else if (typeof rawResponse === 'object' && rawResponse !== null) {
        const resObj = rawResponse as Record<string, unknown>;
        if (Array.isArray(resObj.message)) {
          message = resObj.message.join(' ');
        } else if (typeof resObj.message === 'string') {
          message = resObj.message;
        }
        if (typeof resObj.errorCode === 'string') {
          errorCode = resObj.errorCode;
        } else if (typeof resObj.code === 'string') {
          errorCode = resObj.code;
        }
        if (resObj.details !== undefined) {
          details = resObj.details;
        }
      }

      response.status(status).json({
        statusCode: status,
        errorCode,
        message,
        ...(details !== undefined ? { details } : {}),
        timestamp,
        path,
      });
      return;
    }

    if (this.postgresErrorCode(exception) === '23505') {
      response.status(HttpStatus.CONFLICT).json({
        statusCode: HttpStatus.CONFLICT,
        errorCode: 'CONFLICT',
        message: 'Penyimpanan dibatalkan karena data unik sudah tercatat. Muat ulang daftar dan periksa nomor atau kode sebelum mencoba kembali.',
        timestamp,
        path,
      });
      return;
    }
    const errorName = exception instanceof Error ? exception.name.replace(/[^a-zA-Z0-9_]/g, '').slice(0, 64) : typeof exception;
    const safeFrames = exception instanceof Error ? exception.stack?.split('\n').filter((line) => /^\s+at /.test(line)).join('\n') : undefined;
    this.logger.error(`Unhandled ${errorName} on ${request.method} ${request.path}. Raw exception values omitted.`, safeFrames);
    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      errorCode: 'INTERNAL_SERVER_ERROR',
      message:
        'Permintaan gagal diproses karena kendala internal server (kode 500). Status transaksi belum dapat dipastikan. Periksa riwayat transaksi sebelum mengulangi pembayaran, atau hubungi administrator.',
      timestamp,
      path,
    });
  }

  private postgresErrorCode(exception: unknown): string | undefined {
    let current = exception;
    for (let depth = 0; depth < 3 && typeof current === 'object' && current !== null; depth++) {
      if ('code' in current && typeof current.code === 'string' && /^[0-9A-Z]{5}$/.test(current.code)) return current.code;
      current = 'cause' in current ? current.cause : undefined;
    }
    return undefined;
  }

  private isMulterError(err: unknown): err is MulterError {
    if (err instanceof MulterError) {
      return true;
    }
    if (typeof err === 'object' && err !== null) {
      const candidate = err as { name?: string; code?: string };
      return (
        candidate.name === 'MulterError' ||
        candidate.code === 'LIMIT_FILE_SIZE'
      );
    }
    return false;
  }

  private mapStatusToErrorCode(status: number): string {
    switch (status) {
      case HttpStatus.BAD_REQUEST:
        return 'BAD_REQUEST';
      case HttpStatus.UNAUTHORIZED:
        return 'UNAUTHORIZED';
      case HttpStatus.FORBIDDEN:
        return 'FORBIDDEN';
      case HttpStatus.NOT_FOUND:
        return 'NOT_FOUND';
      case HttpStatus.CONFLICT:
        return 'CONFLICT';
      case HttpStatus.PAYLOAD_TOO_LARGE:
        return 'PAYLOAD_TOO_LARGE';
      case HttpStatus.UNPROCESSABLE_ENTITY:
        return 'UNPROCESSABLE_ENTITY';
      case HttpStatus.TOO_MANY_REQUESTS:
        return 'TOO_MANY_REQUESTS';
      default:
        return `HTTP_${status}`;
    }
  }
}
