import type { ExecutionContext } from '@nestjs/common';
import { AppProblem, PROBLEM_TYPES } from '../common/errors/problem';
import type { ConfigService } from '../config/config.service';
import { CsrfGuard } from './csrf.guard';

const ORIGIN = 'https://app.example.com';

function ctx(method: string, headers: Record<string, string | undefined>): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => ({ method, headers }) }),
  } as unknown as ExecutionContext;
}

const guard = new CsrfGuard({ appOrigin: ORIGIN } as ConfigService);
const XRW = { 'x-requested-with': 'XMLHttpRequest' };

function expectForbidden(call: () => boolean): void {
  try {
    call();
    fail('expected CsrfGuard to throw');
  } catch (err) {
    expect(err).toBeInstanceOf(AppProblem);
    expect((err as AppProblem).problemType).toBe(PROBLEM_TYPES.FORBIDDEN);
  }
}

describe('CsrfGuard (P3-06, D§7.4)', () => {
  it('lets safe methods through untouched', () => {
    expect(guard.canActivate(ctx('GET', {}))).toBe(true);
    expect(guard.canActivate(ctx('HEAD', {}))).toBe(true);
    expect(guard.canActivate(ctx('OPTIONS', {}))).toBe(true);
  });

  it('AC: a mutation without the custom header returns 403', () => {
    expectForbidden(() => guard.canActivate(ctx('POST', { origin: ORIGIN })));
  });

  it('AC: a cross-origin form POST is rejected (attacker Origin)', () => {
    expectForbidden(() =>
      guard.canActivate(ctx('POST', { origin: 'https://evil.example', ...XRW })),
    );
  });

  it('rejects a cross-origin Referer when Origin is absent', () => {
    expectForbidden(() =>
      guard.canActivate(ctx('POST', { referer: 'https://evil.example/form', ...XRW })),
    );
  });

  it('accepts a same-origin mutation with the custom header', () => {
    expect(guard.canActivate(ctx('POST', { origin: ORIGIN, ...XRW }))).toBe(true);
    expect(guard.canActivate(ctx('DELETE', { origin: ORIGIN, ...XRW }))).toBe(true);
  });

  it('accepts a same-origin Referer fallback (no Origin header)', () => {
    expect(guard.canActivate(ctx('POST', { referer: `${ORIGIN}/assets/new`, ...XRW }))).toBe(true);
  });

  it('a referer that merely starts with the origin string but is a different host fails', () => {
    expectForbidden(() =>
      guard.canActivate(ctx('POST', { referer: `${ORIGIN}.evil.example/x`, ...XRW })),
    );
  });
});
