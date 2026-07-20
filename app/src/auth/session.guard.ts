import { CanActivate, ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { AppProblem, PROBLEM_TYPES } from '../common/errors/problem';
import { SESSION_ABSOLUTE_MS } from './session.config';
import { PUBLIC_KEY } from './roles.decorator';
import type { AppSession } from './session.types';

/** Rolling idle window (D§7.3 / NFR-202). */
export const SESSION_IDLE_MS = 60 * 60 * 1000;

const destroySession = (session: AppSession): Promise<void> =>
  new Promise((resolve, reject) =>
    session.destroy((err) =>
      err ? reject(err instanceof Error ? err : new Error('destroy failed')) : resolve(),
    ),
  );

const unauthorized = (detail: string): AppProblem =>
  new AppProblem(PROBLEM_TYPES.UNAUTHORIZED, 'Not signed in', HttpStatus.UNAUTHORIZED, detail);

/**
 * Global authentication + timeout guard (P3-04, D§7.3 / NFR-202):
 * every non-@Public route requires a signed-in session; > 60 min since the
 * last request or > 12 h since login destroys the session and returns 401.
 * Within the window, lastActivityAt is refreshed (rolling). Role checks are
 * layered on top by RolesGuard (P3-07).
 */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const session = context.switchToHttp().getRequest<Request>().session;
    if (!session.userId || !session.loginAt || !session.lastActivityAt) {
      throw unauthorized('authentication required');
    }

    const now = Date.now();
    if (now - session.lastActivityAt > SESSION_IDLE_MS) {
      await destroySession(session);
      throw unauthorized('session expired after inactivity');
    }
    if (now - session.loginAt > SESSION_ABSOLUTE_MS) {
      await destroySession(session);
      throw unauthorized('session reached its maximum lifetime');
    }

    session.lastActivityAt = now;
    return true;
  }
}
