import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable } from 'rxjs';
import { outletContext } from '../db/outlet-context';

@Injectable()
export class OutletInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = context.switchToHttp();
    const { activeOutletId } = http.getRequest<{ activeOutletId?: string }>();
    if (!activeOutletId) return next.handle();
    http.getResponse<{ setHeader(name: string, value: string): void }>().setHeader('Cache-Control', 'private, no-store');
    return new Observable(subscriber =>
      outletContext.run(activeOutletId, () => next.handle().subscribe(subscriber)),
    );
  }
}
