/**
 * Log rotation / export job (P8-08, NFR-227, FR-182, D§18).
 *
 * Daily at 00:30 UTC (advisory-locked like every scheduled job): when an
 * external destination (S3 or SMB) is configured, rotate each UTC day's
 * events into the administrator-defined base path, ONE FOLDER PER LOG TYPE
 * (stakeholder CR 2026-07-23): audit-group events land in `audit/`, and
 * application-group events are split by pino level into `debug/`, `info/`,
 * `warn/`, `error/`. Each day yields `<type>/<YYYY>/<MM>/<type>-YYYY-MM-DD
 * .ndjson.gz` relative to the base path (FR-182 #4, NFR-227 #2).
 *
 * Idempotence is name-based (NFR-227 #3): a day whose file already exists at
 * the destination is skipped, so double runs are harmless. Catch-up walks
 * back from yesterday until it hits a fully exported day, bounded by the
 * local retention window — a missed day is picked up by the next run. Every
 * type file is written every day, empty when the day produced no events of
 * that type: the complete set is the marker the walk-back terminates on.
 *
 * Failures log at `error` (feeding the NFR-225 error-rate alarm), emit the
 * `log_export_failed` metric (alarmed at 3 consecutive daily failures,
 * NFR-227 #4), and surface in the Logging settings section via the
 * `log_export_status` setting with the last successful export time.
 */
import { Inject, Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { gzipSync } from 'node:zlib';
import { logger } from '../common/logging/logger';
import { emitJobMetric } from '../common/observability/emf';
import { ConfigService } from '../config/config.service';
import { PrismaService } from '../prisma/prisma.service';
import { LOG_EXPORT_TYPES, type LogExportType } from '../settings/log-destination-provisioner';
import { SECRET_NAMES } from '../settings/secret-names';
import { SECRET_STORE, type SecretStore } from '../settings/secret-store';
import {
  CloudWatchLogSource,
  S3ExportDestination,
  SmbExportDestination,
  type ExportDestination,
  type LogEventSource,
  type S3DestinationConfig,
  type SmbDestinationConfig,
} from './log-export-destinations';

/** Advisory-lock key (AGENTS §5); other jobs use 730_101…730_104. */
export const LOG_EXPORT_LOCK_KEY = 730_105;

interface LoggingConfig {
  destination?: 'CLOUDWATCH' | 'SMB' | 'S3';
  retentionDays?: number;
  smb?: SmbDestinationConfig;
  s3?: S3DestinationConfig;
}

export interface LogExportResult {
  /** Relative paths written this run. */
  exported: string[];
  /** Days found already complete (walk-back terminator) or files skipped. */
  skipped: string[];
  failed: boolean;
}

const dayIso = (d: Date): string => d.toISOString().slice(0, 10);

/** Relative destination path for one log type + day (FR-182 #4 as amended
 *  2026-07-23): `<type>/<YYYY>/<MM>/<type>-YYYY-MM-DD.ndjson.gz`, resolved
 *  under the administrator-defined base path by the destination client. */
export function exportPath(type: LogExportType, day: string): string {
  const [yyyy, mm] = day.split('-');
  return `${type}/${yyyy}/${mm}/${type}-${day}.ndjson.gz`;
}

/** Map an application NDJSON line to its type folder by pino level:
 *  trace/debug → debug, info → info, warn → warn, error/fatal → error.
 *  Lines without a parseable numeric level default to `info`. */
export function levelType(line: string): Exclude<LogExportType, 'audit'> {
  let level: unknown;
  try {
    level = (JSON.parse(line) as { level?: unknown }).level;
  } catch {
    return 'info';
  }
  if (typeof level !== 'number') return 'info';
  if (level <= 20) return 'debug';
  if (level >= 50) return 'error';
  if (level >= 40) return 'warn';
  return 'info';
}

@Injectable()
export class LogExportJob {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    @Inject(SECRET_STORE) private readonly secrets: SecretStore,
  ) {}

  @Cron('30 0 * * *')
  async run(): Promise<void> {
    await this.runOnce();
  }

  /**
   * One export pass. `now` and the source/destination seams are injectable
   * for the NFR-227 integration tests (storage fixture); production resolves
   * them from the FR-182 configuration. Returns null when the destination is
   * CloudWatch/unset (no-op) or another instance holds the lock.
   */
  async runOnce(opts?: {
    now?: Date;
    source?: LogEventSource;
    destination?: ExportDestination;
  }): Promise<LogExportResult | null> {
    const client = await this.prisma.pool.connect();
    try {
      const lock = await client.query<{ ok: boolean }>('SELECT pg_try_advisory_lock($1) AS ok', [
        LOG_EXPORT_LOCK_KEY,
      ]);
      if (!lock.rows[0].ok) {
        logger.info({ event: 'log_export_skipped' }, 'another instance holds the lock');
        return null;
      }
      try {
        const cfgRow = await client.query<{ value: LoggingConfig }>(
          `SELECT value FROM app_settings WHERE key = 'logging_config'`,
        );
        const cfg = cfgRow.rows[0]?.value;
        const destinationKind = cfg?.destination ?? 'CLOUDWATCH';
        if (destinationKind === 'CLOUDWATCH' && !opts?.destination) {
          // No external destination: CloudWatch retention is the whole story
          // (NFR-227 #1) — nothing to export.
          return null;
        }

        const result: LogExportResult = { exported: [], skipped: [], failed: false };
        try {
          const destination = opts?.destination ?? (await this.buildDestination(cfg));
          const source = opts?.source ?? this.buildSource();
          await this.exportMissingDays(
            destination,
            source,
            cfg?.retentionDays ?? 90,
            result,
            opts?.now,
          );
          await this.writeStatus(client, {
            lastSuccessAt: new Date().toISOString(),
            lastError: null,
          });
          logger.info(
            { event: 'log_export', exported: result.exported, skipped: result.skipped.length },
            'log export complete',
          );
        } catch (err) {
          result.failed = true;
          // level >= 50 feeds the app error-rate alarm; the dedicated metric
          // drives the 3-consecutive-failures alarm (NFR-227 #4, D§18).
          logger.error({ err, event: 'log_export_failed' }, 'log export failed');
          emitJobMetric('LogExportFailed');
          await this.writeStatus(client, {
            lastError: err instanceof Error ? err.message : 'unknown error',
          });
        }
        return result;
      } finally {
        await client.query('SELECT pg_advisory_unlock($1)', [LOG_EXPORT_LOCK_KEY]);
      }
    } finally {
      client.release();
    }
  }

  /** Walk back from yesterday: export every missing type-file per day; stop
   *  at the first day where all type files already exist (NFR-227 #3),
   *  bounded by the local retention window. Application events are read
   *  once per day and split by level into their type folders. */
  private async exportMissingDays(
    destination: ExportDestination,
    source: LogEventSource,
    retentionDays: number,
    result: LogExportResult,
    now = new Date(),
  ): Promise<void> {
    for (let back = 1; back <= retentionDays; back++) {
      const day = dayIso(new Date(now.getTime() - back * 86_400_000));
      const missing: LogExportType[] = [];
      for (const type of LOG_EXPORT_TYPES) {
        const relPath = exportPath(type, day);
        if (await destination.exists(relPath)) result.skipped.push(relPath);
        else missing.push(type);
      }
      if (missing.length === 0) return; // everything older was exported by a prior run

      const byType = new Map<LogExportType, string[]>();
      if (missing.includes('audit')) byType.set('audit', await source.readDay('audit', day));
      if (missing.some((t) => t !== 'audit')) {
        for (const line of await source.readDay('application', day)) {
          const type = levelType(line);
          byType.set(type, [...(byType.get(type) ?? []), line]);
        }
      }
      for (const type of missing) {
        const relPath = exportPath(type, day);
        const lines = byType.get(type) ?? [];
        // Empty days still write the (empty) file — it is the completion
        // marker the walk-back terminates on.
        const body = gzipSync(lines.length > 0 ? `${lines.join('\n')}\n` : '');
        await destination.write(relPath, body);
        result.exported.push(relPath);
      }
    }
  }

  private buildSource(): LogEventSource {
    // Group names derive from the deployment-injected prefix (D§18) so the
    // export reads the groups the awslogs driver actually writes to.
    const prefix = this.config.logGroupPrefix;
    return new CloudWatchLogSource((kind) =>
      kind === 'audit' ? `${prefix}/audit` : `${prefix}/app`,
    );
  }

  private async buildDestination(cfg: LoggingConfig): Promise<ExportDestination> {
    if (cfg.destination === 'S3') {
      if (!cfg.s3) throw new Error('S3 destination is not configured');
      const secret =
        cfg.s3.credentialSource === 'ACCESS_KEYS'
          ? await this.secrets.read(SECRET_NAMES.logS3SecretAccessKey)
          : null;
      return new S3ExportDestination(cfg.s3, secret);
    }
    if (cfg.destination === 'SMB') {
      if (!cfg.smb) throw new Error('SMB destination is not configured');
      return new SmbExportDestination(
        cfg.smb,
        await this.secrets.read(SECRET_NAMES.logSmbPassword),
      );
    }
    throw new Error(`unsupported destination: ${cfg.destination ?? 'none'}`);
  }

  /** Upsert `log_export_status` (surfaced by the FR-182 Logging section).
   *  A failure keeps the previous lastSuccessAt (NFR-227 #4). */
  private async writeStatus(
    client: { query: (sql: string, params: unknown[]) => Promise<unknown> },
    patch: { lastSuccessAt?: string; lastError: string | null },
  ): Promise<void> {
    await client.query(
      `INSERT INTO app_settings (key, value, updated_at)
       VALUES ('log_export_status',
               jsonb_build_object('lastSuccessAt', $1::text, 'lastError', $2::text),
       now())
       ON CONFLICT (key) DO UPDATE SET
         value = jsonb_build_object(
           'lastSuccessAt', COALESCE($1::text, app_settings.value ->> 'lastSuccessAt'),
           'lastError', $2::text),
         updated_at = now()`,
      [patch.lastSuccessAt ?? null, patch.lastError],
    );
  }
}
