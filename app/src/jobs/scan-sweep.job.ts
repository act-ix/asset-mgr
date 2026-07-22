import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { AuditService } from '../audit/audit.service';
import { logger } from '../common/logging/logger';
import { PrismaService } from '../prisma/prisma.service';
import { S3Service } from '../s3/s3.service';

/** Advisory-lock key (AGENTS §5: scheduled jobs lock + idempotent re-run). */
export const SCAN_SWEEP_LOCK_KEY = 730_102;

/** One sweep processes at most this many PENDING rows (oldest first). */
export const SCAN_SWEEP_BATCH = 200;

/** Verdict-tag → attachments.scan_status (P5-02 tagging contract). */
export function statusFromVerdict(verdict: string | null): string | null {
  if (verdict === 'clean') return 'CLEAN';
  if (verdict === 'infected') return 'INFECTED';
  if (verdict === 'failed') return 'FAILED';
  return null; // untagged / object missing — still pending
}

/**
 * Scan-status sweep (P5-03, D§12 step 4). The ClamAV Lambda has no VPC/DB
 * access by design, so it communicates verdicts via S3 object tags; every
 * 5 minutes this job folds the tags of PENDING attachments back into
 * `scan_status`. Idempotent: the UPDATE is guarded on still-PENDING, tags
 * are stable, and the advisory lock makes concurrent runs (two tasks
 * during a deploy) harmless.
 */
@Injectable()
export class ScanSweepJob {
  constructor(
    private readonly prisma: PrismaService,
    private readonly s3: S3Service,
    private readonly audit: AuditService,
  ) {}

  @Cron('*/5 * * * *')
  async run(): Promise<void> {
    // Advisory locks are session-scoped: lock and unlock must happen on
    // the same pinned connection.
    const client = await this.prisma.pool.connect();
    try {
      const lock = await client.query<{ ok: boolean }>('SELECT pg_try_advisory_lock($1) AS ok', [
        SCAN_SWEEP_LOCK_KEY,
      ]);
      if (!lock.rows[0].ok) {
        logger.info({ event: 'scan_sweep_skipped' }, 'another instance holds the lock');
        return;
      }
      try {
        const pending = await client.query<{ id: string; s3_key: string }>(
          `SELECT id, s3_key FROM attachments
            WHERE scan_status = 'PENDING' AND deleted_at IS NULL
            ORDER BY created_at
            LIMIT $1`,
          [SCAN_SWEEP_BATCH],
        );

        let resolved = 0;
        for (const row of pending.rows) {
          try {
            const status = statusFromVerdict(await this.s3.getScanVerdict(row.s3_key));
            if (status === null) continue; // not scanned yet — next sweep
            const updated = await client.query(
              `UPDATE attachments SET scan_status = $1
                WHERE id = $2 AND scan_status = 'PENDING'`,
              [status, row.id],
            );
            if (updated.rowCount === 1) {
              resolved += 1;
              // System mutation → audit rides the same connection
              // (NFR-206); no request actor, so actor_id stays null.
              await this.audit.record(client, {
                action: 'attachment.scan_status',
                entityType: 'attachment',
                entityId: row.id,
                before: { scanStatus: 'PENDING' },
                after: { scanStatus: status },
              });
            }
          } catch (err) {
            // Per-row tolerance: one bad object must not stall the sweep.
            logger.warn(
              { err, event: 'scan_sweep_row_failed', attachmentId: row.id },
              'verdict lookup failed; row stays PENDING',
            );
          }
        }
        if ((pending.rowCount ?? 0) > 0) {
          logger.info(
            { event: 'scan_sweep', pending: pending.rowCount, resolved },
            'scan-status sweep complete',
          );
        }
      } finally {
        await client.query('SELECT pg_advisory_unlock($1)', [SCAN_SWEEP_LOCK_KEY]);
      }
    } catch (err) {
      // level >= 50 feeds the app error-rate alarm (P1-10).
      logger.error({ err, event: 'scan_sweep_failed' }, 'scan-status sweep failed');
    } finally {
      client.release();
    }
  }
}
