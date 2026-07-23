import { Injectable } from '@nestjs/common';
import { ConfigService } from '../config/config.service';
import { logger } from '../common/logging/logger';

/**
 * Secret storage abstraction (P8-04, NFR-204, D§13). All System Settings
 * secret writes go through this interface: AWS binds Secrets Manager via the
 * task role (PutSecretValue scoped to the app's ARN prefix); local dev binds
 * an in-process store so integrations are fully functional after entering
 * credentials, without ever persisting secret material to disk or database.
 *
 * `read` is for internal consumers only (probes, OIDC, directory client) —
 * secret values never reach a response body. API reads use `metadata`, which
 * returns only { configured, lastFour, updatedAt } (FR-180, AGENTS §4).
 */
export const SECRET_STORE = Symbol('SECRET_STORE');

export interface SecretMetadata {
  configured: boolean;
  lastFour: string | null;
  updatedAt: string | null;
}

export interface SecretStore {
  put(name: string, value: string): Promise<void>;
  /** Full value — internal use only; never echo into responses or logs. */
  read(name: string): Promise<string | null>;
  metadata(name: string): Promise<SecretMetadata>;
}

const lastFourOf = (value: string): string | null => (value.length >= 8 ? value.slice(-4) : null);

/** AWS Secrets Manager store: names are `${SECRETS_PREFIX}/${name}`.
 *  Verify-or-create on write so it works against both Terraform-created
 *  secret shells and fresh names (D§13a idempotence rule). */
@Injectable()
export class AwsSecretStore implements SecretStore {
  constructor(private readonly config: ConfigService) {}

  private id(name: string): string {
    return `${this.config.secretsPrefix ?? 'asset-mgr/local'}/${name}`;
  }

  async put(name: string, value: string): Promise<void> {
    const {
      SecretsManagerClient,
      PutSecretValueCommand,
      CreateSecretCommand,
      ResourceNotFoundException,
    } = await import('@aws-sdk/client-secrets-manager');
    const client = new SecretsManagerClient({});
    try {
      await client.send(
        new PutSecretValueCommand({ SecretId: this.id(name), SecretString: value }),
      );
    } catch (err) {
      if (err instanceof ResourceNotFoundException) {
        await client.send(new CreateSecretCommand({ Name: this.id(name), SecretString: value }));
        return;
      }
      throw err;
    }
  }

  async read(name: string): Promise<string | null> {
    const { SecretsManagerClient, GetSecretValueCommand } =
      await import('@aws-sdk/client-secrets-manager');
    try {
      const res = await new SecretsManagerClient({}).send(
        new GetSecretValueCommand({ SecretId: this.id(name) }),
      );
      return res.SecretString ?? null;
    } catch {
      // Empty shell (no version yet), missing secret, or transient SM
      // failure — all read as not-configured.
      return null;
    }
  }

  async metadata(name: string): Promise<SecretMetadata> {
    const { SecretsManagerClient, GetSecretValueCommand } =
      await import('@aws-sdk/client-secrets-manager');
    try {
      const res = await new SecretsManagerClient({}).send(
        new GetSecretValueCommand({ SecretId: this.id(name) }),
      );
      if (!res.SecretString) return { configured: false, lastFour: null, updatedAt: null };
      return {
        configured: true,
        lastFour: lastFourOf(res.SecretString),
        updatedAt: res.CreatedDate?.toISOString() ?? null,
      };
    } catch {
      return { configured: false, lastFour: null, updatedAt: null };
    }
  }
}

/**
 * Local/dev store: process memory only. Values are intentionally NOT
 * persisted anywhere (no file, no database — NFR-204); a restart requires
 * re-entering credentials, which is the accepted local-dev tradeoff.
 */
@Injectable()
export class LocalSecretStore implements SecretStore {
  private readonly values = new Map<string, { value: string; updatedAt: string }>();

  put(name: string, value: string): Promise<void> {
    this.values.set(name, { value, updatedAt: new Date().toISOString() });
    logger.info({ event: 'secret_updated', name }, 'local secret updated'); // name only — never the value
    return Promise.resolve();
  }

  read(name: string): Promise<string | null> {
    return Promise.resolve(this.values.get(name)?.value ?? null);
  }

  metadata(name: string): Promise<SecretMetadata> {
    const entry = this.values.get(name);
    return Promise.resolve(
      entry
        ? { configured: true, lastFour: lastFourOf(entry.value), updatedAt: entry.updatedAt }
        : { configured: false, lastFour: null, updatedAt: null },
    );
  }
}
