import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { logger } from '../common/logging/logger';
import { PrismaService } from '../prisma/prisma.service';

/** Advisory-lock key for this job (AGENTS §5: scheduled jobs take a Postgres
 *  advisory lock and must be idempotent on re-run). */
export const SESSION_CLEANUP_LOCK_KEY = 730_101;

/**
 * Daily expired-session purge (P3-01, D§7.3). connect-pg-simple prunes on an
 * interval already; this is the belt-and-braces daily sweep the design calls
 * for. Deleting expired rows is idempotent, and the advisory lock makes a
 * double run (two tasks during a deploy) harmless.
 */
@Injectable()
export class SessionCleanupJob {
  constructor(private readonly prisma: PrismaService) {}

  @Cron('0 4 * * *')
  async run(): Promise<void> {
    // Session-level advisory locks must lock and unlock on the same
    // connection, so pin one from the pool for the duration.
    const client = await this.prisma.pool.connect();
    try {
      const lock = await client.query<{ ok: boolean }>('SELECT pg_try_advisory_lock($1) AS ok', [
        SESSION_CLEANUP_LOCK_KEY,
      ]);
      if (!lock.rows[0].ok) {
        logger.info({ event: 'session_cleanup_skipped' }, 'another instance holds the lock');
        return;
      }
      try {
        const res = await client.query('DELETE FROM session WHERE expire < NOW()');
        logger.info(
          { event: 'session_cleanup', deleted: res.rowCount ?? 0 },
          'expired sessions purged',
        );
      } finally {
        await client.query('SELECT pg_advisory_unlock($1)', [SESSION_CLEANUP_LOCK_KEY]);
      }
    } catch (err) {
      // level >= 50 feeds the app error-rate alarm (P1-10).
      logger.error({ err, event: 'session_cleanup_failed' }, 'session cleanup failed');
    } finally {
      client.release();
    }
  }
}
