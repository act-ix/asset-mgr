/**
 * System Settings — integrations API client (P8-04, FR-180/181/182, D§13).
 * Secret fields are write-only: the API returns only
 * { configured, lastFour, updatedAt } for anything sensitive.
 */
import { apiGet, apiPost, apiPut } from '@/lib/api';

export interface SecretMetadata {
  configured: boolean;
  lastFour: string | null;
  updatedAt: string | null;
}

export interface ProbeResult {
  ok: boolean;
  message: string;
}

export type AiProvider = 'openai' | 'anthropic' | 'gemini';
export const AI_PROVIDERS: { id: AiProvider; label: string }[] = [
  { id: 'openai', label: 'OpenAI' },
  { id: 'anthropic', label: 'Anthropic' },
  { id: 'gemini', label: 'Google Gemini' },
];

export interface DatabaseSection {
  host?: string;
  port?: number;
  database?: string;
  username?: string;
  sslMode?: 'disable' | 'require' | 'verify-full';
  poolSize?: number;
  password: SecretMetadata;
}

export interface SyncStatus {
  lastSuccessAt: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
  consecutiveFailures: number;
}

export interface WorkspaceSection {
  domain: string | null;
  delegatedAdmin: string | null;
  syncHourUtc: number;
  serviceAccountKey: SecretMetadata;
  syncStatus: SyncStatus;
}

export interface IdpEntry {
  enabled: boolean;
  clientId: string | null;
  hd?: string | null;
  tenantId?: string | null;
  clientSecret: SecretMetadata;
}

export interface IdpsSection {
  google: IdpEntry;
  microsoft: IdpEntry;
}

export type LogDestination = 'CLOUDWATCH' | 'SMB' | 'S3';

export interface SmbConfig {
  host: string;
  share: string;
  /** Log path (base directory) — required: all log-type folders live under it. */
  basePath: string;
  domain?: string;
  username: string;
  password?: string; // write-only
}

export interface S3Config {
  bucket: string;
  region: string;
  /** Log path (key prefix) — required: all log-type folders live under it. */
  prefix: string;
  credentialSource: 'TASK_ROLE' | 'ROLE_ARN' | 'ACCESS_KEYS';
  roleArn?: string;
  accessKeyId?: string;
  secretAccessKey?: string; // write-only
}

export interface LoggingSection {
  destination: LogDestination;
  retentionDays: number;
  smb: Omit<SmbConfig, 'password'> | null;
  s3: Omit<S3Config, 'secretAccessKey'> | null;
  smbPassword: SecretMetadata;
  s3SecretAccessKey: SecretMetadata;
  lastExport: { lastSuccessAt: string | null; lastError: string | null } | null;
}

export interface IntegrationsResponse {
  ai: Record<AiProvider, SecretMetadata>;
  database: DatabaseSection;
  workspace: WorkspaceSection;
  idps: IdpsSection;
  logging: LoggingSection;
}

export const fetchIntegrations = (): Promise<IntegrationsResponse> =>
  apiGet('/api/v1/settings/integrations');

export const putAiKey = (provider: AiProvider, apiKey: string): Promise<SecretMetadata> =>
  apiPut(`/api/v1/settings/ai/${provider}`, { apiKey });

export const testAi = (provider: AiProvider, apiKey?: string): Promise<ProbeResult> =>
  apiPost(`/api/v1/settings/ai/${provider}/test`, apiKey ? { apiKey } : {});

export interface PutDatabaseBody {
  host: string;
  port: number;
  database: string;
  username: string;
  sslMode: string;
  poolSize: number;
  password?: string;
}

export const putDatabase = (body: PutDatabaseBody): Promise<DatabaseSection> =>
  apiPut('/api/v1/settings/database', body);

export const testDatabase = (body: PutDatabaseBody): Promise<ProbeResult> =>
  apiPost('/api/v1/settings/database/test', body);

export interface PutWorkspaceBody {
  domain: string;
  delegatedAdmin: string;
  syncHourUtc: number;
  serviceAccountKey?: string;
}

export const putWorkspace = (body: PutWorkspaceBody): Promise<WorkspaceSection> =>
  apiPut('/api/v1/settings/workspace', body);

export interface SyncNowResponse {
  started: boolean;
  result: { upserted: number; deactivated: number; flaggedAssets: number } | null;
}

export const syncWorkspaceNow = (): Promise<SyncNowResponse> =>
  apiPost('/api/v1/settings/workspace/sync', {});

export interface PutIdpBody {
  enabled: boolean;
  clientId: string;
  hd?: string;
  tenantId?: string;
  clientSecret?: string;
}

export const putIdp = (idp: 'google' | 'microsoft', body: PutIdpBody): Promise<IdpsSection> =>
  apiPut(`/api/v1/settings/idps/${idp}`, body);

export interface PutLoggingBody {
  destination: LogDestination;
  retentionDays: number;
  smb?: SmbConfig;
  s3?: S3Config;
}

export const putLogging = (
  body: PutLoggingBody,
): Promise<LoggingSection & { provisioning: ProbeResult }> =>
  apiPut('/api/v1/settings/logging', body);

export const testLogging = (body: PutLoggingBody): Promise<ProbeResult> =>
  apiPost('/api/v1/settings/logging/test', body);

/** Placeholder shown for a configured write-only secret (never the value). */
export const secretPlaceholder = (meta: SecretMetadata): string =>
  meta.configured
    ? `Configured${meta.lastFour ? ` (…${meta.lastFour})` : ''} — enter to replace`
    : '';
