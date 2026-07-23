import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { AppProblem, PROBLEM_TYPES } from '../common/errors/problem';
import { AuditService } from '../audit/audit.service';
import { IdpConfigService } from '../auth/idp-config.service';
import { ConfigService } from '../config/config.service';
import { PrismaService } from '../prisma/prisma.service';
import { WorkspaceSyncService } from '../workspace/workspace-sync.service';
import { ConnectionProbes } from './connection-probes';
import { LogDestinationProvisioner } from './log-destination-provisioner';
import { SECRET_STORE, type SecretMetadata, type SecretStore } from './secret-store';
import type {
  AiProvider,
  IntegrationsResponse,
  ProbeResult,
  PutDatabase,
  PutGoogleIdp,
  PutLogging,
  PutMicrosoftIdp,
  PutWorkspace,
} from './settings-dtos';

/** Secrets Manager names (within the app prefix) per D§13. The OIDC and
 *  workspace names match what IdpConfigService / GoogleDirectoryClient read. */
export const SECRET_NAMES = {
  ai: (provider: AiProvider) => `ai-${provider}`,
  dbPassword: 'db-password',
  workspaceSaKey: 'workspace-sa-key',
  oidc: (idp: 'google' | 'microsoft') => `oidc-${idp}`,
  logSmbPassword: 'log-smb-password',
  logS3SecretAccessKey: 'log-s3-secret-access-key',
} as const;

/**
 * Audit rows never carry secret values (FR-181): write-only fields are
 * recorded as `changed: ['<field>']` — a key deliberately outside the
 * audit redactor's secret-name pattern, so the row literally reads
 * "changed" (P8-04 AC) instead of double-redacting the marker itself.
 */
const changedMarker = (fields: string[]): { changed?: string[] } =>
  fields.length ? { changed: fields } : {};

/** Drop a (secret) key before the object goes anywhere near app_settings. */
function stripKey<T extends object, K extends keyof T>(obj: T, key: K): Omit<T, K> {
  const clone = { ...obj };
  delete clone[key];
  return clone;
}

interface DatabaseConfigRow {
  host?: string;
  port?: number;
  database?: string;
  username?: string;
  sslMode?: 'disable' | 'require' | 'verify-full';
  poolSize?: number;
}

interface WorkspaceConfigRow {
  domain?: string;
  delegatedAdmin?: string;
  syncHourUtc?: number;
}

interface IdpConfigRow {
  google?: { clientId: string; hd?: string; enabled?: boolean };
  microsoft?: { clientId: string; tenantId: string; enabled?: boolean };
}

interface LoggingConfigRow {
  destination?: 'CLOUDWATCH' | 'SMB' | 'S3';
  retentionDays?: number;
  smb?: { host: string; share: string; basePath?: string; domain?: string; username: string };
  s3?: {
    bucket: string;
    region: string;
    prefix?: string;
    credentialSource: 'TASK_ROLE' | 'ROLE_ARN' | 'ACCESS_KEYS';
    roleArn?: string;
    accessKeyId?: string;
  };
}

/**
 * System Settings — integrations (P8-04, FR-180/181/182, D§13).
 * Non-secret fields live in app_settings; secrets go to the SecretStore
 * (Secrets Manager in AWS) and are read back as metadata only. Every write
 * is audited in the same transaction, with secret fields as "changed".
 */
@Injectable()
export class IntegrationSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
    private readonly probes: ConnectionProbes,
    private readonly provisioner: LogDestinationProvisioner,
    private readonly workspaceSync: WorkspaceSyncService,
    private readonly idpConfig: IdpConfigService,
    @Inject(SECRET_STORE) private readonly secrets: SecretStore,
  ) {}

  // ---------- aggregate read ----------

  async integrations(): Promise<IntegrationsResponse> {
    const [ai, database, workspace, idps, logging] = await Promise.all([
      this.aiSection(),
      this.databaseSection(),
      this.workspaceSection(),
      this.idpsSection(),
      this.loggingSection(),
    ]);
    return { ai, database, workspace, idps, logging };
  }

  // ---------- AI providers (FR-180 #1) ----------

  private async aiSection(): Promise<IntegrationsResponse['ai']> {
    const [openai, anthropic, gemini] = await Promise.all(
      (['openai', 'anthropic', 'gemini'] as const).map((p) =>
        this.secrets.metadata(SECRET_NAMES.ai(p)),
      ),
    );
    return { openai, anthropic, gemini };
  }

  async putAiKey(provider: AiProvider, apiKey: string): Promise<SecretMetadata> {
    await this.secrets.put(SECRET_NAMES.ai(provider), apiKey);
    await this.prisma.transaction((client) =>
      this.audit.record(client, {
        action: 'settings.ai_key_update',
        entityType: 'app_settings',
        entityId: undefined,
        after: { provider, ...changedMarker(['apiKey']) },
      }),
    );
    return this.secrets.metadata(SECRET_NAMES.ai(provider));
  }

  async testAi(provider: AiProvider, candidateKey?: string): Promise<ProbeResult> {
    const key = candidateKey ?? (await this.secrets.read(SECRET_NAMES.ai(provider)));
    if (!key) return { ok: false, message: 'no API key saved or provided' };
    return this.probes.ai(provider, key);
  }

  // ---------- Database (FR-180 #2) ----------

  private async databaseSection(): Promise<IntegrationsResponse['database']> {
    const cfg = await this.setting<DatabaseConfigRow>('database_config');
    return { ...(cfg ?? {}), password: await this.secrets.metadata(SECRET_NAMES.dbPassword) };
  }

  async putDatabase(input: PutDatabase): Promise<IntegrationsResponse['database']> {
    const { password, ...fields } = input;
    if (password) await this.secrets.put(SECRET_NAMES.dbPassword, password);
    await this.prisma.transaction(async (client) => {
      const before = await this.settingTx<DatabaseConfigRow>(client, 'database_config');
      await this.writeSetting(client, 'database_config', fields);
      await this.audit.record(client, {
        action: 'settings.database_update',
        entityType: 'app_settings',
        before: { ...(before ?? {}) },
        after: { ...fields, ...changedMarker(password ? ['password'] : []) },
      });
    });
    return this.databaseSection();
  }

  async testDatabase(input: PutDatabase): Promise<ProbeResult> {
    const password = input.password ?? (await this.secrets.read(SECRET_NAMES.dbPassword));
    return this.probes.database(input, password);
  }

  // ---------- Google Workspace (FR-180 #3) ----------

  private async workspaceSection(): Promise<IntegrationsResponse['workspace']> {
    const cfg = await this.setting<WorkspaceConfigRow>('workspace_config');
    return {
      domain: cfg?.domain ?? null,
      delegatedAdmin: cfg?.delegatedAdmin ?? null,
      syncHourUtc: cfg?.syncHourUtc ?? 1,
      serviceAccountKey: await this.secrets.metadata(SECRET_NAMES.workspaceSaKey),
      syncStatus: await this.workspaceSync.status(),
    };
  }

  async putWorkspace(input: PutWorkspace): Promise<IntegrationsResponse['workspace']> {
    const { serviceAccountKey, ...fields } = input;
    if (serviceAccountKey) {
      let parsed: { client_email?: string; private_key?: string };
      try {
        parsed = JSON.parse(serviceAccountKey) as typeof parsed;
      } catch {
        throw new AppProblem(
          PROBLEM_TYPES.VALIDATION_FAILED,
          'Invalid service-account key',
          HttpStatus.UNPROCESSABLE_ENTITY,
          'the uploaded file is not valid JSON',
        );
      }
      if (!parsed.client_email || !parsed.private_key) {
        throw new AppProblem(
          PROBLEM_TYPES.VALIDATION_FAILED,
          'Invalid service-account key',
          HttpStatus.UNPROCESSABLE_ENTITY,
          'the JSON key must contain client_email and private_key',
        );
      }
      await this.secrets.put(SECRET_NAMES.workspaceSaKey, serviceAccountKey);
    }
    await this.prisma.transaction(async (client) => {
      const before = await this.settingTx<WorkspaceConfigRow>(client, 'workspace_config');
      await this.writeSetting(client, 'workspace_config', fields);
      await this.audit.record(client, {
        action: 'settings.workspace_update',
        entityType: 'app_settings',
        before: { ...(before ?? {}) },
        after: { ...fields, ...changedMarker(serviceAccountKey ? ['serviceAccountKey'] : []) },
      });
    });
    return this.workspaceSection();
  }

  /** "Sync now" (FR-180 #3): runs the same advisory-locked sync as the cron. */
  async syncNow(): Promise<{
    started: boolean;
    result: Awaited<ReturnType<WorkspaceSyncService['sync']>>;
  }> {
    try {
      const result = await this.workspaceSync.sync();
      return { started: result !== null, result };
    } catch (err) {
      throw new AppProblem(
        PROBLEM_TYPES.VALIDATION_FAILED,
        'Workspace sync failed',
        HttpStatus.UNPROCESSABLE_ENTITY,
        err instanceof Error ? err.message : 'sync failed',
      );
    }
  }

  // ---------- Identity Providers (FR-180 #6) ----------

  private async idpsSection(): Promise<IntegrationsResponse['idps']> {
    const cfg = await this.setting<IdpConfigRow>('idp_config');
    const [googleSecret, microsoftSecret] = await Promise.all([
      this.oidcSecretMetadata('google'),
      this.oidcSecretMetadata('microsoft'),
    ]);
    return {
      google: {
        enabled: cfg?.google ? cfg.google.enabled !== false : false,
        clientId: cfg?.google?.clientId ?? null,
        hd: cfg?.google?.hd ?? null,
        clientSecret: googleSecret,
      },
      microsoft: {
        enabled: cfg?.microsoft ? cfg.microsoft.enabled !== false : false,
        clientId: cfg?.microsoft?.clientId ?? null,
        tenantId: cfg?.microsoft?.tenantId ?? null,
        clientSecret: microsoftSecret,
      },
    };
  }

  /** Local dev may carry OIDC secrets in .env — surface those as configured
   *  so the section reflects what the login flow will actually use. */
  private async oidcSecretMetadata(idp: 'google' | 'microsoft'): Promise<SecretMetadata> {
    const stored = await this.secrets.metadata(SECRET_NAMES.oidc(idp));
    if (stored.configured) return stored;
    if (!this.config.isAws && this.config.localIdpClientSecret(idp)) {
      return { configured: true, lastFour: null, updatedAt: null };
    }
    return stored;
  }

  async putIdp(
    idp: 'google' | 'microsoft',
    input: PutGoogleIdp | PutMicrosoftIdp,
  ): Promise<IntegrationsResponse['idps']> {
    const { clientSecret, ...fields } = input;

    // At-least-one-enabled enforcement (FR-180 AC): compute the post-write
    // state and reject if no provider would remain enabled and usable.
    const current = (await this.setting<IdpConfigRow>('idp_config')) ?? {};
    const next: IdpConfigRow = { ...current, [idp]: fields };
    const usable = await Promise.all(
      (['google', 'microsoft'] as const).map(async (name) => {
        const entry = next[name];
        if (!entry || entry.enabled === false) return false;
        return (await this.oidcSecretMetadata(name)).configured || (name === idp && !!clientSecret);
      }),
    );
    if (!usable.some(Boolean)) {
      throw new AppProblem(
        PROBLEM_TYPES.IDP_LAST_ENABLED,
        'At least one identity provider must remain enabled',
        HttpStatus.CONFLICT,
        'disabling this provider would leave no way to sign in',
      );
    }

    if (clientSecret) await this.secrets.put(SECRET_NAMES.oidc(idp), clientSecret);
    await this.prisma.transaction(async (client) => {
      await this.writeSetting(client, 'idp_config', next);
      await this.audit.record(client, {
        action: 'settings.idp_update',
        entityType: 'app_settings',
        before: { [idp]: current[idp] ?? null },
        after: { [idp]: { ...fields, ...changedMarker(clientSecret ? ['clientSecret'] : []) } },
      });
    });
    // Next login start re-resolves discovery + secret (D§7.1, no restart).
    this.idpConfig.invalidate();
    return this.idpsSection();
  }

  // ---------- Logging destination (FR-182) ----------

  private async loggingSection(): Promise<IntegrationsResponse['logging']> {
    const cfg = await this.setting<LoggingConfigRow>('logging_config');
    const exportStatus = await this.setting<{
      lastSuccessAt: string | null;
      lastError: string | null;
    }>('log_export_status');
    return {
      destination: cfg?.destination ?? 'CLOUDWATCH',
      retentionDays: cfg?.retentionDays ?? 90,
      smb: cfg?.smb ?? null,
      s3: cfg?.s3 ?? null,
      smbPassword: await this.secrets.metadata(SECRET_NAMES.logSmbPassword),
      s3SecretAccessKey: await this.secrets.metadata(SECRET_NAMES.logS3SecretAccessKey),
      lastExport: exportStatus ?? null,
    };
  }

  async putLogging(
    input: PutLogging,
  ): Promise<IntegrationsResponse['logging'] & { provisioning: ProbeResult }> {
    const smbPassword = input.smb?.password;
    const s3Secret = input.s3?.secretAccessKey;
    if (smbPassword) await this.secrets.put(SECRET_NAMES.logSmbPassword, smbPassword);
    if (s3Secret) await this.secrets.put(SECRET_NAMES.logS3SecretAccessKey, s3Secret);

    const fields: LoggingConfigRow = {
      destination: input.destination,
      retentionDays: input.retentionDays,
      smb: input.smb ? stripKey(input.smb, 'password') : undefined,
      s3: input.s3 ? stripKey(input.s3, 'secretAccessKey') : undefined,
    };

    await this.prisma.transaction(async (client) => {
      const before = await this.settingTx<LoggingConfigRow>(client, 'logging_config');
      await this.writeSetting(client, 'logging_config', fields);
      await this.audit.record(client, {
        action: 'settings.logging_update',
        entityType: 'app_settings',
        before: { ...(before ?? {}) },
        after: {
          ...fields,
          ...changedMarker([
            ...(smbPassword ? ['smbPassword'] : []),
            ...(s3Secret ? ['s3SecretAccessKey'] : []),
          ]),
        },
      });
    });

    // FR-182 #4: folder/log-group provisioning on successful configuration.
    // Best-effort: a provisioning failure is reported, not a save failure —
    // the export job re-attempts on every run.
    const provisioning = await this.provisioner.provision(
      input,
      s3Secret ?? (await this.secrets.read(SECRET_NAMES.logS3SecretAccessKey)),
    );
    return { ...(await this.loggingSection()), provisioning };
  }

  async testLogging(input: PutLogging): Promise<ProbeResult> {
    if (input.destination === 'CLOUDWATCH') {
      return this.config.isAws
        ? { ok: true, message: 'CloudWatch uses the task role; groups are provisioned on save' }
        : { ok: true, message: 'CloudWatch destination is a no-op outside AWS (local dev)' };
    }
    if (input.destination === 'SMB') {
      if (!input.smb) return { ok: false, message: 'SMB configuration missing' };
      const password = input.smb.password ?? (await this.secrets.read(SECRET_NAMES.logSmbPassword));
      return this.probes.smb(input.smb, password);
    }
    if (!input.s3) return { ok: false, message: 'S3 configuration missing' };
    const secret =
      input.s3.secretAccessKey ?? (await this.secrets.read(SECRET_NAMES.logS3SecretAccessKey));
    return this.probes.s3(input.s3, secret);
  }

  // ---------- app_settings helpers ----------

  private async setting<T>(key: string): Promise<T | null> {
    const res = await this.prisma.query(`SELECT value FROM app_settings WHERE key = $1`, [key]);
    return res.rowCount ? ((res.rows[0] as { value: T }).value ?? null) : null;
  }

  private async settingTx<T>(client: PoolClient, key: string): Promise<T | null> {
    const res = await client.query(`SELECT value FROM app_settings WHERE key = $1`, [key]);
    return res.rowCount ? ((res.rows[0] as { value: T }).value ?? null) : null;
  }

  private async writeSetting(client: PoolClient, key: string, value: unknown): Promise<void> {
    await client.query(
      `INSERT INTO app_settings (key, value, updated_at) VALUES ($1, $2::jsonb, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [key, JSON.stringify(value)],
    );
  }
}
