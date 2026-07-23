/**
 * Setup wizard orchestration (P8-09, FR-183, D§13a): step execution over
 * the state machine, delegating validation/provisioning to the existing
 * FR-180/182 services so setup and System Settings share one code path,
 * and completion — self-verification, the one-time App Admin grant
 * (FR-161's sole exception), token invalidation, and setup-mode exit.
 */
import { HttpStatus, Injectable } from '@nestjs/common';
import type { AppSession } from '../auth/session.types';
import { AppProblem, PROBLEM_TYPES } from '../common/errors/problem';
import { logger } from '../common/logging/logger';
import { PrismaService } from '../prisma/prisma.service';
import { IntegrationSettingsService } from '../settings/integration-settings.service';
import type { PutDatabase, PutLogging } from '../settings/settings-dtos';
import { SetupProvisioners, type CheckResult, type MigrationStatus } from './setup-provisioners';
import { SetupStateService } from './setup-state.service';
import { SetupTokenService } from './setup-token.service';
import {
  DEFERRABLE_STEPS,
  REQUIRED_STEPS,
  requiredStepsComplete,
  type SetupMode,
  type SetupState,
  type SetupStep,
} from './setup.types';

export interface SetupDescription {
  setupMode: boolean;
  mode: SetupMode | null;
  requiredSteps: readonly SetupStep[];
  deferrableSteps: readonly SetupStep[];
  steps: SetupState['steps'];
  boundUserId: string | null;
  completedAt: string | null;
  prerequisites: CheckResult[];
  migrations: MigrationStatus;
}

/** Setup-mode answers are cached briefly: the guard consults this on every
 *  request, and state transitions invalidate the cache in-process. */
const SETUP_MODE_CACHE_MS = 5_000;

@Injectable()
export class SetupService {
  private modeCache: { value: boolean; at: number } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly state: SetupStateService,
    private readonly tokens: SetupTokenService,
    private readonly provisioners: SetupProvisioners,
    private readonly integrations: IntegrationSettingsService,
  ) {}

  async isSetupMode(): Promise<boolean> {
    if (this.modeCache && Date.now() - this.modeCache.at < SETUP_MODE_CACHE_MS) {
      return this.modeCache.value;
    }
    const value = await this.state.isSetupMode();
    this.modeCache = { value, at: Date.now() };
    return value;
  }

  invalidateModeCache(): void {
    this.modeCache = null;
  }

  async assertNotComplete(): Promise<void> {
    const res = await this.prisma.query(`SELECT value FROM app_settings WHERE key = 'setup_state'`);
    const state = res.rowCount ? ((res.rows[0] as { value: SetupState }).value ?? null) : null;
    if (state?.completedAt) {
      throw new AppProblem(
        PROBLEM_TYPES.SETUP_ALREADY_COMPLETE,
        'Setup is already complete',
        HttpStatus.CONFLICT,
        'Re-run individual sections from System Settings (App Admin).',
      );
    }
  }

  logAction(action: string, detail: { before?: unknown; after?: unknown }): Promise<void> {
    return this.state.logAction(action, detail);
  }

  async describe(session: AppSession): Promise<SetupDescription> {
    const state = await this.state.getState(session);
    return {
      setupMode: await this.isSetupMode(),
      mode: state.mode,
      requiredSteps: REQUIRED_STEPS,
      deferrableSteps: DEFERRABLE_STEPS,
      steps: state.steps,
      boundUserId: state.boundUserId,
      completedAt: state.completedAt,
      prerequisites: await this.provisioners.environmentChecks(),
      migrations: await this.provisioners.migrationStatus(),
    };
  }

  /** "Let's Get Started" (FR-183 #3): recording the mode choice completes
   *  the first step. Automatic-mode orchestration itself lands in P8-10 —
   *  the choice is captured and audited here. */
  async chooseMode(session: AppSession, mode: SetupMode): Promise<void> {
    const state = structuredClone(await this.state.getState(session));
    state.mode = mode;
    await this.state.saveState(session, state);
    await this.state.recordStep(session, 'lets-get-started', {
      status: 'passed',
      summary: `mode: ${mode.toLowerCase()}`,
      actor: 'administrator',
    });
  }

  async runEnvironmentCheck(session: AppSession): Promise<void> {
    const checks = await this.provisioners.environmentChecks();
    const failed = checks.filter((c) => c.status === 'failed');
    await this.state.recordStep(session, 'environment-check', {
      status: failed.length === 0 ? 'passed' : 'failed',
      summary: checks.map((c) => `${c.id}: ${c.status}`).join(', '),
      output: failed.map((c) => `${c.label}: ${c.detail}`).join('\n') || 'all checks passed',
      actor: 'administrator',
    });
  }

  /**
   * Database step (FR-183 #3, FR-184 #3): probe the configuration, persist
   * it via the FR-180 #2 path, then verify the schema — initializing or
   * upgrading it only with explicit consent (`initializeSchema`).
   * Completing this step moves setup state into the database (D§13a).
   */
  async runDatabaseStep(
    session: AppSession,
    config: PutDatabase,
    initializeSchema?: boolean,
  ): Promise<void> {
    const probe = await this.integrations.testDatabase(config);
    if (!probe.ok) {
      await this.state.recordStep(session, 'database', {
        status: 'failed',
        summary: `${config.host}:${config.port}/${config.database}`,
        output: probe.message,
        actor: 'administrator',
      });
      return;
    }
    await this.integrations.putDatabase(config);

    let migrations = await this.provisioners.migrationStatus();
    let output: string;
    if (!migrations.current) {
      if (initializeSchema) {
        const result = await this.provisioners.migrateDeploy();
        migrations = await this.provisioners.migrationStatus();
        output = result.ok
          ? `schema initialized: ${migrations.applied}/${migrations.available} migrations applied`
          : `schema initialization failed: ${result.output.slice(0, 500)}`;
        if (!result.ok || !migrations.current) {
          await this.state.recordStep(session, 'database', {
            status: 'failed',
            summary: `${config.host}:${config.port}/${config.database}`,
            output,
            actor: 'administrator',
          });
          return;
        }
      } else {
        // Consent declined (FR-184 #3): report the steps for out-of-band
        // execution; the step stays failed until re-validated.
        await this.state.recordStep(session, 'database', {
          status: 'failed',
          summary: `${config.host}:${config.port}/${config.database}`,
          output: `schema is not current (${migrations.pending.length} pending: ${migrations.pending.join(', ')}). Run \`prisma migrate deploy\` out of band, or re-submit with initializeSchema: true.`,
          actor: 'administrator',
        });
        return;
      }
    } else {
      output = `${probe.message}; schema current (${migrations.applied} migrations applied)`;
    }

    await this.state.recordStep(session, 'database', {
      status: 'passed',
      summary: `${config.host}:${config.port}/${config.database}`,
      output,
      actor: 'administrator',
    });
    this.invalidateModeCache();
  }

  async runObjectStorageStep(
    session: AppSession,
    input: { mode: 'EXISTING' | 'CREATE'; bucket: string; region: string },
  ): Promise<void> {
    const result = await this.provisioners.objectStorage(input);
    if (result.ok) {
      await this.prisma.query(
        `INSERT INTO app_settings (key, value, updated_at) VALUES ('object_storage_config', $1::jsonb, now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
        [JSON.stringify({ bucket: input.bucket, region: input.region, source: input.mode })],
      );
    }
    await this.state.recordStep(session, 'object-storage', {
      status: result.ok ? 'passed' : 'failed',
      summary: `${input.mode === 'CREATE' ? 'create' : 'existing'}: ${input.bucket} (${input.region})`,
      output: result.message,
      actor: 'administrator',
    });
  }

  /** Logging step (FR-183 #3): same validation + provisioning path as the
   *  FR-182 settings section (CloudWatch verify-or-create, S3/SMB probe +
   *  folder structure). */
  async runLoggingStep(session: AppSession, input: PutLogging): Promise<void> {
    const result = await this.integrations.putLogging(input);
    await this.state.recordStep(session, 'logging', {
      status: result.provisioning.ok ? 'passed' : 'failed',
      summary: `destination: ${input.destination}`,
      output: result.provisioning.message,
      actor: 'administrator',
    });
  }

  /** SSO step is `in_progress` once a provider is configured; it passes
   *  when the administrator's live sign-in is bound (FR-183 #2). */
  async markSsoConfigured(session: AppSession, idp: 'google' | 'microsoft'): Promise<void> {
    const state = await this.state.getState(session);
    if (state.steps.sso?.status === 'passed') return;
    await this.state.recordStep(session, 'sso', {
      status: 'in_progress',
      summary: `${idp} configured — validate sign-in, then sign in to bind the first App Admin`,
      actor: 'administrator',
    });
  }

  async bindAdmin(session: AppSession, userId: string): Promise<void> {
    const state = structuredClone(await this.state.getState(session));
    state.boundUserId = userId;
    state.steps.sso = {
      status: 'passed',
      summary: 'identity provider validated; administrator account bound',
      actor: 'administrator',
      updatedAt: new Date().toISOString(),
    };
    await this.state.saveState(session, state);
    await this.state.logAction('setup.sso.bound', { after: { userId }, entityId: userId });
  }

  async skipStep(session: AppSession, step: SetupStep): Promise<void> {
    await this.state.recordStep(session, step, {
      status: 'skipped',
      summary: 'deferred — configurable later in System Settings (FR-183 #4)',
      actor: 'administrator',
    });
  }

  /**
   * Completion (FR-183 #6, D§13a): self-verify, grant APP_ADMIN to the
   * bound account exactly once (FR-161 exception, audited), invalidate the
   * setup token, stamp `completedAt`, exit setup mode.
   */
  async complete(session: AppSession): Promise<void> {
    const state = structuredClone(await this.state.getState(session));
    if (state.completedAt) {
      throw new AppProblem(
        PROBLEM_TYPES.SETUP_ALREADY_COMPLETE,
        'Setup is already complete',
        HttpStatus.CONFLICT,
      );
    }
    if (!requiredStepsComplete(state)) {
      const missing = REQUIRED_STEPS.filter((s) => state.steps[s]?.status !== 'passed');
      throw new AppProblem(
        PROBLEM_TYPES.SETUP_STEP_INVALID,
        'Required steps incomplete',
        HttpStatus.CONFLICT,
        `Complete these steps first: ${missing.join(', ')}.`,
      );
    }
    if (!state.boundUserId) {
      throw new AppProblem(
        PROBLEM_TYPES.SETUP_STEP_INVALID,
        'No administrator account bound',
        HttpStatus.CONFLICT,
        'Sign in through a validated identity provider to bind the first App Admin.',
      );
    }

    // Self-verification (D§13a): DB connectivity + schema version, and a
    // validated IdP + bound account (checked above). Object-storage and
    // logging-destination writes were validated by their steps.
    await this.prisma.query('SELECT 1');
    const migrations = await this.provisioners.migrationStatus();
    if (!migrations.current) {
      throw new AppProblem(
        PROBLEM_TYPES.SETUP_STEP_INVALID,
        'Schema is not current',
        HttpStatus.CONFLICT,
        'Re-run the Database step.',
      );
    }

    // One-time App Admin grant (FR-161 exception): the WHERE clause makes
    // re-grants impossible — an already-admin bound user changes nothing.
    const granted = await this.prisma.query(
      `UPDATE users SET role = 'APP_ADMIN', updated_at = now()
        WHERE id = $1 AND active AND role <> 'APP_ADMIN'
        RETURNING id`,
      [state.boundUserId],
    );
    await this.state.logAction('setup.completed.admin_granted', {
      after: {
        userId: state.boundUserId,
        granted: (granted.rowCount ?? 0) > 0,
        reason: 'FR-161 exception: first App Admin bootstrap via setup wizard',
      },
      entityId: state.boundUserId,
    });

    state.completedAt = new Date().toISOString();
    await this.state.saveState(session, state);
    await this.tokens.invalidate();
    this.invalidateModeCache();
    if (session.setup) session.setup.authorized = false;
    logger.info(
      { event: 'setup_completed', boundUserId: state.boundUserId },
      'first-run setup completed; setup mode exited',
    );
  }
}
