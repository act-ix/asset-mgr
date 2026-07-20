import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import * as oidc from 'openid-client';
import { z } from 'zod';
import { ConfigService } from '../config/config.service';
import { PrismaService } from '../prisma/prisma.service';

export type IdpName = 'google' | 'microsoft';

/** Non-secret IdP fields stored in app_settings.idp_config (D§7.1, FR-180 #6). */
const idpConfigSchema = z
  .object({
    google: z
      .object({
        clientId: z.string().min(1),
        // Optional Google Workspace domain restriction (hd claim check).
        hd: z.string().min(1).optional(),
      })
      .optional(),
    microsoft: z
      .object({
        clientId: z.string().min(1),
        // Tenant-specific issuer — never 'common' (D§7.1).
        tenantId: z.string().min(1),
      })
      .optional(),
  })
  .strict();

export type IdpConfig = z.infer<typeof idpConfigSchema>;

export interface ResolvedProvider {
  idp: IdpName;
  issuer: string;
  clientId: string;
  hd?: string;
  /** Microsoft only: the configured Entra tenant (D§7.1 tenant restriction). */
  tenantId?: string;
  configuration: oidc.Configuration;
}

const SECRET_CACHE_TTL_MS = 60_000;

/**
 * Runtime-configurable OIDC (D§7.1): non-secret fields are re-read from
 * app_settings on every login start and client secrets come from Secrets
 * Manager (AWS) or .env (local). Discovery results are cached keyed by
 * issuer + clientId + secret hash, so a settings change simply misses the
 * cache and takes effect without a task restart (P3-02 AC); `invalidate()`
 * exists for settings writes that want an immediate hard reset.
 */
@Injectable()
export class IdpConfigService {
  private discoveryCache = new Map<string, Promise<oidc.Configuration>>();
  private secretCache = new Map<string, { value: string; readAt: number }>();

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  /** Called by settings writes (FR-180 #6) — next login re-resolves everything. */
  invalidate(): void {
    this.discoveryCache.clear();
    this.secretCache.clear();
  }

  /** Null when the provider is not configured (boot-without-IdP path, D§7.1). */
  async resolve(idp: IdpName): Promise<ResolvedProvider | null> {
    const settings = await this.loadIdpConfig();
    const entry = settings?.[idp];
    if (!entry) return null;

    const secret = await this.clientSecret(idp);
    if (!secret) return null;

    const issuer =
      idp === 'google'
        ? 'https://accounts.google.com'
        : `https://login.microsoftonline.com/${(entry as { tenantId: string }).tenantId}/v2.0`;

    const cacheKey = `${issuer}|${entry.clientId}|${createHash('sha256').update(secret).digest('hex')}`;
    let configuration = this.discoveryCache.get(cacheKey);
    if (!configuration) {
      configuration = oidc.discovery(new URL(issuer), entry.clientId, secret);
      this.discoveryCache.set(cacheKey, configuration);
      // A failed discovery must not poison the cache.
      configuration.catch(() => this.discoveryCache.delete(cacheKey));
    }

    return {
      idp,
      issuer,
      clientId: entry.clientId,
      hd: idp === 'google' ? (entry as { hd?: string }).hd : undefined,
      tenantId: idp === 'microsoft' ? (entry as { tenantId: string }).tenantId : undefined,
      configuration: await configuration,
    };
  }

  private async loadIdpConfig(): Promise<IdpConfig | null> {
    const res = await this.prisma.query(`SELECT value FROM app_settings WHERE key = 'idp_config'`);
    if (res.rowCount === 0) return null;
    const parsed = idpConfigSchema.safeParse((res.rows[0] as { value: unknown }).value);
    return parsed.success ? parsed.data : null;
  }

  private async clientSecret(idp: IdpName): Promise<string | undefined> {
    if (!this.config.isAws) return this.config.localIdpClientSecret(idp);

    const secretId = `${this.config.secretsPrefix!}/oidc-${idp}`;
    const cached = this.secretCache.get(secretId);
    if (cached && Date.now() - cached.readAt < SECRET_CACHE_TTL_MS) return cached.value;

    const { SecretsManagerClient, GetSecretValueCommand } =
      await import('@aws-sdk/client-secrets-manager');
    try {
      const res = await new SecretsManagerClient({}).send(
        new GetSecretValueCommand({ SecretId: secretId }),
      );
      if (!res.SecretString) return undefined;
      this.secretCache.set(secretId, { value: res.SecretString, readAt: Date.now() });
      return res.SecretString;
    } catch {
      // Empty shell (no version yet) or transient SM failure — treat as
      // not-configured; the login route reports auth/idp-not-configured.
      return undefined;
    }
  }
}
