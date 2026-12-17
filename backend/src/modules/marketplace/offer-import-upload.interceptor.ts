import {
  BadRequestException,
  CallHandler,
  ExecutionContext,
  NestInterceptor,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import multer, { memoryStorage, MulterError } from 'multer';
import { Request, Response } from 'express';
import { from, mergeMap, Observable } from 'rxjs';
import { MAX_OFFER_CSV_BYTES } from './offer-csv-parser';

export class OfferImportUploadInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<Request>();
    const response = context.switchToHttp().getResponse<Response>();

    if (!request.is('multipart/form-data')) {
      throw new UnsupportedMediaTypeException({
        errorCode: 'UNSUPPORTED_MEDIA_TYPE',
        message: 'Unggahan penawaran membutuhkan multipart/form-data. Pilih file CSV dan kirim ulang dari formulir impor.',
      });
    }

    const upload = multer({
      storage: memoryStorage(),
      limits: { fileSize: MAX_OFFER_CSV_BYTES, files: 1, fields: 1, fieldSize: 64 },
    }).single('file');

    const parsed = new Promise<void>((resolve, reject) => {
      upload(request, response, (error: unknown) => {
        if (!error) {
          resolve();
          return;
        }
        if (error instanceof MulterError && error.code === 'LIMIT_FILE_SIZE') {
          reject(new PayloadTooLargeException({
            errorCode: 'PAYLOAD_TOO_LARGE',
            message: 'File CSV melebihi 1 MiB (1.048.576 byte). Pilih file yang lebih kecil lalu unggah ulang.',
          }));
          return;
        }
        const reason = error instanceof MulterError ? error.code : 'MULTIPART_INVALID';
        reject(new BadRequestException({
          errorCode: 'BAD_REQUEST',
          message: `Form unggahan ditolak (${reason}). Kirim tepat satu field supplierId dan satu file pada field file lalu coba lagi.`,
        }));
      });
    });

    return from(parsed).pipe(mergeMap(() => next.handle()));
  }
}
