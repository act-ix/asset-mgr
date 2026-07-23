/**
 * Setup-mode enforcement (P8-09, FR-183 #1, D§13a): while setup mode is
 * active, every non-exempt API route is refused with a `setup/incomplete`
 * problem — the SPA router reads the same signal from `GET /setup/status`
 * and redirects to the wizard. Exempt: health endpoints, authentication
 * (needed for the in-wizard sign-in), and the setup API itself. Static
 * assets bypass this guard entirely (ServeStatic handles them before Nest
 * routing).
 */
import { CanActivate, ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { AppProblem, PROBLEM_TYPES } from '../common/errors/problem';
import { SetupService } from './setup.service';

const EXEMPT_PREFIXES = ['/healthz', '/readyz', '/api/v1/auth/', '/api/v1/setup/'];

@Injectable()
export class SetupModeGuard implements CanActivate {
  constructor(private readonly setup: SetupService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const req = context.switchToHttp().getRequest<Request>();
    const path = req.path;
    if (!path.startsWith('/api/')) return true; // SPA/static routes
    if (EXEMPT_PREFIXES.some((prefix) => path.startsWith(prefix))) return true;
    if (!(await this.setup.isSetupMode())) return true;
    throw new AppProblem(
      PROBLEM_TYPES.SETUP_INCOMPLETE,
      'Setup is not complete',
      HttpStatus.SERVICE_UNAVAILABLE,
      'The application is in first-run setup mode. Complete the setup wizard first.',
    );
  }
}
