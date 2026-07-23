/**
 * Export destination + log source seams for the log rotation job (P8-08,
 * NFR-227, D§18). The job depends on these two interfaces only, so
 * integration tests run against in-memory fixtures while production binds
 * CloudWatch (source) and S3 / SMB (destination) — the same credential
 * plumbing as the FR-182 probes.
 */
import { logger } from '../common/logging/logger';

/** A destination file path is relative to the administrator-defined base
 *  path (FR-182 #4 as amended 2026-07-23: one folder per log type),
 *  e.g. `audit/2026/07/audit-2026-07-21.ndjson.gz`. */
export interface ExportDestination {
  exists(relPath: string): Promise<boolean>;
  /** Write the gzipped NDJSON file (SSE requested on S3 — NFR-227 #5). */
  write(relPath: string, body: Buffer): Promise<void>;
}

/** Reads one UTC day of events for one log group as NDJSON lines. */
export interface LogEventSource {
  readDay(kind: 'application' | 'audit', dayIso: string): Promise<string[]>;
}

export interface S3DestinationConfig {
  bucket: string;
  region: string;
  prefix?: string;
  credentialSource: 'TASK_ROLE' | 'ROLE_ARN' | 'ACCESS_KEYS';
  roleArn?: string;
  accessKeyId?: string;
}

/** S3 destination: name-based idempotence via HeadObject; writes request
 *  server-side encryption (NFR-227 #5). Credential sourcing mirrors the
 *  FR-182 #2 probe (task role / assumed role / access keys). */
export class S3ExportDestination implements ExportDestination {
  constructor(
    private readonly cfg: S3DestinationConfig,
    private readonly secretAccessKey: string | null,
  ) {}

  private key(relPath: string): string {
    const base = this.cfg.prefix ? `${this.cfg.prefix.replace(/\/+$/, '')}/` : '';
    return `${base}${relPath}`;
  }

  private async client(): Promise<import('@aws-sdk/client-s3').S3Client> {
    const { S3Client } = await import('@aws-sdk/client-s3');
    let credentials;
    if (this.cfg.credentialSource === 'ACCESS_KEYS') {
      if (!this.cfg.accessKeyId || !this.secretAccessKey)
        throw new Error('S3 access keys are not configured');
      credentials = { accessKeyId: this.cfg.accessKeyId, secretAccessKey: this.secretAccessKey };
    } else if (this.cfg.credentialSource === 'ROLE_ARN') {
      if (!this.cfg.roleArn) throw new Error('S3 role ARN is not configured');
      const { fromTemporaryCredentials } = await import('@aws-sdk/credential-providers');
      credentials = fromTemporaryCredentials({
        params: { RoleArn: this.cfg.roleArn, RoleSessionName: 'asset-mgr-log-export' },
      });
    }
    return new S3Client({ region: this.cfg.region, credentials });
  }

  async exists(relPath: string): Promise<boolean> {
    const { HeadObjectCommand } = await import('@aws-sdk/client-s3');
    try {
      await (
        await this.client()
      ).send(new HeadObjectCommand({ Bucket: this.cfg.bucket, Key: this.key(relPath) }));
      return true;
    } catch (err) {
      const name = (err as { name?: string }).name;
      if (name === 'NotFound' || name === 'NoSuchKey' || name === '404') return false;
      // 403 without s3:ListBucket also surfaces missing keys as AccessDenied?
      // No — HeadObject on a missing key returns 404 when GetObject is
      // granted on the prefix (the FR-182 write-only policy includes it).
      throw err;
    }
  }

  async write(relPath: string, body: Buffer): Promise<void> {
    const { PutObjectCommand } = await import('@aws-sdk/client-s3');
    await (
      await this.client()
    ).send(
      new PutObjectCommand({
        Bucket: this.cfg.bucket,
        Key: this.key(relPath),
        Body: body,
        ContentType: 'application/x-ndjson',
        ContentEncoding: 'gzip',
        ServerSideEncryption: 'AES256', // NFR-227 #5: SSE requested on write
      }),
    );
  }
}

export interface SmbDestinationConfig {
  host: string;
  share: string;
  basePath?: string;
  domain?: string;
  username: string;
}

/** SMB destination via `@marsaud/smb2` (D§18). Creates missing year/month
 *  directories on each run (FR-182 #4: provisioning re-checked by every
 *  export run). Paths use backslashes per SMB convention. */
export class SmbExportDestination implements ExportDestination {
  constructor(
    private readonly cfg: SmbDestinationConfig,
    private readonly password: string | null,
  ) {}

  private async client(): Promise<import('@marsaud/smb2')> {
    if (!this.password) throw new Error('SMB password is not configured');
    const { default: SMB2 } = await import('@marsaud/smb2');
    return new SMB2({
      share: `\\\\${this.cfg.host}\\${this.cfg.share}`,
      domain: this.cfg.domain ?? 'WORKGROUP',
      username: this.cfg.username,
      password: this.password,
      autoCloseTimeout: 0,
    });
  }

  private smbPath(relPath: string): string {
    const base = this.cfg.basePath?.replace(/^[/\\]+|[/\\]+$/g, '');
    return [base, relPath.replace(/\//g, '\\')].filter(Boolean).join('\\');
  }

  async exists(relPath: string): Promise<boolean> {
    const client = await this.client();
    try {
      return await new Promise<boolean>((resolve, reject) =>
        client.exists(this.smbPath(relPath), (err, exists) =>
          err ? reject(err) : resolve(exists === true),
        ),
      );
    } finally {
      this.disconnect(client);
    }
  }

  async write(relPath: string, body: Buffer): Promise<void> {
    const client = await this.client();
    const call = (fn: (cb: (err: Error | null) => void) => void): Promise<void> =>
      new Promise((resolve, reject) => fn((err) => (err ? reject(err) : resolve())));
    try {
      // Verify-or-create each directory segment (idempotent).
      const dir = this.smbPath(relPath).split('\\').slice(0, -1);
      for (let i = 1; i <= dir.length; i++) {
        const segment = dir.slice(0, i).join('\\');
        if (!segment) continue;
        try {
          await call((cb) => client.mkdir(segment, cb));
        } catch {
          // exists — fine
        }
      }
      await call((cb) => client.writeFile(this.smbPath(relPath), body, cb));
    } finally {
      this.disconnect(client);
    }
  }

  private disconnect(client: { disconnect(): void }): void {
    try {
      client.disconnect();
    } catch {
      // already closed
    }
  }
}

/** CloudWatch Logs source: pages FilterLogEvents over the UTC-day window.
 *  Events export as-is — pino lines are already redacted (NFR-225 #6), and
 *  exported copies inherit that guarantee (NFR-227 #5). */
export class CloudWatchLogSource implements LogEventSource {
  constructor(private readonly groupName: (kind: 'application' | 'audit') => string) {}

  async readDay(kind: 'application' | 'audit', dayIso: string): Promise<string[]> {
    const { CloudWatchLogsClient, FilterLogEventsCommand, ResourceNotFoundException } =
      await import('@aws-sdk/client-cloudwatch-logs');
    const client = new CloudWatchLogsClient({});
    const start = Date.parse(`${dayIso}T00:00:00.000Z`);
    const end = start + 86_400_000;
    const lines: string[] = [];
    let nextToken: string | undefined;
    try {
      do {
        const res = await client.send(
          new FilterLogEventsCommand({
            logGroupName: this.groupName(kind),
            startTime: start,
            endTime: end - 1,
            nextToken,
          }),
        );
        for (const event of res.events ?? []) {
          if (event.message !== undefined) lines.push(event.message.replace(/\n$/, ''));
        }
        nextToken = res.nextToken;
      } while (nextToken);
    } catch (err) {
      if (err instanceof ResourceNotFoundException) {
        // Group not created yet (fresh env before first provision) — treat
        // as an empty day rather than failing the whole run.
        logger.warn({ event: 'log_export_group_missing', kind }, 'log group missing; empty day');
        return [];
      }
      throw err;
    }
    return lines;
  }
}
