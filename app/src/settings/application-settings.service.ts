import { Injectable } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Application settings (P8-05, FR-180 #5, DEC-01/02): the global lifecycle
 * duration, residual value, notification intervals, and currency, stored as
 * individual app_settings keys — exactly the keys the depreciation SQL
 * (D§5.3), the notification job (FR-140/142), and the reports read, so a
 * change here takes effect in computations immediately (AC-12). Frozen book
 * values on existing decommissions are snapshots by design and never move
 * (FR-155).
 */

export interface ApplicationSettings {
  lifecycleMonths: number;
  residualValue: string;
  notificationIntervals: number[];
  currency: string;
  /** Fixed at 60 min for v1 (FR-180 #5) — display-only. */
  sessionTimeoutMinutes: number;
}

export const APPLICATION_DEFAULTS: ApplicationSettings = {
  lifecycleMonths: 36,
  residualValue: '0.00',
  notificationIntervals: [6, 3, 2, 1, 0],
  currency: 'USD',
  sessionTimeoutMinutes: 60,
};

@Injectable()
export class ApplicationSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async get(): Promise<ApplicationSettings> {
    const res = await this.prisma.query(
      `SELECT key, value FROM app_settings
       WHERE key IN ('lifecycle_months', 'residual_value', 'notification_intervals', 'currency')`,
    );
    const byKey = new Map(
      (res.rows as { key: string; value: unknown }[]).map((r) => [r.key, r.value]),
    );
    const lifecycle = Number(byKey.get('lifecycle_months'));
    const residual = byKey.get('residual_value');
    const intervals = byKey.get('notification_intervals');
    const currency = byKey.get('currency');
    return {
      lifecycleMonths: Number.isInteger(lifecycle)
        ? lifecycle
        : APPLICATION_DEFAULTS.lifecycleMonths,
      residualValue:
        typeof residual === 'string' || typeof residual === 'number'
          ? Number(residual).toFixed(2)
          : APPLICATION_DEFAULTS.residualValue,
      notificationIntervals: Array.isArray(intervals)
        ? intervals.filter((v): v is number => typeof v === 'number')
        : APPLICATION_DEFAULTS.notificationIntervals,
      currency: typeof currency === 'string' ? currency : APPLICATION_DEFAULTS.currency,
      sessionTimeoutMinutes: APPLICATION_DEFAULTS.sessionTimeoutMinutes,
    };
  }

  async update(input: {
    lifecycleMonths: number;
    residualValue: string;
    notificationIntervals: number[];
    currency: string;
  }): Promise<ApplicationSettings> {
    const before = await this.get();
    await this.prisma.transaction(async (client) => {
      await this.write(client, 'lifecycle_months', input.lifecycleMonths);
      await this.write(client, 'residual_value', input.residualValue);
      await this.write(client, 'notification_intervals', input.notificationIntervals);
      await this.write(client, 'currency', input.currency);
      await this.audit.record(client, {
        action: 'settings.application_update',
        entityType: 'app_settings',
        before: {
          lifecycleMonths: before.lifecycleMonths,
          residualValue: before.residualValue,
          notificationIntervals: before.notificationIntervals,
          currency: before.currency,
        },
        after: input,
      });
    });
    return this.get();
  }

  private async write(client: PoolClient, key: string, value: unknown): Promise<void> {
    await client.query(
      `INSERT INTO app_settings (key, value, updated_at) VALUES ($1, $2::jsonb, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [key, JSON.stringify(value)],
    );
  }
}
