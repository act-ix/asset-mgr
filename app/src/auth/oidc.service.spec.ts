// openid-client v6 is ESM-only; every test here injects its own OidcLib fake,
// so keep Jest (CJS) from trying to parse the real module at all.
jest.mock('openid-client', () => ({}));

import type { Configuration } from 'openid-client';
import { AppProblem, PROBLEM_TYPES } from '../common/errors/problem';
import type { ConfigService } from '../config/config.service';
import type { UsersService } from '../users/users.service';
import type { IdpConfigService, ResolvedProvider } from './idp-config.service';
import { OidcService, OidcLib } from './oidc.service';
import type { AppSession } from './session.types';

type Claims = Record<string, unknown>;

/**
 * Models real express-session semantics: `regenerate()` does NOT reset the
 * object in place — it destroys the old session and installs a brand-new
 * session object on `req.session`. Code that keeps writing to the old
 * reference is writing to a detached session (the production P3-02 bug),
 * so assertions must read the live session via `liveSession()`.
 */
function fakeSession(): { session: AppSession; liveSession: () => AppSession } {
  const req: { session?: AppSession } = {};
  const make = (id: string): AppSession =>
    ({
      id,
      req,
      save: (cb: (err?: unknown) => void) => cb(),
      destroy: (cb: (err?: unknown) => void) => cb(),
      regenerate: (cb: (err?: unknown) => void) => {
        req.session = make(`regenerated-${Math.random()}`);
        cb();
      },
    }) as unknown as AppSession;
  req.session = make('sid-original');
  return { session: req.session, liveSession: () => req.session! };
}

function makeLib(claims: Claims | null): OidcLib {
  const grant = jest.fn(() => Promise.resolve({ claims: () => claims }));
  return {
    randomPKCECodeVerifier: () => 'verifier-1',
    calculatePKCECodeChallenge: () => Promise.resolve('challenge-1'),
    randomState: () => 'state-1',
    randomNonce: () => 'nonce-1',
    buildAuthorizationUrl: (_config, params) =>
      new URL(`https://idp.example/authorize?state=${params.state}`),
    authorizationCodeGrant: grant as unknown as OidcLib['authorizationCodeGrant'],
  };
}

const provider = (hd?: string): ResolvedProvider => ({
  idp: 'google',
  issuer: 'https://accounts.google.com',
  clientId: 'client-1',
  hd,
  configuration: {} as Configuration,
});

const msProvider = (tenantId = 'tenant-good'): ResolvedProvider => ({
  idp: 'microsoft',
  issuer: `https://login.microsoftonline.com/${tenantId}/v2.0`,
  clientId: 'client-ms',
  tenantId,
  configuration: {} as Configuration,
});

const googleClaims: Claims = {
  sub: 'google-sub-1',
  email: 'user@example.com',
  name: 'Example User',
  hd: 'example.com',
};

interface Harness {
  service: OidcService;
  upsert: jest.Mock;
}

function makeService(opts: {
  provider: ResolvedProvider | null;
  claims?: Claims | null;
  active?: boolean;
}): Harness {
  const idpConfig = {
    resolve: jest.fn(() => Promise.resolve(opts.provider)),
    invalidate: jest.fn(),
  } as unknown as IdpConfigService;
  const upsert = jest.fn(() =>
    Promise.resolve({
      id: 'user-1',
      email: 'user@example.com',
      displayName: 'Example User',
      role: 'VIEW_ONLY',
      active: opts.active ?? true,
    }),
  );
  const users = { upsertFromIdp: upsert } as unknown as UsersService;
  const config = { appOrigin: 'http://localhost:3000' } as ConfigService;
  const lib = makeLib(opts.claims === undefined ? googleClaims : opts.claims);
  // Validation-marker upsert (P8-10) is fire-and-forget for these flows.
  const prisma = {
    query: jest.fn(() => Promise.resolve({ rows: [], rowCount: 0 })),
  } as unknown as import('../prisma/prisma.service').PrismaService;
  return { service: new OidcService(idpConfig, users, config, prisma, lib), upsert };
}

const callbackUrl = (state: string): URL =>
  new URL(`http://localhost:3000/api/v1/auth/callback/google?code=abc&state=${state}`);

async function expectProblem(p: Promise<unknown>, type: string): Promise<void> {
  await expect(p).rejects.toBeInstanceOf(AppProblem);
  await expect(p).rejects.toMatchObject({ problemType: type });
}

describe('OidcService (P3-02, D§7.1 / FR-160/161)', () => {
  it('startLogin parks state/nonce/verifier in the pre-auth session slot', async () => {
    const { service } = makeService({ provider: provider() });
    const { session } = fakeSession();
    const url = await service.startLogin('google', session);

    expect(url.searchParams.get('state')).toBe('state-1');
    expect(session.preAuth).toMatchObject({
      idp: 'google',
      state: 'state-1',
      nonce: 'nonce-1',
      verifier: 'verifier-1',
    });
  });

  it('startLogin reports idp-not-configured when no provider is set up (boot-without-IdP)', async () => {
    const { service } = makeService({ provider: null });
    await expectProblem(
      service.startLogin('google', fakeSession().session),
      PROBLEM_TYPES.IDP_NOT_CONFIGURED,
    );
  });

  it('happy path: upserts on (idp, sub), regenerates the session, sets the payload', async () => {
    const { service, upsert } = makeService({ provider: provider() });
    const { session, liveSession } = fakeSession();
    await service.startLogin('google', session);
    await service.handleCallback('google', callbackUrl('state-1'), session);

    expect(upsert).toHaveBeenCalledWith(
      'google',
      'google-sub-1',
      'user@example.com',
      'Example User',
    );
    // The payload must land on the LIVE (regenerated) session — the one the
    // browser's new cookie points at — not the detached pre-login object.
    const live = liveSession();
    expect(live.id).toMatch(/^regenerated-/); // NFR-201
    expect(live.userId).toBe('user-1');
    expect(live.role).toBe('VIEW_ONLY'); // FR-161 default
    expect(live.loginAt).toBeGreaterThan(0);
    expect(live.preAuth).toBeUndefined();
  });

  it('AC: a replayed state is rejected — the pre-auth slot is single-use', async () => {
    const { service } = makeService({ provider: provider() });
    const { session, liveSession } = fakeSession();
    await service.startLogin('google', session);
    await service.handleCallback('google', callbackUrl('state-1'), session);

    await expectProblem(
      service.handleCallback('google', callbackUrl('state-1'), liveSession()),
      PROBLEM_TYPES.LOGIN_FAILED,
    );
  });

  it('rejects a state that does not match the parked one (and still consumes the slot)', async () => {
    const { service } = makeService({ provider: provider() });
    const { session } = fakeSession();
    await service.startLogin('google', session);

    await expectProblem(
      service.handleCallback('google', callbackUrl('forged-state'), session),
      PROBLEM_TYPES.LOGIN_FAILED,
    );
    expect(session.preAuth).toBeUndefined();
  });

  it('enforces the hd workspace-domain restriction on the returned claim', async () => {
    const { service } = makeService({
      provider: provider('example.com'),
      claims: { ...googleClaims, hd: 'attacker.example' },
    });
    const { session } = fakeSession();
    await service.startLogin('google', session);

    await expectProblem(
      service.handleCallback('google', callbackUrl('state-1'), session),
      PROBLEM_TYPES.LOGIN_FAILED,
    );
  });

  it('rejects deactivated accounts at callback (FR-161)', async () => {
    const { service } = makeService({ provider: provider(), active: false });
    const { session, liveSession } = fakeSession();
    await service.startLogin('google', session);

    await expectProblem(
      service.handleCallback('google', callbackUrl('state-1'), session),
      PROBLEM_TYPES.ACCOUNT_DEACTIVATED,
    );
    expect(liveSession().userId).toBeUndefined();
  });

  it('P3-03 AC: a Microsoft account from a foreign tenant is rejected (tid check)', async () => {
    const { service } = makeService({
      provider: msProvider('tenant-good'),
      claims: { sub: 'ms-sub-1', email: 'user@corp.example', name: 'MS User', tid: 'tenant-evil' },
    });
    const { session, liveSession } = fakeSession();
    await service.startLogin('microsoft', session);

    await expectProblem(
      service.handleCallback(
        'microsoft',
        new URL('http://localhost:3000/api/v1/auth/callback/microsoft?code=abc&state=state-1'),
        session,
      ),
      PROBLEM_TYPES.LOGIN_FAILED,
    );
    expect(liveSession().userId).toBeUndefined();
  });

  it('P3-03: a Microsoft account from the configured tenant signs in', async () => {
    const { service, upsert } = makeService({
      provider: msProvider('tenant-good'),
      claims: { sub: 'ms-sub-1', email: 'user@corp.example', name: 'MS User', tid: 'tenant-good' },
    });
    const { session, liveSession } = fakeSession();
    await service.startLogin('microsoft', session);
    await service.handleCallback(
      'microsoft',
      new URL('http://localhost:3000/api/v1/auth/callback/microsoft?code=abc&state=state-1'),
      session,
    );

    expect(upsert).toHaveBeenCalledWith('microsoft', 'ms-sub-1', 'user@corp.example', 'MS User');
    expect(liveSession().userId).toBe('user-1');
  });

  it('rejects a token response with no ID token claims', async () => {
    const { service } = makeService({ provider: provider(), claims: null });
    const { session } = fakeSession();
    await service.startLogin('google', session);

    await expectProblem(
      service.handleCallback('google', callbackUrl('state-1'), session),
      PROBLEM_TYPES.LOGIN_FAILED,
    );
  });
});
