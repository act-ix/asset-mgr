import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppProblem, PROBLEM_TYPES } from '../common/errors/problem';
import type { Role } from './roles.decorator';
import { RolesGuard } from './roles.guard';

function makeGuard(meta: { public?: boolean; roles?: Role[] }): RolesGuard {
  const reflector = {
    getAllAndOverride: jest.fn((key: string) => (key === 'isPublic' ? meta.public : meta.roles)),
  } as unknown as Reflector;
  return new RolesGuard(reflector);
}

function ctx(role?: string): ExecutionContext {
  return {
    getHandler: () => ({}),
    getClass: () => ({}),
    switchToHttp: () => ({ getRequest: () => ({ session: { role } }) }),
  } as unknown as ExecutionContext;
}

function expectForbidden(call: () => boolean): void {
  try {
    call();
    fail('expected RolesGuard to throw');
  } catch (err) {
    expect(err).toBeInstanceOf(AppProblem);
    expect((err as AppProblem).problemType).toBe(PROBLEM_TYPES.FORBIDDEN);
  }
}

/** Representative route matrix per FR-165: reads (all roles), asset
 *  mutations (HR + App Admin), settings (App Admin only). */
describe('RolesGuard (P3-07, FR-165/166, D§8)', () => {
  const matrix: {
    route: string;
    allowed: Role[];
    expectations: [Role, boolean][];
  }[] = [
    {
      route: 'GET /assets (view)',
      allowed: ['VIEW_ONLY', 'HR_ADMIN', 'APP_ADMIN'],
      expectations: [
        ['VIEW_ONLY', true],
        ['HR_ADMIN', true],
        ['APP_ADMIN', true],
      ],
    },
    {
      route: 'POST /assets (create/edit, assign, decommission, ack notifications)',
      allowed: ['HR_ADMIN', 'APP_ADMIN'],
      expectations: [
        ['VIEW_ONLY', false],
        ['HR_ADMIN', true],
        ['APP_ADMIN', true],
      ],
    },
    {
      route: 'PATCH /settings (System Settings, role management)',
      allowed: ['APP_ADMIN'],
      expectations: [
        ['VIEW_ONLY', false],
        ['HR_ADMIN', false],
        ['APP_ADMIN', true],
      ],
    },
  ];

  for (const { route, allowed, expectations } of matrix) {
    for (const [role, ok] of expectations) {
      it(`${route}: ${role} ${ok ? 'allowed' : '403'}`, () => {
        const guard = makeGuard({ roles: allowed });
        if (ok) {
          expect(guard.canActivate(ctx(role))).toBe(true);
        } else {
          expectForbidden(() => guard.canActivate(ctx(role)));
        }
      });
    }
  }

  it('@Public routes bypass role checks', () => {
    expect(makeGuard({ public: true }).canActivate(ctx(undefined))).toBe(true);
  });

  it('deny-by-default: a route with no @Roles metadata is refused at runtime', () => {
    expectForbidden(() => makeGuard({}).canActivate(ctx('APP_ADMIN')));
  });

  it('a session with no role is refused', () => {
    expectForbidden(() =>
      makeGuard({ roles: ['VIEW_ONLY', 'HR_ADMIN', 'APP_ADMIN'] }).canActivate(ctx(undefined)),
    );
  });
});
