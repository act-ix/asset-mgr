import {
  CallHandler,
  ExecutionContext,
  HttpException,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { Request, Response } from 'express';
import { logger } from '../logging/logger';
import { emitRequestMetric } from './emf';

const SLOW_REQUEST_MS = 1000; // NFR-226: warn on requests over 1 s

/**
 * Logs latency/status/route template for every request, emits EMF metrics
 * per route group, and warns on slow requests (NFR-225/226, D§4.2).
 */
@Injectable()
export class LatencyInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const started = process.hrtime.bigint();
    const http = context.switchToHttp();
    const req = http.getRequest<Request>();
    const route = (req.route as { path?: string } | undefined)?.path ?? req.path;
    const routeGroup = route.split('/').filter(Boolean).slice(0, 3).join('/') || 'root';

    const finish = (status: number): void => {
      const ms = Number(process.hrtime.bigint() - started) / 1e6;
      const line = { method: req.method, route, status, ms: Math.round(ms * 100) / 100 };
      if (ms > SLOW_REQUEST_MS) {
        logger.warn(line, 'slow_request');
      } else {
        logger.info(line, 'request');
      }
      emitRequestMetric(routeGroup, ms, status);
    };

    return next.handle().pipe(
      tap({
        next: () => finish(http.getResponse<Response>().statusCode),
        error: (err: unknown) => finish(err instanceof HttpException ? err.getStatus() : 500),
      }),
    );
  }
}
