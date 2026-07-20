import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppProblem, PROBLEM_TYPES } from '../common/errors/problem';
import { SessionGuard, SESSION_IDLE_MS } from './session.guard';
import { SESSION_ABSOLUTE_MS } from './session.config';
import type { AppSession } from './session.types';

function makeContext(
  session: Partial<AppSession>,
  isPublic = false,
): { ctx: ExecutionContext; destroy: jest.Mock } {
  const destroy = jest.fn((cb: (err?: unknown) => void) => cb());
  Object.assign(session, { destroy });
  const ctx = {
    getHandler: () => (isPublic ? { public: true } : {}),
    getClass: () => ({}),
    switchToHttp: () => ({ getRequest: () => ({ session }) }),
  } as unknown as ExecutionContext;
  return { ctx, destroy };
}

function makeGuard(isPublic: boolean): SessionGuard {
  const reflector = {
    getAllAndOverride: jest.fn(() => isPublic),
  } as unknown as Reflector;
  return new SessionGuard(reflector);
}

const liveSession = (over: Partial<AppSession> = {}): Partial<AppSession> => ({
  userId: 'u1',
  role: 'VIEW_ONLY',
  loginAt: Date.now() - 1_000,
  lastActivityAt: Date.now() - 1_000,
  ...over,
});

describe('SessionGuard (P3-04, NFR-202 / D§7.3)', () => {
  it('lets @Public routes through without a session', async () => {
    await expect(makeGuard(true).canActivate(makeContext({}, true).ctx)).resolves.toBe(true);
  });

  it('401s when there is no signed-in session', async () => {
    const p = makeGuard(false).canActivate(makeContext({}).ctx);
    await expect(p).rejects.toBeInstanceOf(AppProblem);
    await expect(p).rejects.toMatchObject({ problemType: PROBLEM_TYPES.UNAUTHORIZED });
  });

  it('refreshes lastActivityAt inside the idle window (rolling)', async () => {
    const session = liveSession({ lastActivityAt: Date.now() - (SESSION_IDLE_MS - 60_000) });
    await expect(makeGuard(false).canActivate(makeContext(session).ctx)).resolves.toBe(true);
    expect(Date.now() - session.lastActivityAt!).toBeLessThan(1_000);
  });

  it('destroys the session and 401s past the idle limit', async () => {
    const session = liveSession({ lastActivityAt: Date.now() - (SESSION_IDLE_MS + 60_000) });
    const { ctx, destroy } = makeContext(session);
    await expect(makeGuard(false).canActivate(ctx)).rejects.toMatchObject({
      problemType: PROBLEM_TYPES.UNAUTHORIZED,
    });
    expect(destroy).toHaveBeenCalled();
  });

  it('destroys the session and 401s past the absolute limit even when active', async () => {
    const session = liveSession({ loginAt: Date.now() - (SESSION_ABSOLUTE_MS + 60_000) });
    const { ctx, destroy } = makeContext(session);
    await expect(makeGuard(false).canActivate(ctx)).rejects.toMatchObject({
      problemType: PROBLEM_TYPES.UNAUTHORIZED,
    });
    expect(destroy).toHaveBeenCalled();
  });
});
