import { Inject, Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { logger } from '../common/logging/logger';
import { PrismaService } from '../prisma/prisma.service';
import { DIRECTORY_CLIENT, type DirectoryClient, type DirectoryUser } from './directory-client';

/** Advisory-lock key (AGENTS §5: scheduled jobs lock + idempotent re-run). */
export const WORKSPACE_SYNC_LOCK_KEY = 730_104;

export interface SyncResult {
  upserted: number;
  deactivated: number;
  flaggedAssets: number;
}

/** `workspace_sync_status` app_settings shape — the System Settings banner
 *  and the FR-171/NFR-222 alerting read this (D§9 failure handling). */
export interface SyncStatus {
  lastSuccessAt: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
  consecutiveFailures: number;
}

/**
 * Google Workspace employee sync (P8-03, FR-170–172, D§9). Daily cron +
 * "Sync now" (P8-04) both land here; an advisory lock makes concurrent and
 * repeated runs harmless.
 *
 * Algorithm per D§9: page through the directory, upsert on `google_id`
 * (active = NOT suspended), then deactivate every local employee the
 * response did not mention. Assets assigned to inactive employees are
 * counted and surfaced by the dashboard (FR-171) — assignment is never
 * auto-cleared; reassignment is a human decision.
 */
@Injectable()
export class WorkspaceSyncService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(DIRECTORY_CLIENT) private readonly directory: DirectoryClient,
  ) {}

  /** Hourly tick; the run happens only at the configured daily sync hour
   *  (FR-180 #3 "sync schedule", default 01:00 UTC). */
  @Cron('0 * * * *')
  async scheduled(now = new Date()): Promise<void> {
    if (now.getUTCHours() !== (await this.syncHourUtc())) return;
    await this.sync();
  }

  private async syncHourUtc(): Promise<number> {
    const res = await this.prisma.query(
      `SELECT value->>'syncHourUtc' AS hour FROM app_settings WHERE key = 'workspace_config'`,
    );
    const raw = (res.rows[0] as { hour: string | null } | undefined)?.hour;
    const hour = raw === null || raw === undefined ? NaN : Number(raw);
    return Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : 1;
  }

  /** Returns null when another instance holds the lock (skipped run). */
  async sync(): Promise<SyncResult | null> {
    const client = await this.prisma.pool.connect();
    try {
      const lock = await client.query<{ ok: boolean }>('SELECT pg_try_advisory_lock($1) AS ok', [
        WORKSPACE_SYNC_LOCK_KEY,
      ]);
      if (!lock.rows[0].ok) {
        logger.info({ event: 'workspace_sync_skipped' }, 'another instance holds the lock');
        return null;
      }
      try {
        const result = await this.runSync();
        await this.recordSuccess();
        logger.info({ event: 'workspace_sync', ...result }, 'workspace sync complete');
        return result;
      } finally {
        await client.query('SELECT pg_advisory_unlock($1)', [WORKSPACE_SYNC_LOCK_KEY]);
      }
    } catch (err) {
      const failures = await this.recordFailure(err);
      // level >= 50 feeds the metric filter; NFR-222 alerting fires when
      // consecutiveFailures reaches 3 (FR-171).
      logger.error(
        { err, event: 'workspace_sync_failed', consecutiveFailures: failures },
        'workspace sync failed',
      );
      throw err;
    } finally {
      client.release();
    }
  }

  /** Current status for the System Settings banner (D§9). */
  async status(): Promise<SyncStatus> {
    const res = await this.prisma.query(
      `SELECT value FROM app_settings WHERE key = 'workspace_sync_status'`,
    );
    const value = (res.rows[0] as { value?: Partial<SyncStatus> } | undefined)?.value;
    return {
      lastSuccessAt: value?.lastSuccessAt ?? null,
      lastError: value?.lastError ?? null,
      lastErrorAt: value?.lastErrorAt ?? null,
      consecutiveFailures: value?.consecutiveFailures ?? 0,
    };
  }

  private async runSync(): Promise<SyncResult> {
    // Everything the directory returned this run gets last_synced_at >=
    // syncStart; anything older afterwards was absent upstream (D§9 step 3).
    const startRes = await this.prisma.query(`SELECT now() AS t`);
    const syncStart = (startRes.rows[0] as { t: Date }).t;

    let upserted = 0;
    let pageToken: string | undefined;
    do {
      const page = await this.directory.listUsers(pageToken);
      for (const user of page.users) {
        await this.upsert(user);
        upserted += 1;
      }
      pageToken = page.nextPageToken;
    } while (pageToken);

    const deactivated = await this.prisma.query(
      `UPDATE workspace_employees
       SET active = false, updated_at = now()
       WHERE active = true AND last_synced_at < $1
       RETURNING id`,
      [syncStart],
    );

    const flagged = await this.prisma.query(
      `SELECT count(*)::int AS n
       FROM assets a JOIN workspace_employees e ON e.id = a.assigned_to
       WHERE e.active = false`,
    );

    return {
      upserted,
      deactivated: deactivated.rowCount ?? 0,
      flaggedAssets: (flagged.rows[0] as { n: number }).n,
    };
  }

  private async upsert(user: DirectoryUser): Promise<void> {
    await this.prisma.query(
      `INSERT INTO workspace_employees
         (google_id, primary_email, full_name, org_unit_path, active, last_synced_at)
       VALUES ($1, $2, $3, $4, $5, now())
       ON CONFLICT (google_id) DO UPDATE SET
         primary_email = EXCLUDED.primary_email,
         full_name = EXCLUDED.full_name,
         org_unit_path = EXCLUDED.org_unit_path,
         active = EXCLUDED.active,
         last_synced_at = now(),
         updated_at = now()`,
      [user.googleId, user.primaryEmail, user.fullName, user.orgUnitPath, !user.suspended],
    );
  }

  private async recordSuccess(): Promise<void> {
    await this.writeStatus({
      lastSuccessAt: new Date().toISOString(),
      lastError: null,
      lastErrorAt: null,
      consecutiveFailures: 0,
    });
  }

  private async recordFailure(err: unknown): Promise<number> {
    const current = await this.status();
    const failures = current.consecutiveFailures + 1;
    await this.writeStatus({
      ...current,
      lastError: err instanceof Error ? err.message : 'sync failed',
      lastErrorAt: new Date().toISOString(),
      consecutiveFailures: failures,
    });
    return failures;
  }

  private async writeStatus(status: SyncStatus): Promise<void> {
    await this.prisma.query(
      `INSERT INTO app_settings (key, value, updated_at)
       VALUES ('workspace_sync_status', $1::jsonb, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [JSON.stringify(status)],
    );
  }
}
