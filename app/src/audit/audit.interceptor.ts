import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import type { Request } from 'express';
import { Observable } from 'rxjs';
import '../auth/session.types';
import { auditContext } from './audit-context';

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Binds actor + source IP into the audit ALS context on mutating requests
 * (P3-08, NFR-206, D§4.2). The audit rows themselves are written by
 * AuditService inside each mutation's transaction. The subscription is
 * wrapped in `run()` because Nest invokes the route handler lazily on
 * subscribe — wrapping only `next.handle()` would drop the context.
 */
@Injectable()
export class AuditInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<Request>();
    if (!MUTATING.has(req.method)) return next.handle();

    return new Observable((subscriber) => {
      auditContext.run({ actorId: req.session?.userId, sourceIp: req.ip }, () => {
        next.handle().subscribe(subscriber);
      });
    });
  }
}
