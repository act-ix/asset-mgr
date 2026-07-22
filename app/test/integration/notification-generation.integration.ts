/**
 * P6-01 AC (FR-140–142/145, D§10, AC-03/AC-11): the daily generation job,
 * run twice over a fixture set engineered for every interval, yields
 * identical row counts (the DB UNIQUE constraint is the dedupe); a missed
 * day still produces the notification; warranty-`NONE` and decommissioned
 * fixtures produce no corresponding rows; changing `lifecycle_months`
 * shifts lifecycle events (AC-12 slice). Assets are created through the
 * real API; the job runs with an injected `asOf` date so every boundary is
 * deterministic.
 */
import { Controller, INestApplication, Module, Param, Post, Req } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import type { Request } from 'express';
import request from 'supertest';
import type TestAgent from 'supertest/lib/agent';
import { AssetsModule } from '../../src/assets/assets.module';
import { AuditInterceptor } from '../../src/audit/audit.interceptor';
import { CsrfGuard } from '../../src/auth/csrf.guard';
import { Public } from '../../src/auth/roles.decorator';
import { RolesGuard } from '../../src/auth/roles.guard';
import { SessionGuard } from '../../src/auth/session.guard';
import { SessionModule } from '../../src/auth/session.module';
import { ProblemDetailsFilter } from '../../src/common/errors/problem-details.filter';
import { ConfigModule } from '../../src/config/config.module';
import { JobsModule } from '../../src/jobs/jobs.module';
import { NotificationGenerationJob } from '../../src/jobs/notification-generation.job';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';

const RUN = `p601-${Date.now()}`;

/** Fixed evaluation date — every fixture below is positioned relative to it. */
const TODAY = '2026-07-22';

@Controller('probe')
class LoginProbeController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Post('login/:role')
  async login(@Req() req: Request, @Param('role') role: string): Promise<{ ok: true }> {
    const res = await this.prisma.query(
      `INSERT INTO users (email, display_name, idp, idp_subject, role)
       VALUES ($1, 'P6-01 Probe', 'google', $2, $3)
       ON CONFLICT (idp, idp_subject) DO UPDATE SET role = EXCLUDED.role
       RETURNING id, role`,
      [`${RUN}-${role}@example.com`, `${RUN}-${role}`, role],
    );
    const row = res.rows[0] as { id: string; role: string };
    req.session.userId = row.id;
    req.session.role = row.role;
    req.session.loginAt = Date.now();
    req.session.lastActivityAt = Date.now();
    return { ok: true };
  }
}

@Module({
  imports: [ConfigModule, PrismaModule, SessionModule, AssetsModule, JobsModule],
  controllers: [LoginProbeController],
  providers: [
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_GUARD, useClass: SessionGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_FILTER, useClass: ProblemDetailsFilter },
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
  ],
})
class NotificationTestModule {}

type SupertestTarget = Parameters<typeof request>[0];
const XRW = { 'X-Requested-With': 'XMLHttpRequest' };

describe('notification generation (P6-01, D§10)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let job: NotificationGenerationJob;
  let hr: TestAgent;
  let serialCounter = 0;

  const server = (): SupertestTarget => app.getHttpServer() as SupertestTarget;

  const createAsset = async (opts: {
    purchaseDate: string;
    warrantyEnd?: string; // omitted -> warranty type NONE
  }): Promise<string> => {
    const m = await prisma.query(`SELECT id FROM manufacturers WHERE name = 'Lenovo'`);
    const res = await hr
      .post('/assets')
      .set(XRW)
      .send({
        category: 'LAPTOP',
        manufacturerId: (m.rows[0] as { id: string }).id,
        model: 'ThinkPad X1',
        serialNumber: `${RUN}-sn-${++serialCounter}`,
        currentCondition: 'GOOD',
        specs: { os: 'Linux', ramGb: 32 },
        purchase: {
          price: '1200.00',
          purchaseDate: opts.purchaseDate,
          vendor: 'CDW',
          conditionAtPurchase: 'NEW',
        },
        warranty: opts.warrantyEnd
          ? {
              warrantyType: 'MANUFACTURER',
              startDate: opts.purchaseDate,
              endDate: opts.warrantyEnd,
            }
          : { warrantyType: 'NONE' },
      })
      .expect(201);
    return (res.body as { id: string }).id;
  };

  const rowsFor = async (
    assetId: string,
  ): Promise<{ event_type: string; interval_label: string; event_date: string }[]> => {
    const res = await prisma.query(
      `SELECT event_type, interval_label, event_date::text FROM notifications
        WHERE asset_id = $1 ORDER BY event_type, interval_label`,
      [assetId],
    );
    return res.rows as { event_type: string; interval_label: string; event_date: string }[];
  };

  const labelsFor = async (assetId: string, eventType: string): Promise<string[]> =>
    (await rowsFor(assetId)).filter((r) => r.event_type === eventType).map((r) => r.interval_label);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [NotificationTestModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    job = app.get(NotificationGenerationJob);
    hr = request.agent(server());
    await hr.post('/probe/login/HR_ADMIN').set(XRW).expect(201);
  });

  afterAll(async () => {
    await prisma.query(`DELETE FROM assets WHERE serial_number LIKE $1`, [`${RUN}%`]);
    // Restore the migration-seeded defaults touched by the settings tests
    // (lifecycle_months is seed data other suites assert on — never delete).
    await prisma.query(
      `UPDATE app_settings SET value = '36'::jsonb WHERE key = 'lifecycle_months'`,
    );
    await prisma.query(`DELETE FROM app_settings WHERE key = 'notification_intervals'`);
    await prisma.query(
      `DELETE FROM audit_log WHERE actor_id IN (SELECT id FROM users WHERE idp_subject LIKE $1)`,
      [`${RUN}%`],
    );
    await prisma.query(`DELETE FROM users WHERE idp_subject LIKE $1`, [`${RUN}%`]);
    await app.close();
  });

  it('generates per-interval rows with catch-up, exactly once across two runs (AC-03)', async () => {
    // Fixture engineering around TODAY = 2026-07-22 (warranty end dates):
    //  atM6:   2027-01-22 — M6 mark lands exactly today (first eval at mark)
    //  missed: 2027-01-21 — M6 mark was yesterday (a "missed day": catch-up)
    //  atM3:   2026-10-22 — M6 + M3 due
    //  atM2:   2026-09-22 — M6/M3/M2 due
    //  atM1:   2026-08-22 — M6/M3/M2/M1 due
    //  expired:2026-07-01 — every interval incl. AT_EXPIRATION due at once
    //          (asset entered after the marks passed — FR-142 backdated rule)
    //  future: 2027-06-01 — M6 mark 2026-12-01 is in the future: nothing
    const atM6 = await createAsset({ purchaseDate: '2025-01-22', warrantyEnd: '2027-01-22' });
    const missed = await createAsset({ purchaseDate: '2025-01-21', warrantyEnd: '2027-01-21' });
    const atM3 = await createAsset({ purchaseDate: '2025-10-22', warrantyEnd: '2026-10-22' });
    const atM2 = await createAsset({ purchaseDate: '2025-09-22', warrantyEnd: '2026-09-22' });
    const atM1 = await createAsset({ purchaseDate: '2025-08-22', warrantyEnd: '2026-08-22' });
    const expired = await createAsset({ purchaseDate: '2024-07-01', warrantyEnd: '2026-07-01' });
    const future = await createAsset({ purchaseDate: '2026-06-01', warrantyEnd: '2027-06-01' });

    // Assertions are scoped to this suite's assets (serial LIKE RUN%):
    // other integration suites share the database and may generate rows
    // of their own between these two runs.
    const myAssets = new Set([atM6, missed, atM3, atM2, atM1, expired, future]);
    const countMine = async (): Promise<number> => {
      const res = await prisma.query(
        `SELECT count(*)::int AS n FROM notifications n
          JOIN assets a ON a.id = n.asset_id WHERE a.serial_number LIKE $1`,
        [`${RUN}%`],
      );
      return (res.rows[0] as { n: number }).n;
    };

    const first = await job.runAsOfBlocking(TODAY);
    expect(first.filter((r) => myAssets.has(r.asset_id)).length).toBeGreaterThan(0);

    // The AC sentence: run twice, row counts identical (FR-145 dedupe by
    // constraint — the second run inserts nothing for these fixtures).
    const countBefore = await countMine();
    const second = await job.runAsOfBlocking(TODAY);
    expect(second.filter((r) => myAssets.has(r.asset_id))).toHaveLength(0);
    expect(await countMine()).toBe(countBefore);

    // Warranty interval boundaries, asset by asset.
    expect(await labelsFor(atM6, 'WARRANTY_EXPIRATION')).toEqual(['M6']);
    expect(await labelsFor(missed, 'WARRANTY_EXPIRATION')).toEqual(['M6']); // missed-day catch-up
    expect(await labelsFor(atM3, 'WARRANTY_EXPIRATION')).toEqual(['M3', 'M6']);
    expect(await labelsFor(atM2, 'WARRANTY_EXPIRATION')).toEqual(['M2', 'M3', 'M6']);
    expect(await labelsFor(atM1, 'WARRANTY_EXPIRATION')).toEqual(['M1', 'M2', 'M3', 'M6']);
    expect(await labelsFor(expired, 'WARRANTY_EXPIRATION')).toEqual([
      'AT_EXPIRATION',
      'M1',
      'M2',
      'M3',
      'M6',
    ]);
    expect(await labelsFor(future, 'WARRANTY_EXPIRATION')).toEqual([]);

    // Lifecycle events ride the same run: `expired` was purchased
    // 2024-07-01, so lifecycle end (default 36 mo) is 2027-07-01 — within
    // 6 months of TODAY but not 3 (M6 mark 2027-01-01 > TODAY? no:
    // 2027-01-01 <= 2026-07-22 is false — M6 not due yet). `atM6`
    // (purchased 2025-01-22) has lifecycle end 2028-01-22: nothing due.
    expect(await labelsFor(atM6, 'LIFECYCLE_COMPLETION')).toEqual([]);
    expect(await labelsFor(expired, 'LIFECYCLE_COMPLETION')).toEqual([]);
  });

  it('lifecycle completion: months 35/36/37 boundaries with default L (AC-02 slice)', async () => {
    // Default lifecycle 36 mo. Purchases positioned so lifecycle end is
    // exactly today (36 mo ago), one month out (35 mo ago), and past
    // (37 mo ago → AT_EXPIRATION catch-up).
    const at = await createAsset({ purchaseDate: '2023-07-22' }); // end 2026-07-22
    const soon = await createAsset({ purchaseDate: '2023-08-22' }); // end 2026-08-22
    const past = await createAsset({ purchaseDate: '2023-06-22' }); // end 2026-06-22

    await job.runAsOfBlocking(TODAY);

    expect(await labelsFor(at, 'LIFECYCLE_COMPLETION')).toEqual([
      'AT_EXPIRATION',
      'M1',
      'M2',
      'M3',
      'M6',
    ]);
    expect(await labelsFor(soon, 'LIFECYCLE_COMPLETION')).toEqual(['M1', 'M2', 'M3', 'M6']);
    expect(await labelsFor(past, 'LIFECYCLE_COMPLETION')).toEqual([
      'AT_EXPIRATION',
      'M1',
      'M2',
      'M3',
      'M6',
    ]);
    // NONE-type warranty on all three: no warranty rows anywhere (AC-11).
    for (const id of [at, soon, past]) {
      expect(await labelsFor(id, 'WARRANTY_EXPIRATION')).toEqual([]);
    }
  });

  it('decommissioned assets generate nothing (FR-141)', async () => {
    const asset = await createAsset({ purchaseDate: '2022-01-01', warrantyEnd: '2024-01-01' });
    // Decommission workflow lands P8; set the state directly for the guard
    // (the API rejects direct writes of DECOMMISSIONED by design, FR-105).
    await prisma.query(
      `UPDATE assets SET status = 'DECOMMISSIONED', assigned_to = NULL WHERE id = $1`,
      [asset],
    );

    await job.runAsOfBlocking(TODAY);
    expect(await rowsFor(asset)).toEqual([]);
  });

  it('lifecycle_months setting shifts lifecycle events (AC-12 slice, DEC-01)', async () => {
    // Purchased 25 months ago: with default L=36 nothing is due at M6
    // (end 2027-06-22, mark 2026-12-22 in the future); with L=24 the end
    // (2026-06-22) is already past — full catch-up.
    const asset = await createAsset({ purchaseDate: '2024-06-22' });
    await job.runAsOfBlocking(TODAY);
    expect(await labelsFor(asset, 'LIFECYCLE_COMPLETION')).toEqual([]);

    await prisma.query(
      `INSERT INTO app_settings (key, value, updated_at) VALUES ('lifecycle_months', '24', now())
       ON CONFLICT (key) DO UPDATE SET value = '24'`,
    );
    await job.runAsOfBlocking(TODAY);
    expect(await labelsFor(asset, 'LIFECYCLE_COMPLETION')).toEqual([
      'AT_EXPIRATION',
      'M1',
      'M2',
      'M3',
      'M6',
    ]);
    // Restore the seeded default (other suites assert on this row).
    await prisma.query(
      `UPDATE app_settings SET value = '36'::jsonb WHERE key = 'lifecycle_months'`,
    );
  });

  it('notification_intervals setting narrows generation (FR-180 #5)', async () => {
    await prisma.query(
      `INSERT INTO app_settings (key, value, updated_at) VALUES ('notification_intervals', '[1,0]', now())
       ON CONFLICT (key) DO UPDATE SET value = '[1,0]'`,
    );
    // Warranty ended long ago: with intervals [1,0] only those two rows.
    const asset = await createAsset({ purchaseDate: '2025-01-01', warrantyEnd: '2026-01-01' });
    await job.runAsOfBlocking(TODAY);
    expect(await labelsFor(asset, 'WARRANTY_EXPIRATION')).toEqual(['AT_EXPIRATION', 'M1']);
    await prisma.query(`DELETE FROM app_settings WHERE key = 'notification_intervals'`);
  });

  it('event dates are recorded and the dedupe constraint is DB-level (FR-145)', async () => {
    const asset = await createAsset({ purchaseDate: '2025-02-01', warrantyEnd: '2026-02-01' });
    await job.runAsOfBlocking(TODAY);
    const rows = await rowsFor(asset);
    const warranty = rows.filter((r) => r.event_type === 'WARRANTY_EXPIRATION');
    expect(warranty.every((r) => r.event_date === '2026-02-01')).toBe(true);

    // Direct duplicate insert violates the constraint — not app logic.
    await expect(
      prisma.query(
        `INSERT INTO notifications (asset_id, event_type, interval_label, event_date)
         VALUES ($1, 'WARRANTY_EXPIRATION', 'M6', '2026-02-01')`,
        [asset],
      ),
    ).rejects.toMatchObject({ code: '23505' });
  });
});
