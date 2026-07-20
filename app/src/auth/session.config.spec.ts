import type { Pool } from 'pg';
import type { CookieOptions } from 'express-session';
import { buildSessionOptions, SESSION_ABSOLUTE_MS } from './session.config';

// The store constructor only touches the pool on first use; a stub is fine
// for asserting cookie policy (NFR-201).
const pool = {} as Pool;

describe('buildSessionOptions (P3-01, D§7.2 / NFR-201)', () => {
  it('sets the hardened cookie contract in production', () => {
    const opts = buildSessionOptions(
      { nodeEnv: 'production', sessionSecret: 'x'.repeat(32) },
      pool,
    );
    expect(opts.name).toBe('sid');
    expect(opts.cookie).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
      maxAge: SESSION_ABSOLUTE_MS,
    });
    // Host-only: no Domain attribute, ever.
    expect(opts.cookie).not.toHaveProperty('domain');
    expect(opts.proxy).toBe(true);
  });

  it('never creates rows for anonymous traffic and never auto-creates schema', () => {
    const opts = buildSessionOptions(
      { nodeEnv: 'production', sessionSecret: 'x'.repeat(32) },
      pool,
    );
    expect(opts.saveUninitialized).toBe(false);
    expect(opts.resave).toBe(false);
  });

  it('relaxes only the Secure flag outside production (local HTTP dev)', () => {
    const opts = buildSessionOptions(
      { nodeEnv: 'development', sessionSecret: 'x'.repeat(32) },
      pool,
    );
    const cookie = opts.cookie as CookieOptions;
    expect(cookie.secure).toBe(false);
    expect(cookie.httpOnly).toBe(true);
    expect(cookie.sameSite).toBe('lax');
  });
});
