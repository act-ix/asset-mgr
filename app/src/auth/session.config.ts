import type { Pool } from 'pg';
import session from 'express-session';
import connectPgSimple from 'connect-pg-simple';
import type { ConfigService } from '../config/config.service';

/** Absolute session lifetime (D§7.3); idle timeout is enforced by
 *  SessionGuard (P3-04), not the cookie. */
export const SESSION_ABSOLUTE_MS = 12 * 60 * 60 * 1000;

/**
 * express-session options per D§7.2 / NFR-201: opaque sid in an
 * `HttpOnly; Secure; SameSite=Lax; Path=/` host-only cookie (no Domain
 * attribute), server-side rows in Postgres, nothing written until a route
 * actually stores something (saveUninitialized: false — anonymous traffic
 * never creates rows). `proxy: true` trusts the ALB's X-Forwarded-Proto so
 * Secure cookies work behind TLS termination.
 */
export function buildSessionOptions(
  config: Pick<ConfigService, 'nodeEnv' | 'sessionSecret'>,
  pool: Pool,
): session.SessionOptions {
  const PgStore = connectPgSimple(session);
  return {
    store: new PgStore({
      pool,
      tableName: 'session',
      // Schema is owned by the Prisma migration (P2-03 boot deploy), never
      // created ad-hoc by the store.
      createTableIfMissing: false,
    }),
    name: 'sid',
    secret: config.sessionSecret,
    resave: false,
    saveUninitialized: false,
    rolling: false,
    proxy: true,
    cookie: {
      httpOnly: true,
      secure: config.nodeEnv === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: SESSION_ABSOLUTE_MS,
      // no `domain`: host-only by design (NFR-201)
    },
  };
}
