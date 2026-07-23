/**
 * Session payload contract (P3-01, D§7.2): the browser holds only the opaque
 * `sid`; everything else lives server-side in the `session` table.
 * P3-02 adds the short-lived pre-auth slot (OIDC state/nonce/PKCE verifier).
 */
import type { Session, SessionData } from 'express-session';

/** What `req.session` actually is at runtime: the Session API plus our data. */
export type AppSession = Session & Partial<SessionData>;

declare module 'express-session' {
  interface SessionData {
    userId?: string;
    role?: string;
    /** Epoch ms of login — absolute 12 h timeout anchor (D§7.3). */
    loginAt?: number;
    /** Epoch ms of last authenticated request — 60 min rolling idle (D§7.3). */
    lastActivityAt?: number;
    /** Short-lived OIDC pre-auth state (D§7.1): consumed (deleted) on the
     *  first callback that presents its state, so a replay finds nothing. */
    preAuth?: {
      idp: 'google' | 'microsoft';
      state: string;
      nonce: string;
      verifier: string;
      createdAt: number;
      /** "Validate sign-in" round-trip (FR-180 #6, D§7.1): the callback
       *  reports the outcome to the settings popup and never signs anyone
       *  in — no user upsert, no session change. */
      validate?: boolean;
    };
    /** First-run setup session (P8-09, FR-183 #2, D§13a): entered by
     *  presenting the one-time setup token; holds wizard state until the
     *  database step completes, then state persists in app_settings. */
    setup?: {
      authorized: boolean;
      authorizedAt: number;
      /** Pre-database-step wizard state (D§13a session-then-DB rule). */
      state?: import('../setup/setup.types').SetupState;
    };
  }
}
