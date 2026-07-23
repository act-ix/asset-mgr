import { Injectable } from '@nestjs/common';
import { ConfigService } from '../config/config.service';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Directory API abstraction (P8-03, FR-170, D§9). The sync algorithm talks
 * to this interface; production binds the googleapis Admin SDK client and
 * the fixture-driven integration tests bind an in-memory fake — the AC's
 * "fixture-driven test" is exactly a provider override of this token.
 */

export const DIRECTORY_CLIENT = Symbol('DIRECTORY_CLIENT');

export interface DirectoryUser {
  googleId: string;
  primaryEmail: string;
  fullName: string;
  orgUnitPath: string | null;
  suspended: boolean;
}

export interface DirectoryPage {
  users: DirectoryUser[];
  nextPageToken?: string;
}

export interface DirectoryClient {
  /** One page of domain users (D§9 step 1: users.list, maxResults 500). */
  listUsers(pageToken?: string): Promise<DirectoryPage>;
}

/** `workspace_config` app_settings shape (written by P8-04 System Settings;
 *  the service-account key itself lives in Secrets Manager only). */
export interface WorkspaceConfig {
  domain: string;
  delegatedAdmin: string;
}

export class WorkspaceNotConfiguredError extends Error {
  constructor(detail: string) {
    super(`Google Workspace sync is not configured: ${detail}`);
  }
}

/**
 * Production client: googleapis Admin SDK Directory `users.list` with a
 * domain-wide-delegation service account impersonating the delegated
 * admin, read-only scope (FR-170). The JSON key is fetched from Secrets
 * Manager at call time and held only in memory — never persisted to the
 * database or logs (D§9).
 */
@Injectable()
export class GoogleDirectoryClient implements DirectoryClient {
  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  async listUsers(pageToken?: string): Promise<DirectoryPage> {
    const cfg = await this.workspaceConfig();
    const key = await this.serviceAccountKey();

    const { google } = await import('googleapis');
    const auth = new google.auth.JWT({
      email: key.client_email,
      key: key.private_key,
      scopes: ['https://www.googleapis.com/auth/admin.directory.user.readonly'],
      subject: cfg.delegatedAdmin,
    });
    const admin = google.admin({ version: 'directory_v1', auth });
    const res = await admin.users.list({
      domain: cfg.domain,
      maxResults: 500,
      pageToken,
      orderBy: 'email',
    });
    const users = (res.data.users ?? []).flatMap((u): DirectoryUser[] =>
      u.id && u.primaryEmail
        ? [
            {
              googleId: u.id,
              primaryEmail: u.primaryEmail,
              fullName: u.name?.fullName ?? u.primaryEmail,
              orgUnitPath: u.orgUnitPath ?? null,
              suspended: u.suspended ?? false,
            },
          ]
        : [],
    );
    return { users, nextPageToken: res.data.nextPageToken ?? undefined };
  }

  private async workspaceConfig(): Promise<WorkspaceConfig> {
    const res = await this.prisma.query(
      `SELECT value FROM app_settings WHERE key = 'workspace_config'`,
    );
    const value = (res.rows[0] as { value?: Partial<WorkspaceConfig> } | undefined)?.value;
    if (!value?.domain || !value.delegatedAdmin) {
      throw new WorkspaceNotConfiguredError('domain and delegated admin missing (System Settings)');
    }
    return { domain: value.domain, delegatedAdmin: value.delegatedAdmin };
  }

  private async serviceAccountKey(): Promise<{ client_email: string; private_key: string }> {
    if (!this.config.isAws) {
      throw new WorkspaceNotConfiguredError('service-account key requires Secrets Manager (AWS)');
    }
    const { SecretsManagerClient, GetSecretValueCommand } =
      await import('@aws-sdk/client-secrets-manager');
    const secretId = `${this.config.secretsPrefix!}/workspace-sa-key`;
    let secret: string | undefined;
    try {
      const res = await new SecretsManagerClient({}).send(
        new GetSecretValueCommand({ SecretId: secretId }),
      );
      secret = res.SecretString;
    } catch {
      secret = undefined;
    }
    if (!secret) {
      throw new WorkspaceNotConfiguredError('service-account key not uploaded');
    }
    const parsed = JSON.parse(secret) as { client_email?: string; private_key?: string };
    if (!parsed.client_email || !parsed.private_key) {
      throw new WorkspaceNotConfiguredError('service-account key is not a valid JSON key file');
    }
    return { client_email: parsed.client_email, private_key: parsed.private_key };
  }
}
