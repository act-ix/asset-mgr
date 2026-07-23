/**
 * Setup wizard orchestration (P8-09, FR-183, D§13a): step execution over
 * the state machine, delegating validation/provisioning to the existing
 * FR-180/182 services so setup and System Settings share one code path,
 * and completion — self-verification, the one-time App Admin grant
 * (FR-161's sole exception), token invalidation, and setup-mode exit.
 */
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { AppSession } from '../auth/session.types';
import { AppProblem, PROBLEM_TYPES } from '../common/errors/problem';
import { logger } from '../common/logging/logger';
import { ConfigService } from '../config/config.service';
import { PrismaService } from '../prisma/prisma.service';
import { IntegrationSettingsService } from '../settings/integration-settings.service';
import type { PutDatabase, PutLogging } from '../settings/settings-dtos';
import { generateRuntimePolicy } from './policy-generator';
import {
  SetupCredentialStore,
  STS_CLIENT,
  type StsClientLike,
  type TempCredentials,
} from './setup-credentials';
import { SetupProvisioners, type CheckResult, type MigrationStatus } from './setup-provisioners';
import { SetupStateService } from './setup-state.service';
import { SETUP_TOKEN_TTL_MS, SetupTokenService } from './setup-token.service';
import {
  DEFERRABLE_STEPS,
  REQUIRED_STEPS,
  requiredStepsComplete,
  type CompletionReport,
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
  /** P8-10: automatic-orchestrator position + whether this setup session
   *  holds live temporary credentials (metadata only — never values). */
  automaticState: 'waiting_for_sso' | 'resumed' | null;
  credentialsConfigured: boolean;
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
    private readonly config: ConfigService,
    private readonly credentials: SetupCredentialStore,
    @Inject(STS_CLIENT) private readonly sts: StsClientLike,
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
      automaticState: state.automaticState ?? null,
      credentialsConfigured: this.credentials.get(session.id) !== null,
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

    // Automatic mode resumes through the remaining steps to completion on
    // the bound sign-in (D§13a): deferrables stay deferred (they also need
    // third-party consoles), then the run completes itself.
    if (state.mode === 'AUTOMATIC' && state.automaticState === 'resumed') {
      for (const step of DEFERRABLE_STEPS) {
        const current = (await this.state.getState(session)).steps[step];
        if (!current || current.status === 'pending') {
          await this.state.recordStep(session, step, {
            status: 'skipped',
            summary: 'deferred by the automatic run — needs a third-party console (D§13a)',
            actor: 'installer',
          });
        }
      }
      await this.complete(session);
    }
  }

  async skipStep(session: AppSession, step: SetupStep): Promise<void> {
    await this.state.recordStep(session, step, {
      status: 'skipped',
      summary: 'deferred — configurable later in System Settings (FR-183 #4)',
      actor: 'administrator',
    });
  }

  // ---------- Automatic mode (P8-10, FR-183 #7, D§13a) ----------

  /**
   * Accept temporary elevated credentials for the automatic orchestrator.
   * Preferred: an assumable role ARN (sts:AssumeRole under the task role,
   * duration capped at the remaining setup-token lifetime and the STS
   * 12-hour ceiling). Fallback: temporary access keys, treated as expiring
   * at the token TTL regardless of their real lifetime. Values live in the
   * in-process store keyed by session — never the DB, Secrets Manager, or
   * logs (NFR-204, D§20).
   */
  async configureCredentials(
    session: AppSession,
    input:
      { roleArn: string } | { accessKeyId: string; secretAccessKey: string; sessionToken?: string },
  ): Promise<{ configured: boolean; source: TempCredentials['source']; expiresAt: string }> {
    const capMs = Math.min(SETUP_TOKEN_TTL_MS, 12 * 60 * 60 * 1000);
    let entry: TempCredentials;
    if ('roleArn' in input) {
      const assumed = await this.sts.assumeRole(input.roleArn, Math.floor(capMs / 1000));
      entry = { ...assumed, source: 'ASSUMED_ROLE' };
    } else {
      entry = { ...input, expiresAt: Date.now() + capMs, source: 'ACCESS_KEYS' };
    }
    this.credentials.put(session.id, entry);
    // Audited without any credential material (redactor is belt-and-braces).
    await this.state.logAction('setup.credentials.configured', {
      after: { source: entry.source, expiresAt: new Date(entry.expiresAt).toISOString() },
    });
    return {
      configured: true,
      source: entry.source,
      expiresAt: new Date(entry.expiresAt).toISOString(),
    };
  }

  /**
   * Automatic-mode orchestrator (D§13a): executes the automatable steps in
   * order without prompts, recording each with actor `installer`, then
   * pauses at SSO (`waiting_for_sso`) — provider-console work is human-only.
   */
  async runAutomatic(session: AppSession): Promise<void> {
    const state = await this.state.getState(session);
    if (state.mode !== 'AUTOMATIC') {
      throw new AppProblem(
        PROBLEM_TYPES.SETUP_STEP_INVALID,
        'Automatic mode is not selected',
        HttpStatus.CONFLICT,
        'Choose the automatic mode on the Let’s Get Started page first.',
      );
    }

    // Environment check.
    const checks = await this.provisioners.environmentChecks();
    await this.state.recordStep(session, 'environment-check', {
      status: checks.some((c) => c.status === 'failed') ? 'failed' : 'passed',
      summary: checks.map((c) => `${c.id}: ${c.status}`).join(', '),
      actor: 'installer',
    });

    // Database: the deployment already points the app at its database
    // (DATABASE_URL / Terraform); verify connectivity and bring the schema
    // current — automatic mode carries the initialization consent (D§13a
    // "executes the provisioners in order without prompts").
    try {
      await this.prisma.query('SELECT 1');
      let dbOk = false;
      let migrations = await this.provisioners.migrationStatus();
      let output = `environment-provided connection verified`;
      if (!migrations.current && migrations.pending.length > 0) {
        const result = await this.provisioners.migrateDeploy();
        migrations = await this.provisioners.migrationStatus();
        output = result.ok
          ? `schema initialized: ${migrations.applied}/${migrations.available} migrations applied`
          : `schema initialization failed`;
        dbOk = result.ok && migrations.current;
      } else {
        output += `; schema current (${migrations.applied} migrations applied)`;
        dbOk = true;
      }
      await this.state.recordStep(session, 'database', {
        status: dbOk ? 'passed' : 'failed',
        summary: 'environment-provided database',
        output,
        actor: 'installer',
      });
    } catch {
      await this.state.recordStep(session, 'database', {
        status: 'failed',
        summary: 'environment-provided database',
        output: 'database is unreachable',
        actor: 'installer',
      });
    }

    // Object storage: verify-or-create the configured attachments bucket;
    // creation runs under the temporary credentials when present (D§16).
    const creds = this.credentials.get(session.id) ?? undefined;
    const bucket = this.config.attachmentsBucket;
    const storage = await this.provisioners.objectStorage(
      { mode: 'CREATE', bucket, region: this.config.awsRegion },
      creds && {
        accessKeyId: creds.accessKeyId,
        secretAccessKey: creds.secretAccessKey,
        sessionToken: creds.sessionToken,
      },
    );
    if (storage.ok) {
      await this.prisma.query(
        `INSERT INTO app_settings (key, value, updated_at) VALUES ('object_storage_config', $1::jsonb, now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
        [JSON.stringify({ bucket, region: this.config.awsRegion, source: 'AUTOMATIC' })],
      );
    }
    await this.state.recordStep(session, 'object-storage', {
      status: storage.ok ? 'passed' : 'failed',
      summary: `verify-or-create: ${bucket} (${this.config.awsRegion})`,
      output: storage.message,
      actor: 'installer',
    });

    // Logging: keep the configured destination or default to CloudWatch.
    const loggingRes = await this.prisma.query(
      `SELECT value FROM app_settings WHERE key = 'logging_config'`,
    );
    const existing = loggingRes.rowCount
      ? ((loggingRes.rows[0] as { value: PutLogging }).value ?? null)
      : null;
    const loggingInput: PutLogging = existing ?? { destination: 'CLOUDWATCH', retentionDays: 90 };
    const logging = await this.integrations.putLogging(loggingInput);
    await this.state.recordStep(session, 'logging', {
      status: logging.provisioning.ok ? 'passed' : 'failed',
      summary: `destination: ${loggingInput.destination}`,
      output: logging.provisioning.message,
      actor: 'installer',
    });

    // Pause at SSO (D§13a): provider-console work is human-only.
    const paused = structuredClone(await this.state.getState(session));
    paused.automaticState = 'waiting_for_sso';
    await this.state.saveState(session, paused);
    await this.state.logAction('setup.automatic.paused_sso', {
      after: { reason: 'SSO provider configuration requires the provider console' },
    });
  }

  /**
   * Resume-on-validate (D§13a): the wizard calls this when the "Validate
   * sign-in" popup reports success. Verified against the server-side
   * validation marker the OIDC callback records — the client's word alone
   * does not resume the run.
   */
  async resumeAutomatic(session: AppSession): Promise<void> {
    const state = structuredClone(await this.state.getState(session));
    if (state.mode !== 'AUTOMATIC' || state.automaticState !== 'waiting_for_sso') {
      throw new AppProblem(
        PROBLEM_TYPES.SETUP_STEP_INVALID,
        'Nothing to resume',
        HttpStatus.CONFLICT,
        'The automatic run is not paused at the SSO step.',
      );
    }
    const marker = await this.prisma.query(
      `SELECT value FROM app_settings WHERE key = 'idp_validation'`,
    );
    if (!marker.rowCount) {
      throw new AppProblem(
        PROBLEM_TYPES.SETUP_STEP_INVALID,
        'No validated identity provider',
        HttpStatus.CONFLICT,
        'Complete a successful "Validate sign-in" first.',
      );
    }
    state.automaticState = 'resumed';
    await this.state.saveState(session, state);
    await this.state.logAction('setup.automatic.resumed', {
      after: marker.rows[0] as Record<string, unknown>,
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

    // Self-verification suite (D§13a): DB connectivity + schema version,
    // object-storage and logging step outcomes, validated IdP + bound
    // account (checked above). Recorded on the completion report.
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
    const verification: CompletionReport['verification'] = [
      { check: 'database', ok: true, detail: 'connected; schema current' },
      {
        check: 'object-storage',
        ok: state.steps['object-storage']?.status === 'passed',
        detail: state.steps['object-storage']?.output ?? 'step record missing',
      },
      {
        check: 'logging',
        ok: state.steps.logging?.status === 'passed',
        detail: state.steps.logging?.output ?? 'step record missing',
      },
      { check: 'identity-provider', ok: true, detail: 'validated provider; admin account bound' },
    ];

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

    // Completion report (FR-183 #8): per-step actors, verification results,
    // the generated runtime policy from the shared D§16 template with this
    // run's ARNs, and temporary-privilege revocation instructions. The
    // setup session keeps read access to it (the page must survive a
    // reload); mutating endpoints stay closed via assertNotComplete.
    const storageRes = await this.prisma.query(
      `SELECT value FROM app_settings WHERE key = 'object_storage_config'`,
    );
    const storage = storageRes.rowCount
      ? (storageRes.rows[0] as { value: { bucket: string } }).value
      : null;
    const bucket = storage?.bucket ?? this.config.attachmentsBucket;
    state.completionReport = {
      completedAt: state.completedAt,
      steps: [...REQUIRED_STEPS, ...DEFERRABLE_STEPS].map((step) => ({
        step,
        status: state.steps[step]?.status ?? 'pending',
        actor: state.steps[step]?.actor ?? 'administrator',
        summary: state.steps[step]?.summary ?? null,
        output: state.steps[step]?.output ?? null,
      })),
      verification,
      policy: generateRuntimePolicy({
        attachmentsBucketArn: `arn:aws:s3:::${bucket}`,
        secretArnPrefix: this.config.secretsPrefix
          ? `arn:aws:secretsmanager:${this.config.awsRegion}:${'REPLACE_WITH_ACCOUNT_ID'}:secret:${this.config.secretsPrefix}/*`
          : 'REPLACE_WITH_SECRET_ARN_PREFIX',
        region: this.config.awsRegion,
        logPrefix: `/asset-mgr/${this.config.environmentName}`,
      }),
      revocation: [
        'The one-time setup token has been invalidated and its secret can be deleted.',
        'If automatic mode used an assumable role: remove the setup_role_arn Terraform variable (set it back to null) and re-apply — this drops the task role’s sts:AssumeRole grant — then delete the setup role itself in IAM.',
        'If temporary access keys were supplied: deactivate and delete them in IAM now. They were held in server memory only and have been discarded.',
        'Attach the generated runtime policy to the ECS task role if this installation was configured outside Terraform; Terraform-managed installations already carry it.',
      ],
    };

    await this.state.saveState(session, state);
    await this.tokens.invalidate();
    // Temporary credentials become unusable at completion (NFR-205): the
    // in-process store is dropped for every session.
    this.credentials.clearAll();
    this.invalidateModeCache();
    logger.info(
      { event: 'setup_completed', boundUserId: state.boundUserId },
      'first-run setup completed; setup mode exited',
    );
  }

  /** Completion-page payload (P8-10): available to the setup session after
   *  completion so the page survives reloads. */
  async completionReport(session: AppSession): Promise<CompletionReport> {
    const state = await this.state.getState(session);
    if (!state.completedAt || !state.completionReport) {
      throw new AppProblem(
        PROBLEM_TYPES.SETUP_STEP_INVALID,
        'Setup is not complete',
        HttpStatus.CONFLICT,
      );
    }
    return state.completionReport;
  }

  /** Setup action log (D§13a): the audit rows with action='setup.*'
   *  rendered as downloadable NDJSON for the completion page. */
  async actionLogNdjson(): Promise<string> {
    const res = await this.prisma.query(
      `SELECT occurred_at, action, entity_type, entity_id, before, after
         FROM audit_log
        WHERE action LIKE 'setup.%'
        ORDER BY occurred_at ASC`,
    );
    return (
      (res.rows as Record<string, unknown>[]).map((row) => JSON.stringify(row)).join('\n') + '\n'
    );
  }
}
