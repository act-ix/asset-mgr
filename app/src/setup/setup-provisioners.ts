/**
 * Setup-step provisioners (P8-09, FR-183 #3/#5, FR-184 #3, D§13a).
 *
 * All provisioners are verify-or-create idempotent — they must never fail
 * on resources Terraform already created (AGENTS §5). AWS paths run to the
 * SDK client boundary; outside AWS (local dev, integration tests) they
 * return explicit skip results so the wizard remains fully walkable and the
 * same code paths go live once real credentials/infrastructure exist.
 */
import { Inject, Injectable } from '@nestjs/common';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { logger } from '../common/logging/logger';
import { ConfigService } from '../config/config.service';
import { PrismaService } from '../prisma/prisma.service';

export interface CheckResult {
  id: string;
  label: string;
  status: 'ok' | 'failed' | 'skipped';
  detail: string;
}

export interface MigrationStatus {
  applied: number;
  available: number;
  pending: string[];
  current: boolean;
}

/** Seam for `prisma migrate deploy` (FR-184 #3 consent-initialize): the
 *  real runner shells out exactly like the boot entrypoint (D§15.3);
 *  tests substitute a recorder. */
export const MIGRATION_RUNNER = Symbol('MIGRATION_RUNNER');
export interface MigrationRunner {
  deploy(): Promise<{ ok: boolean; output: string }>;
}

export const defaultMigrationRunner: MigrationRunner = {
  deploy(): Promise<{ ok: boolean; output: string }> {
    return new Promise((resolve) => {
      // Same mechanism as the container entrypoint (D§15.3). Command and
      // args are fixed strings — nothing user-controlled reaches the shell.
      import('node:child_process')
        .then(({ spawn }) => {
          const child = spawn('npx', ['prisma', 'migrate', 'deploy'], {
            stdio: ['ignore', 'pipe', 'pipe'],
          });
          let output = '';
          child.stdout.on('data', (d: Buffer) => (output += d.toString()));
          child.stderr.on('data', (d: Buffer) => (output += d.toString()));
          child.on('close', (code) => resolve({ ok: code === 0, output: output.slice(0, 4000) }));
        })
        .catch((err: Error) => resolve({ ok: false, output: err.message }));
    });
  },
};

@Injectable()
export class SetupProvisioners {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    @Inject(MIGRATION_RUNNER) private readonly migrations: MigrationRunner,
  ) {}

  /** Consent-initialize (FR-184 #3): apply pending migrations. */
  migrateDeploy(): Promise<{ ok: boolean; output: string }> {
    return this.migrations.deploy();
  }

  /** Migration state: applied rows in `_prisma_migrations` vs. the
   *  migrations directory baked into the image (D§15.3). */
  async migrationStatus(): Promise<MigrationStatus> {
    const dir = join(process.cwd(), 'prisma', 'migrations');
    const available = existsSync(dir)
      ? readdirSync(dir, { withFileTypes: true })
          .filter((e) => e.isDirectory())
          .map((e) => e.name)
          .sort()
      : [];
    let applied: string[] = [];
    try {
      const res = await this.prisma.query(
        `SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL`,
      );
      applied = (res.rows as { migration_name: string }[]).map((r) => r.migration_name);
    } catch {
      // Table absent = fresh database, nothing applied yet (FR-184 #3).
    }
    const pending = available.filter((name) => !applied.includes(name));
    return {
      applied: applied.length,
      available: available.length,
      pending,
      current: pending.length === 0 && available.length > 0,
    };
  }

  /** "Let's Get Started" live detection + environment-check step (FR-183 #3). */
  async environmentChecks(): Promise<CheckResult[]> {
    const checks: CheckResult[] = [];

    try {
      await this.prisma.query('SELECT 1');
      const migrations = await this.migrationStatus();
      checks.push({
        id: 'database',
        label: 'Database reachable',
        status: 'ok',
        detail: migrations.current
          ? `connected; schema current (${migrations.applied} migrations applied)`
          : `connected; ${migrations.pending.length} migration(s) pending`,
      });
    } catch {
      checks.push({
        id: 'database',
        label: 'Database reachable',
        status: 'failed',
        detail:
          'could not reach the configured database — check host, port, credentials, and security-group reachability',
      });
    }

    if (!this.config.isAws) {
      const skip = (id: string, label: string): CheckResult => ({
        id,
        label,
        status: 'skipped',
        detail: 'verified in AWS deployments only (local development)',
      });
      checks.push(skip('secrets-manager', 'Secrets Manager access'));
      checks.push(skip('object-storage', 'Object storage (S3) reachable'));
      checks.push(skip('log-groups', 'CloudWatch log groups'));
      return checks;
    }

    checks.push(await this.secretsManagerCheck());
    checks.push(await this.bucketCheck(this.config.attachmentsBucket));
    checks.push(await this.logGroupsCheck());
    return checks;
  }

  private async secretsManagerCheck(): Promise<CheckResult> {
    try {
      const { SecretsManagerClient, ListSecretsCommand } =
        await import('@aws-sdk/client-secrets-manager');
      await new SecretsManagerClient({}).send(
        new ListSecretsCommand({
          MaxResults: 1,
          Filters: [{ Key: 'name', Values: [this.config.secretsPrefix ?? 'asset-mgr'] }],
        }),
      );
      return {
        id: 'secrets-manager',
        label: 'Secrets Manager access',
        status: 'ok',
        detail: 'task role can read the application secret prefix',
      };
    } catch {
      return {
        id: 'secrets-manager',
        label: 'Secrets Manager access',
        status: 'failed',
        detail:
          'task role could not list secrets under the application prefix — verify the task-role policy',
      };
    }
  }

  private async bucketCheck(bucket: string): Promise<CheckResult> {
    try {
      const { S3Client, HeadBucketCommand } = await import('@aws-sdk/client-s3');
      await new S3Client({ region: this.config.awsRegion }).send(
        new HeadBucketCommand({ Bucket: bucket }),
      );
      return {
        id: 'object-storage',
        label: 'Object storage (S3) reachable',
        status: 'ok',
        detail: `bucket ${bucket} exists and is accessible`,
      };
    } catch {
      return {
        id: 'object-storage',
        label: 'Object storage (S3) reachable',
        status: 'failed',
        detail: `bucket ${bucket} is missing or not accessible from the task role`,
      };
    }
  }

  private async logGroupsCheck(): Promise<CheckResult> {
    // Group names derive from the deployment-injected prefix (D§18) so this
    // check inspects the same family Terraform creates and awslogs writes to.
    const prefix = this.config.logGroupPrefix;
    try {
      const { CloudWatchLogsClient, DescribeLogGroupsCommand } =
        await import('@aws-sdk/client-cloudwatch-logs');
      const res = await new CloudWatchLogsClient({}).send(
        new DescribeLogGroupsCommand({ logGroupNamePrefix: `${prefix}/` }),
      );
      const names = (res.logGroups ?? []).map((g) => g.logGroupName);
      const missing = ['app', 'audit'].filter((kind) => !names.includes(`${prefix}/${kind}`));
      return missing.length === 0
        ? {
            id: 'log-groups',
            label: 'CloudWatch log groups',
            status: 'ok',
            detail: 'app and audit log groups exist',
          }
        : {
            id: 'log-groups',
            label: 'CloudWatch log groups',
            status: 'failed',
            detail: `missing log group(s): ${missing.join(', ')} — the Logging step can create them`,
          };
    } catch {
      return {
        id: 'log-groups',
        label: 'CloudWatch log groups',
        status: 'failed',
        detail: 'could not describe log groups — verify the task-role logs permissions',
      };
    }
  }

  /**
   * Object-storage step (FR-183 #3, INF-307): verify an existing bucket
   * with a write/read/delete probe, or verify-or-create one with the
   * INF-307 control set (public-access block, SSE-KMS, versioning,
   * TLS-only policy). Idempotent: an already-existing bucket in CREATE
   * mode is verified, not failed.
   */
  async objectStorage(
    input: {
      mode: 'EXISTING' | 'CREATE';
      bucket: string;
      region: string;
    },
    /** Automatic-mode temporary credentials (P8-10, D§16): bucket creation
     *  runs under these; verification normally rides the task role. */
    credentials?: { accessKeyId: string; secretAccessKey: string; sessionToken?: string },
  ): Promise<{ ok: boolean; message: string }> {
    if (!this.config.isAws) {
      return {
        ok: true,
        message: `S3 provisioning skipped outside AWS (local dev) — bucket ${input.bucket} recorded`,
      };
    }
    try {
      const {
        S3Client,
        HeadBucketCommand,
        CreateBucketCommand,
        PutObjectCommand,
        GetObjectCommand,
        DeleteObjectCommand,
        PutPublicAccessBlockCommand,
        PutBucketEncryptionCommand,
        PutBucketVersioningCommand,
        PutBucketPolicyCommand,
      } = await import('@aws-sdk/client-s3');
      const client = new S3Client({
        region: input.region,
        ...(credentials ? { credentials } : {}),
      });

      let exists = true;
      try {
        await client.send(new HeadBucketCommand({ Bucket: input.bucket }));
      } catch {
        exists = false;
      }

      if (!exists) {
        if (input.mode === 'EXISTING') {
          return { ok: false, message: `bucket ${input.bucket} does not exist or is not visible` };
        }
        await client.send(
          new CreateBucketCommand({
            Bucket: input.bucket,
            ...(input.region !== 'us-east-1'
              ? { CreateBucketConfiguration: { LocationConstraint: input.region as never } }
              : {}),
          }),
        );
      }

      if (input.mode === 'CREATE') {
        // INF-307 control set — applied verify-or-create style (safe to
        // re-apply on a Terraform-created bucket).
        await client.send(
          new PutPublicAccessBlockCommand({
            Bucket: input.bucket,
            PublicAccessBlockConfiguration: {
              BlockPublicAcls: true,
              BlockPublicPolicy: true,
              IgnorePublicAcls: true,
              RestrictPublicBuckets: true,
            },
          }),
        );
        await client.send(
          new PutBucketEncryptionCommand({
            Bucket: input.bucket,
            ServerSideEncryptionConfiguration: {
              Rules: [{ ApplyServerSideEncryptionByDefault: { SSEAlgorithm: 'aws:kms' } }],
            },
          }),
        );
        await client.send(
          new PutBucketVersioningCommand({
            Bucket: input.bucket,
            VersioningConfiguration: { Status: 'Enabled' },
          }),
        );
        await client.send(
          new PutBucketPolicyCommand({
            Bucket: input.bucket,
            Policy: JSON.stringify({
              Version: '2012-10-17',
              Statement: [
                {
                  Sid: 'DenyInsecureTransport',
                  Effect: 'Deny',
                  Principal: '*',
                  Action: 's3:*',
                  Resource: [`arn:aws:s3:::${input.bucket}`, `arn:aws:s3:::${input.bucket}/*`],
                  Condition: { Bool: { 'aws:SecureTransport': 'false' } },
                },
              ],
            }),
          }),
        );
      }

      // Write/read/delete probe validates effective permissions (FR-183 #3).
      const key = 'asset-mgr-setup-probe.txt';
      await client.send(
        new PutObjectCommand({ Bucket: input.bucket, Key: key, Body: 'asset-mgr setup probe' }),
      );
      await client.send(new GetObjectCommand({ Bucket: input.bucket, Key: key }));
      await client.send(new DeleteObjectCommand({ Bucket: input.bucket, Key: key }));
      return {
        ok: true,
        message:
          input.mode === 'CREATE'
            ? `bucket ${input.bucket} verified/created with INF-307 controls; probe passed`
            : `bucket ${input.bucket} verified; probe passed`,
      };
    } catch (err) {
      logger.warn(
        { event: 'setup_object_storage_failed', bucket: input.bucket },
        'object storage provisioning failed',
      );
      return {
        ok: false,
        message: `object storage step failed: ${err instanceof Error ? err.name : 'unknown error'}`,
      };
    }
  }
}
