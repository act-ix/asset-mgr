import { Injectable } from '@nestjs/common';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { z } from 'zod';

/**
 * Runtime configuration (P2-04, D§13 / NFR-204).
 *
 * AWS: the ECS task definition carries only non-secret values in plain
 * `environment` (host, port, names, the Secrets Manager prefix); secret
 * material arrives either via the task definition `secrets` field (ARN
 * resolved by ECS at task start) or is read on demand through the task role.
 * Nothing here ever needs a secret in plain environment.
 *
 * Local: values come from a gitignored `.env` (parsed with Node's native
 * util.parseEnv — no dotenv dependency, and process.env is never mutated;
 * real environment variables always override the file).
 */
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.string().min(1).default('postgresql://app:app@localhost:5432/assetmgr'),
  // Session-cookie signing secret (D§7.2). In AWS the boot entrypoint
  // resolves it from Secrets Manager before the app loads; locally it comes
  // from .env / compose. Required in production — the insecure default only
  // ever applies to local dev/test.
  SESSION_SECRET: z.string().min(16).default('insecure-local-dev-session-secret'),
  // Canonical application origin (OIDC redirect URIs, CSRF Origin checks —
  // D§7.1/7.4). Set per environment by Terraform; localhost for dev.
  APP_ORIGIN: z.url().default('http://localhost:3000'),
  // Local-dev stand-ins for the oidc-* Secrets Manager shells (AWS resolves
  // these from Secrets Manager at login time, never from env — FR-180 #6).
  OIDC_GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),
  OIDC_MICROSOFT_CLIENT_SECRET: z.string().min(1).optional(),
  // Present only in AWS (set by Terraform on the task definition).
  SECRETS_PREFIX: z.string().min(1).optional(),
  AWS_REGION: z.string().min(1).optional(),
  // Attachments bucket name (FR-122, D§12) — non-secret; set by Terraform in
  // AWS. The local default keeps presigning testable offline (signing is
  // pure crypto); local uploads to it simply won't resolve.
  ATTACHMENTS_BUCKET: z.string().min(1).default('asset-mgr-local-attachments'),
  // Digest sender (FR-143, D§10 step 3) — non-secret; set by Terraform in
  // AWS (no-reply@avroassets.com, stakeholder decision 2026-07-17). Unset
  // locally: the email step logs and skips instead of calling SES.
  NOTIFY_FROM_EMAIL: z.email().optional(),
  // CloudWatch log-group prefix — injected by the ECS task definition from
  // the Terraform `log_prefix` so app and infra scope the SAME group family
  // (stakeholder CR 2026-07-23 resolving the /asset-mgr vs /ecs/asset-mgmt
  // mismatch). Groups are `${prefix}/app` (container stdout, infra-created)
  // and `${prefix}/audit` (app-provisioned, fixed 1-year retention).
  LOG_GROUP_PREFIX: z.string().min(1).optional(),
});

export type AppEnv = z.infer<typeof envSchema>;

export function loadEnv(
  source: NodeJS.ProcessEnv = process.env,
  envFile: string = join(process.cwd(), '.env'),
): AppEnv {
  let fileVars: NodeJS.ProcessEnv = {};
  if (source.NODE_ENV !== 'production' && existsSync(envFile)) {
    try {
      fileVars = parseEnv(readFileSync(envFile, 'utf8'));
    } catch {
      // Malformed .env: fall through to validation against the real env.
    }
  }
  const defined = Object.fromEntries(
    Object.entries(source).filter(([, v]) => v !== undefined && v !== ''),
  );
  const parsed = envSchema.safeParse({ ...fileVars, ...defined });
  if (!parsed.success) {
    // Fail the boot loudly with field names only — never values (NFR-225 #6).
    const fields = parsed.error.issues.map((i) => i.path.join('.')).join(', ');
    throw new Error(`invalid runtime configuration: ${fields}`);
  }
  if (parsed.data.NODE_ENV === 'production' && defined.SESSION_SECRET === undefined) {
    throw new Error('invalid runtime configuration: SESSION_SECRET (required in production)');
  }
  return parsed.data;
}

@Injectable()
export class ConfigService {
  private readonly env: AppEnv = loadEnv();

  get nodeEnv(): AppEnv['NODE_ENV'] {
    return this.env.NODE_ENV;
  }

  get port(): number {
    return this.env.PORT;
  }

  get databaseUrl(): string {
    return this.env.DATABASE_URL;
  }

  /** Session-cookie signing secret (D§7.2). Never log this. */
  get sessionSecret(): string {
    return this.env.SESSION_SECRET;
  }

  /** Canonical origin for redirect URIs and Origin validation. */
  get appOrigin(): string {
    return this.env.APP_ORIGIN;
  }

  /** Local-dev only: OIDC client secret from .env (AWS uses Secrets Manager). */
  localIdpClientSecret(idp: 'google' | 'microsoft'): string | undefined {
    return idp === 'google'
      ? this.env.OIDC_GOOGLE_CLIENT_SECRET
      : this.env.OIDC_MICROSOFT_CLIENT_SECRET;
  }

  /** Secrets Manager name prefix (e.g. `asset-mgr/dev`); absent locally. */
  get secretsPrefix(): string | undefined {
    return this.env.SECRETS_PREFIX;
  }

  /** True when running in an AWS environment (ECS-injected config present). */
  get isAws(): boolean {
    return this.env.SECRETS_PREFIX !== undefined;
  }

  /** Deployment environment name (log-group paths, export folder structure —
   *  FR-182 #4): the SECRETS_PREFIX tail in AWS (`asset-mgr/dev` → `dev`),
   *  NODE_ENV locally. */
  get environmentName(): string {
    const prefix = this.env.SECRETS_PREFIX;
    if (prefix) return prefix.split('/').pop() ?? prefix;
    return this.env.NODE_ENV;
  }

  /** S3 bucket for attachment objects (FR-122, D§12). */
  get attachmentsBucket(): string {
    return this.env.ATTACHMENTS_BUCKET;
  }

  /** AWS region (ECS-injected; local fallback for offline presigning). */
  get awsRegion(): string {
    return this.env.AWS_REGION ?? 'us-east-1';
  }

  /** CloudWatch log-group prefix (D§18): Terraform-injected in AWS so the
   *  app addresses the groups the awslogs driver actually writes to;
   *  environment-derived fallback for local dev. */
  get logGroupPrefix(): string {
    return this.env.LOG_GROUP_PREFIX ?? `/asset-mgr/${this.environmentName}`;
  }

  /** Digest sender address (FR-143); null disables email sending (local). */
  get notifyFromEmail(): string | null {
    return this.env.NOTIFY_FROM_EMAIL ?? null;
  }
}
