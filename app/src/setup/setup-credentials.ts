/**
 * Temporary elevated credentials for automatic setup (P8-10, FR-183 #7,
 * NFR-204/205, D§13a/§20).
 *
 * Held in PROCESS MEMORY ONLY, keyed by setup-session ID — deliberately
 * NOT on `req.session`, because sessions persist to the Postgres `session`
 * table and these values must never touch the database, Secrets Manager,
 * or logs. Single-container assumption holds during first-run setup (one
 * task, one wizard). Preferred form is an assumable role ARN — the task
 * role calls sts:AssumeRole (the role's trust policy names the task role);
 * fallback is temporary access keys. The STS session duration is capped at
 * the remaining setup-token lifetime (≤ the STS 12-hour ceiling), and the
 * store is discarded at setup completion, making the credentials unusable
 * afterwards even if the raw keys were long-lived.
 */
import { Injectable } from '@nestjs/common';

export interface TempCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  /** Epoch ms after which the entry is treated as gone. */
  expiresAt: number;
  source: 'ASSUMED_ROLE' | 'ACCESS_KEYS';
}

/** Seam for sts:AssumeRole so integration tests run without AWS. */
export const STS_CLIENT = Symbol('STS_CLIENT');
export interface StsClientLike {
  assumeRole(roleArn: string, durationSeconds: number): Promise<Omit<TempCredentials, 'source'>>;
}

export const defaultStsClient: StsClientLike = {
  async assumeRole(
    roleArn: string,
    durationSeconds: number,
  ): Promise<Omit<TempCredentials, 'source'>> {
    const { STSClient, AssumeRoleCommand } = await import('@aws-sdk/client-sts');
    const res = await new STSClient({}).send(
      new AssumeRoleCommand({
        RoleArn: roleArn,
        RoleSessionName: 'asset-mgr-automatic-setup',
        DurationSeconds: durationSeconds,
      }),
    );
    const c = res.Credentials;
    if (!c?.AccessKeyId || !c.SecretAccessKey || !c.SessionToken) {
      throw new Error('STS returned no credentials');
    }
    return {
      accessKeyId: c.AccessKeyId,
      secretAccessKey: c.SecretAccessKey,
      sessionToken: c.SessionToken,
      expiresAt: c.Expiration ? c.Expiration.getTime() : Date.now() + durationSeconds * 1000,
    };
  },
};

@Injectable()
export class SetupCredentialStore {
  private readonly entries = new Map<string, TempCredentials>();

  put(sessionId: string, credentials: TempCredentials): void {
    this.entries.set(sessionId, credentials);
  }

  get(sessionId: string): TempCredentials | null {
    const entry = this.entries.get(sessionId);
    if (!entry) return null;
    if (Date.now() >= entry.expiresAt) {
      this.entries.delete(sessionId);
      return null;
    }
    return entry;
  }

  /** Completion / abort: every held credential is discarded (NFR-205). */
  clearAll(): void {
    this.entries.clear();
  }

  get size(): number {
    return this.entries.size;
  }
}
