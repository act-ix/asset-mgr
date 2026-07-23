/**
 * Setup-mode evaluation + step state machine (P8-09, FR-183 #1/#3, D§13a).
 *
 * Setup mode is active when:
 *   - no active APP_ADMIN user exists (fresh deployment), OR
 *   - a setup run has started (a `setup_state` row exists), is not
 *     completed, and one or more required steps are incomplete.
 * A database with App Admins and no `setup_state` row is a pre-wizard
 * deployment and is NOT in setup mode — the wizard never captures an
 * already-operational installation.
 *
 * Wizard state lives in the pre-auth setup session until the Database step
 * completes, then persists in `app_settings.setup_state` (D§13a). Every
 * transition is appended to the setup action log — audit rows with
 * `action='setup.*'` (P8-10 renders them as the downloadable NDJSON).
 */
import { Injectable } from '@nestjs/common';
import type { AppSession } from '../auth/session.types';
import { logger } from '../common/logging/logger';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import {
  EMPTY_STATE,
  requiredStepsComplete,
  type SetupState,
  type SetupStep,
  type SetupStepRecord,
} from './setup.types';

@Injectable()
export class SetupStateService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private async dbState(): Promise<SetupState | null> {
    const res = await this.prisma.query(`SELECT value FROM app_settings WHERE key = 'setup_state'`);
    return res.rowCount ? ((res.rows[0] as { value: SetupState }).value ?? null) : null;
  }

  private async appAdminExists(): Promise<boolean> {
    const res = await this.prisma.query(
      `SELECT 1 FROM users WHERE role = 'APP_ADMIN' AND active LIMIT 1`,
    );
    return (res.rowCount ?? 0) > 0;
  }

  async isSetupMode(): Promise<boolean> {
    const db = await this.dbState();
    if (db) return db.completedAt === null && !requiredStepsComplete(db);
    return !(await this.appAdminExists());
  }

  /** Effective state: DB once persisted, session before that (D§13a). */
  async getState(session: AppSession): Promise<SetupState> {
    return (await this.dbState()) ?? session.setup?.state ?? EMPTY_STATE;
  }

  /**
   * Persist a state change. Before the database step passes, state rides
   * the setup session; from that point on it lives in `app_settings` so an
   * interrupted setup resumes where it left off (FR-183 #1).
   */
  async saveState(session: AppSession, state: SetupState): Promise<void> {
    const persisted = (await this.dbState()) !== null;
    const databasePassed = state.steps.database?.status === 'passed';
    if (persisted || databasePassed) {
      await this.prisma.query(
        `INSERT INTO app_settings (key, value, updated_at) VALUES ('setup_state', $1::jsonb, now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
        [JSON.stringify(state)],
      );
      if (session.setup) delete session.setup.state;
    } else if (session.setup) {
      session.setup.state = state;
    }
  }

  /** Record a step transition and append it to the setup action log. */
  async recordStep(
    session: AppSession,
    step: SetupStep,
    record: Omit<SetupStepRecord, 'updatedAt'>,
  ): Promise<SetupState> {
    const state = structuredClone(await this.getState(session));
    const before = state.steps[step] ?? null;
    state.steps[step] = { ...record, updatedAt: new Date().toISOString() };
    await this.saveState(session, state);
    await this.logAction(`setup.${step}.${record.status}`, {
      before,
      after: state.steps[step],
    });
    return state;
  }

  /** Setup action log entry (D§13a): audit rows with action='setup.*'.
   *  Pre-auth transitions have no actor; the AuditService redactor keeps
   *  secret-named fields out regardless of caller mistakes. */
  async logAction(
    action: string,
    detail: { before?: unknown; after?: unknown; entityId?: string },
  ): Promise<void> {
    const client = await this.prisma.pool.connect();
    try {
      await this.audit.record(client, {
        action,
        entityType: 'setup',
        entityId: detail.entityId,
        before: detail.before,
        after: detail.after,
      });
    } catch (err) {
      // The action log must never block wizard progress; failures are
      // themselves logged for the error-rate alarm.
      logger.error({ err, event: 'setup_action_log_failed', action }, 'setup audit write failed');
    } finally {
      client.release();
    }
  }
}
