import { HttpStatus, Inject, Injectable } from '@nestjs/common';

import * as oidc from 'openid-client';
import { AppProblem, PROBLEM_TYPES } from '../common/errors/problem';
import { logger } from '../common/logging/logger';
import { ConfigService } from '../config/config.service';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from '../users/users.service';
import { IdpConfigService, IdpName } from './idp-config.service';
import type { AppSession } from './session.types';

/** The slice of openid-client the flow uses — injected so tests can swap in
 *  a fake without a live IdP. */
export interface OidcLib {
  randomPKCECodeVerifier(): string;
  calculatePKCECodeChallenge(verifier: string): Promise<string>;
  randomState(): string;
  randomNonce(): string;
  buildAuthorizationUrl(config: oidc.Configuration, params: Record<string, string>): URL;
  authorizationCodeGrant(
    config: oidc.Configuration,
    currentUrl: URL,
    checks: { expectedState: string; expectedNonce: string; pkceCodeVerifier: string },
  ): Promise<oidc.TokenEndpointResponse & oidc.TokenEndpointResponseHelpers>;
}

export const OIDC_LIB = Symbol('OIDC_LIB');
export const defaultOidcLib: OidcLib = oidc;

const promisify = (fn: (cb: (err?: unknown) => void) => void): Promise<void> =>
  new Promise((resolve, reject) =>
    fn((err) =>
      err ? reject(err instanceof Error ? err : new Error(JSON.stringify(err))) : resolve(),
    ),
  );

export const saveSession = (session: AppSession): Promise<void> =>
  promisify((cb) => session.save(cb));

/**
 * `regenerate()` destroys the old session and installs a NEW session object
 * on `req.session` — the object we were handed is now detached, and writes
 * to it land under the destroyed sid while the browser gets the new sid's
 * cookie. Resolve with the live replacement so callers write to the session
 * the browser will actually present.
 */
const regenerateSession = async (session: AppSession): Promise<AppSession> => {
  await promisify((cb) => session.regenerate(cb));
  return (session as unknown as { req: { session: AppSession } }).req.session;
};

/** Authorization Code + PKCE flow orchestration (D§7.1, FR-160/161). */
@Injectable()
export class OidcService {
  constructor(
    private readonly idpConfig: IdpConfigService,
    private readonly users: UsersService,
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    @Inject(OIDC_LIB) private readonly lib: OidcLib,
  ) {}

  private redirectUri(idp: IdpName): string {
    return `${this.config.appOrigin}/api/v1/auth/callback/${idp}`;
  }

  /** Build the IdP authorization URL and park state/nonce/verifier in the
   *  pre-auth session slot. Caller must persist the session before 302. */
  async startLogin(idp: IdpName, session: AppSession, validate = false): Promise<URL> {
    const provider = await this.idpConfig.resolve(idp);
    if (!provider) {
      throw new AppProblem(
        PROBLEM_TYPES.IDP_NOT_CONFIGURED,
        'Identity provider not configured',
        HttpStatus.SERVICE_UNAVAILABLE,
        `${idp} sign-in is not configured yet`,
      );
    }

    const verifier = this.lib.randomPKCECodeVerifier();
    const state = this.lib.randomState();
    const nonce = this.lib.randomNonce();
    session.preAuth = {
      idp,
      state,
      nonce,
      verifier,
      createdAt: Date.now(),
      ...(validate ? { validate: true } : {}),
    };

    const params: Record<string, string> = {
      redirect_uri: this.redirectUri(idp),
      scope: 'openid email profile',
      state,
      nonce,
      code_challenge: await this.lib.calculatePKCECodeChallenge(verifier),
      code_challenge_method: 'S256',
    };
    // UX hint only — the authoritative check is on the returned hd claim.
    if (provider.hd) params.hd = provider.hd;

    return this.lib.buildAuthorizationUrl(provider.configuration, params);
  }

  /**
   * Validate the callback, exchange the code, verify the ID token, upsert
   * the user, and regenerate the session (NFR-201). The pre-auth slot is
   * consumed and persisted *before* the token exchange, so a replayed
   * `state` finds nothing and is rejected (P3-02 AC).
   */
  async handleCallback(
    idp: IdpName,
    currentUrl: URL,
    session: AppSession,
  ): Promise<'login' | 'validate'> {
    const pre = session.preAuth;
    delete session.preAuth;
    if (!pre || pre.idp !== idp || currentUrl.searchParams.get('state') !== pre.state) {
      await saveSession(session);
      throw new AppProblem(
        PROBLEM_TYPES.LOGIN_FAILED,
        'Sign-in could not be completed',
        HttpStatus.UNAUTHORIZED,
        'unknown, expired, or replayed state',
      );
    }
    await saveSession(session); // single-use: replay now finds no preAuth

    const provider = await this.idpConfig.resolve(idp);
    if (!provider) {
      throw new AppProblem(
        PROBLEM_TYPES.IDP_NOT_CONFIGURED,
        'Identity provider not configured',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    let claims: oidc.IDToken;
    try {
      const tokens = await this.lib.authorizationCodeGrant(provider.configuration, currentUrl, {
        expectedState: pre.state,
        expectedNonce: pre.nonce,
        pkceCodeVerifier: pre.verifier,
      });
      const got = tokens.claims();
      if (!got) throw new Error('no ID token in response');
      claims = got;
    } catch (err) {
      logger.warn({ err, idp }, 'oidc token exchange failed');
      throw new AppProblem(
        PROBLEM_TYPES.LOGIN_FAILED,
        'Sign-in could not be completed',
        HttpStatus.UNAUTHORIZED,
      );
    }

    // Tenant restriction (D§7.1, P3-03 AC): the tenant-specific issuer
    // already fails foreign-tenant ID tokens at signature/issuer
    // verification; this explicit tid check is defense in depth.
    if (provider.tenantId && claims.tid !== provider.tenantId) {
      throw new AppProblem(
        PROBLEM_TYPES.LOGIN_FAILED,
        'Sign-in could not be completed',
        HttpStatus.UNAUTHORIZED,
        'account belongs to a different Microsoft tenant',
      );
    }

    // Workspace-domain restriction (D§7.1): authoritative hd claim check.
    if (provider.hd && claims.hd !== provider.hd) {
      throw new AppProblem(
        PROBLEM_TYPES.LOGIN_FAILED,
        'Sign-in could not be completed',
        HttpStatus.UNAUTHORIZED,
        'account is outside the allowed workspace domain',
      );
    }

    // "Validate sign-in" (FR-180 #6, D§7.1): the full round-trip succeeded —
    // report and stop. No user is upserted and the session is untouched.
    if (pre.validate) {
      logger.info({ event: 'idp_validate_ok', idp }, 'identity provider validated');
      // Server-side marker of the successful round-trip: the setup wizard's
      // automatic orchestrator resumes only against this record, never the
      // client's word alone (P8-10, D§13a).
      await this.prisma.query(
        `INSERT INTO app_settings (key, value, updated_at)
         VALUES ('idp_validation', $1::jsonb, now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
        [JSON.stringify({ idp, validatedAt: new Date().toISOString() })],
      );
      return 'validate';
    }

    const email = typeof claims.email === 'string' ? claims.email : undefined;
    if (!email) {
      throw new AppProblem(
        PROBLEM_TYPES.LOGIN_FAILED,
        'Sign-in could not be completed',
        HttpStatus.UNAUTHORIZED,
        'ID token carried no email claim',
      );
    }
    const displayName = typeof claims.name === 'string' && claims.name ? claims.name : email;

    const user = await this.users.upsertFromIdp(idp, claims.sub, email, displayName);
    if (!user.active) {
      throw new AppProblem(
        PROBLEM_TYPES.ACCOUNT_DEACTIVATED,
        'Account deactivated',
        HttpStatus.FORBIDDEN,
        'this account has been deactivated by an administrator',
      );
    }

    // Fresh session ID on privilege change (NFR-201). The token-authorized
    // setup slot survives the rotation: the in-wizard sign-in must bind the
    // account to the same setup session (FR-183 #2, D§13a) — the new session
    // ID still defeats fixation.
    const setupSlot = session.setup;
    const fresh = await regenerateSession(session);
    if (setupSlot?.authorized) fresh.setup = setupSlot;
    fresh.userId = user.id;
    fresh.role = user.role;
    fresh.loginAt = Date.now();
    fresh.lastActivityAt = Date.now();
    await saveSession(fresh);

    logger.info({ event: 'login', idp, userId: user.id }, 'user signed in');
    return 'login';
  }
}
