import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { PoolClient } from 'pg';
import { logger } from '../common/logging/logger';
import { PrismaService } from '../prisma/prisma.service';

/** Advisory-lock key (AGENTS §5: scheduled jobs lock + idempotent re-run). */
export const NOTIFICATION_JOB_LOCK_KEY = 730_103;

/**
 * D§5.1 fixes the interval-label vocabulary (CHECK constraint), so the
 * FR-180 #5 `notification_intervals` setting is a subset of these month
 * offsets. Offsets outside the vocabulary cannot be represented and are
 * skipped with a warning rather than failing the whole run.
 */
export const INTERVAL_LABELS: ReadonlyMap<number, string> = new Map([
  [6, 'M6'],
  [3, 'M3'],
  [2, 'M2'],
  [1, 'M1'],
  [0, 'AT_EXPIRATION'],
]);

/** FR-142 defaults: 6/3/2/1 months before, and at, the event date. */
export const DEFAULT_INTERVALS = [6, 3, 2, 1, 0];

/** Parse the `notification_intervals` setting (JSONB array of month offsets). */
export function intervalsFromSetting(value: unknown): number[] {
  if (!Array.isArray(value)) return DEFAULT_INTERVALS;
  const valid = value.filter((v): v is number => typeof v === 'number' && INTERVAL_LABELS.has(v));
  const dropped = value.filter((v) => typeof v !== 'number' || !INTERVAL_LABELS.has(v));
  if (dropped.length > 0) {
    logger.warn(
      { event: 'notification_intervals_invalid', dropped },
      'notification_intervals entries outside the D§5.1 label vocabulary were skipped',
    );
  }
  return valid.length > 0 ? valid : DEFAULT_INTERVALS;
}

export interface GeneratedNotification {
  id: string;
  asset_id: string;
  event_type: string;
  interval_label: string;
  event_date: string;
}

/**
 * Notification generation (P6-01, FR-140–145, D§10). Daily at 02:00 UTC:
 * for every non-decommissioned asset, compute the two event dates —
 * warranty end (absent for warranty type NONE per FR-141/AC-11, whose CHECK
 * guarantees end_date IS NULL) and lifecycle end (purchase date +
 * settings-driven lifecycle_months, DEC-01 — never a schedule's life,
 * DEC-07) — and insert one row per configured interval whose mark
 * (event_date − offset) is <= today. The `<= today` comparison IS the
 * catch-up rule (FR-142): missed days and already-past intervals generate
 * on the next run, exactly once, because the DB UNIQUE constraint dedupes
 * via ON CONFLICT DO NOTHING (FR-145).
 */
@Injectable()
export class NotificationGenerationJob {
  constructor(private readonly prisma: PrismaService) {}

  @Cron('0 2 * * *')
  async run(): Promise<void> {
    await this.runAsOf();
  }

  /** `asOf` (YYYY-MM-DD) defaults to today; injectable for tests (AC-03). */
  async runAsOf(asOf?: string): Promise<GeneratedNotification[]> {
    const client = await this.prisma.pool.connect();
    try {
      const lock = await client.query<{ ok: boolean }>('SELECT pg_try_advisory_lock($1) AS ok', [
        NOTIFICATION_JOB_LOCK_KEY,
      ]);
      if (!lock.rows[0].ok) {
        logger.info({ event: 'notification_job_skipped' }, 'another instance holds the lock');
        return [];
      }
      try {
        const inserted = await this.generate(client, asOf);
        logger.info(
          { event: 'notification_job', inserted: inserted.length, asOf: asOf ?? 'today' },
          'notification generation complete',
        );
        return inserted;
      } finally {
        await client.query('SELECT pg_advisory_unlock($1)', [NOTIFICATION_JOB_LOCK_KEY]);
      }
    } catch (err) {
      // level >= 50 feeds the app error-rate alarm (P1-10) and the
      // job-failure metric filter.
      logger.error({ err, event: 'notification_job_failed' }, 'notification generation failed');
      return [];
    } finally {
      client.release();
    }
  }

  /** Set-based insert: one statement computes events × intervals and lets
   *  the UNIQUE constraint drop everything already generated. */
  private async generate(client: PoolClient, asOf?: string): Promise<GeneratedNotification[]> {
    const setting = await client.query<{ value: unknown }>(
      `SELECT value FROM app_settings WHERE key = 'notification_intervals'`,
    );
    const intervals = intervalsFromSetting(setting.rows[0]?.value);
    const labels = intervals.map((m) => INTERVAL_LABELS.get(m)!);

    const res = await client.query<GeneratedNotification>(
      `WITH intervals AS (
         SELECT * FROM unnest($2::int[], $3::text[]) AS t(offset_months, label)
       ),
       events AS (
         -- Warranty expiration (FR-141): NONE-type warranties have
         -- end_date NULL by DB CHECK and drop out here (AC-11).
         SELECT a.id AS asset_id, 'WARRANTY_EXPIRATION' AS event_type,
                w.end_date AS event_date
           FROM assets a
           JOIN warranties w ON w.asset_id = a.id
          WHERE a.status <> 'DECOMMISSIONED' AND w.end_date IS NOT NULL
         UNION ALL
         -- Lifecycle completion (FR-140): purchase date + global
         -- lifecycle_months from settings (DEC-01; default 36 as the
         -- in-query fallback only — never hard-coded in app logic).
         SELECT a.id, 'LIFECYCLE_COMPLETION',
                (p.purchase_date + make_interval(months =>
                  COALESCE((SELECT (value #>> '{}')::int FROM app_settings
                             WHERE key = 'lifecycle_months'), 36)))::date
           FROM assets a
           JOIN purchases p ON p.asset_id = a.id
          WHERE a.status <> 'DECOMMISSIONED'
       )
       INSERT INTO notifications (asset_id, event_type, interval_label, event_date)
       SELECT e.asset_id, e.event_type, i.label, e.event_date
         FROM events e
        CROSS JOIN intervals i
        WHERE (e.event_date - make_interval(months => i.offset_months))::date
              <= COALESCE($1::date, CURRENT_DATE)
       ON CONFLICT (asset_id, event_type, interval_label) DO NOTHING
       RETURNING id, asset_id, event_type, interval_label, event_date::text`,
      [asOf ?? null, intervals, labels],
    );
    return res.rows;
  }
}
