import { CanActivate, ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { AppProblem, PROBLEM_TYPES } from '../common/errors/problem';
import { ConfigService } from '../config/config.service';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

const forbidden = (detail: string): AppProblem =>
  new AppProblem(PROBLEM_TYPES.FORBIDDEN, 'Request blocked', HttpStatus.FORBIDDEN, detail);

/**
 * CSRF defense in depth on all state-changing requests (P3-06, D§7.4),
 * layered on the SameSite=Lax cookie:
 *  - Origin (or Referer, when Origin is absent) must match the configured
 *    application origin — a cross-origin form POST always carries the
 *    attacker's Origin and is rejected.
 *  - The SPA's custom `X-Requested-With: XMLHttpRequest` header is required —
 *    cross-origin forms cannot set custom headers without a CORS preflight,
 *    and CORS stays disabled entirely (same-origin SPA).
 * Applies to every mutation, including @Public ones (client-error intake).
 */
@Injectable()
export class CsrfGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    if (SAFE_METHODS.has(req.method)) return true;

    const expected = this.config.appOrigin;
    const origin = req.headers.origin;
    const referer = req.headers.referer;

    if (origin !== undefined && origin !== expected) {
      throw forbidden('cross-origin request');
    }
    if (origin === undefined && referer !== undefined) {
      if (referer !== expected && !referer.startsWith(`${expected}/`)) {
        throw forbidden('cross-origin request');
      }
    }
    if (req.headers['x-requested-with'] !== 'XMLHttpRequest') {
      throw forbidden('missing required request header');
    }
    return true;
  }
}
