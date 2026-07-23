import { Injectable } from '@nestjs/common';
import { ConfigService } from '../config/config.service';
import { logger } from '../common/logging/logger';
import type { ProbeResult, PutLogging } from './settings-dtos';

/** Audit log-group retention is FIXED at one year (NFR-206, FR-182 #5) —
 *  the settings-driven retention applies to the application group only. */
export const AUDIT_RETENTION_DAYS = 365;

/**
 * Destination provisioning (P8-04, FR-182 #4/#5, D§18): on successful
 * configuration — and re-checked by every export run (P8-08) — create the
 * folder / log-group structure:
 *   <base>/asset-mgr/<env>/application/<YYYY>/<MM>/
 *   <base>/asset-mgr/<env>/audit/<YYYY>/<MM>/
 * All operations are verify-or-create idempotent (must not fail on
 * Terraform-created resources — AGENTS §5).
 */
@Injectable()
export class LogDestinationProvisioner {
  constructor(private readonly config: ConfigService) {}

  /** Month folder suffixes for the current UTC month. */
  monthPaths(now = new Date()): string[] {
    const env = this.config.environmentName;
    const yyyy = String(now.getUTCFullYear());
    const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
    return ['application', 'audit'].map((kind) => `asset-mgr/${env}/${kind}/${yyyy}/${mm}`);
  }

  appLogGroup(): string {
    return `/asset-mgr/${this.config.environmentName}/application`;
  }

  auditLogGroup(): string {
    return `/asset-mgr/${this.config.environmentName}/audit`;
  }

  async provision(cfg: PutLogging, s3SecretAccessKey: string | null): Promise<ProbeResult> {
    try {
      if (cfg.destination === 'CLOUDWATCH') return await this.provisionCloudWatch(cfg);
      if (cfg.destination === 'S3') return await this.provisionS3(cfg, s3SecretAccessKey);
      // SMB folder creation happens through the same authenticated client as
      // the probe/export; provisioning at save time is a no-op and the export
      // job creates missing folders on each run (FR-182 #4 "on any export run
      // that finds them missing").
      return { ok: true, message: 'SMB folders are created by the probe and each export run' };
    } catch (err) {
      logger.warn(
        { event: 'log_destination_provision_failed', destination: cfg.destination },
        'log destination provisioning failed',
      );
      return {
        ok: false,
        message: `provisioning failed: ${err instanceof Error ? err.name : 'unknown error'}`,
      };
    }
  }

  /** Verify-or-create both log groups and apply retention: settings-driven
   *  on the application group, fixed 1 year on the audit group. */
  private async provisionCloudWatch(cfg: PutLogging): Promise<ProbeResult> {
    if (!this.config.isAws) {
      return { ok: true, message: 'CloudWatch provisioning skipped outside AWS (local dev)' };
    }
    const {
      CloudWatchLogsClient,
      CreateLogGroupCommand,
      PutRetentionPolicyCommand,
      ResourceAlreadyExistsException,
    } = await import('@aws-sdk/client-cloudwatch-logs');
    const client = new CloudWatchLogsClient({});
    const groups: Array<{ name: string; retention: number }> = [
      { name: this.appLogGroup(), retention: cfg.retentionDays },
      { name: this.auditLogGroup(), retention: AUDIT_RETENTION_DAYS },
    ];
    for (const group of groups) {
      try {
        await client.send(new CreateLogGroupCommand({ logGroupName: group.name }));
      } catch (err) {
        if (!(err instanceof ResourceAlreadyExistsException)) throw err;
      }
      await client.send(
        new PutRetentionPolicyCommand({
          logGroupName: group.name,
          retentionInDays: group.retention,
        }),
      );
    }
    return { ok: true, message: 'log groups verified; retention applied' };
  }

  /** S3 "folders" are zero-byte marker objects under each month prefix. */
  private async provisionS3(cfg: PutLogging, secretAccessKey: string | null): Promise<ProbeResult> {
    const s3 = cfg.s3;
    if (!s3) return { ok: false, message: 'S3 configuration missing' };
    const { S3Client, PutObjectCommand } = await import('@aws-sdk/client-s3');
    let credentials;
    if (s3.credentialSource === 'ACCESS_KEYS') {
      if (!s3.accessKeyId || !secretAccessKey)
        return { ok: false, message: 'access key ID and secret access key are required' };
      credentials = { accessKeyId: s3.accessKeyId, secretAccessKey };
    } else if (s3.credentialSource === 'ROLE_ARN') {
      if (!s3.roleArn) return { ok: false, message: 'role ARN is required' };
      const { fromTemporaryCredentials } = await import('@aws-sdk/credential-providers');
      credentials = fromTemporaryCredentials({
        params: { RoleArn: s3.roleArn, RoleSessionName: 'asset-mgr-logging-provision' },
      });
    }
    const client = new S3Client({ region: s3.region, credentials });
    const base = s3.prefix ? `${s3.prefix.replace(/\/+$/, '')}/` : '';
    for (const path of this.monthPaths()) {
      await client.send(
        new PutObjectCommand({ Bucket: s3.bucket, Key: `${base}${path}/`, Body: '' }),
      );
    }
    return { ok: true, message: 'folder structure created' };
  }
}
