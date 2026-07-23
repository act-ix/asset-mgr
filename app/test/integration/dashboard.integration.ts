/**
 * P7-01 AC (FR-130/131): dashboard aggregates match hand-computed values.
 *
 * The suite pins its assets to a dedicated depreciation schedule
 * (L = 24, R = $100 fixed) so every expected figure below is a literal
 * hand computation of the FR-111 formula — independent of the global
 * settings. The local database is shared (and pre-populated), so every
 * assertion is a *delta* between a snapshot taken before and after the
 * fixtures are created; suites run sequentially (`--runInBand`), so
 * nothing else mutates the database between the two snapshots.
 *
 * Fixture ledger (dates relative to today, day-of-month clamped ≤ 28 so
 * `age()` month borrows never fire):
 *   A1 LAPTOP     $1300, 12 months old → value 1300 − 1200×12/24 = 700.00
 *   A2 SMARTPHONE $500,  32 months old → past L, floors at R = 100.00
 *   A3 LAPTOP     $200,   2 months old → 200 − 100×2/24 = 191.67;
 *                 warranty expires 2 months from now; assigned to an
 *                 employee later marked inactive (FR-171)
 *   A4 TABLET     $999.99, 1 month old, then set DECOMMISSIONED in SQL —
 *                 must vanish from every total except the status breakdown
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
import { DashboardModule } from '../../src/dashboard/dashboard.module';
import { DashboardCharts, DashboardSummary } from '../../src/dashboard/dashboard-dtos';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SchedulesModule } from '../../src/schedules/schedules.module';

const RUN = `p701-${Date.now()}`;

@Controller('probe')
class LoginProbeController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Post('login/:role')
  async login(@Req() req: Request, @Param('role') role: string): Promise<{ id: string }> {
    const res = await this.prisma.query(
      `INSERT INTO users (email, display_name, idp, idp_subject, role)
       VALUES ($1, 'P7-01 Probe', 'google', $2, $3)
       ON CONFLICT (idp, idp_subject) DO UPDATE SET role = EXCLUDED.role
       RETURNING id, role`,
      [`${RUN}-${role}@example.com`, `${RUN}-${role}`, role],
    );
    const row = res.rows[0] as { id: string; role: string };
    req.session.userId = row.id;
    req.session.role = row.role;
    req.session.loginAt = Date.now();
    req.session.lastActivityAt = Date.now();
    return { id: row.id };
  }
}

@Module({
  imports: [
    ConfigModule,
    PrismaModule,
    SessionModule,
    AssetsModule,
    SchedulesModule,
    DashboardModule,
  ],
  controllers: [LoginProbeController],
  providers: [
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_GUARD, useClass: SessionGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_FILTER, useClass: ProblemDetailsFilter },
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
  ],
})
class DashboardTestModule {}

type SupertestTarget = Parameters<typeof request>[0];
const XRW = { 'X-Requested-With': 'XMLHttpRequest' };

/** `n` months before today, day clamped to ≤ 28 (never a month borrow). */
const monthsAgo = (n: number): string => {
  const t = new Date();
  const d = new Date(
    Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - n, Math.min(t.getUTCDate(), 28)),
  );
  return d.toISOString().slice(0, 10);
};

/** YYYY-MM label `n` months from the current month (negative = past). */
const monthLabel = (n: number): string => {
  const t = new Date();
  const d = new Date(Date.UTC(t.getFullYear(), t.getMonth() + n, 1));
  return d.toISOString().slice(0, 7);
};

/** Exact money delta in cents between two 2-dp decimal strings. */
const centsDelta = (after: string, before: string): bigint =>
  BigInt(after.replace('.', '')) - BigInt(before.replace('.', ''));

const cents = (s: string): bigint => BigInt(s.replace('.', ''));

describe('dashboard aggregates (P7-01, FR-130/131)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let hr: TestAgent;
  let before: { summary: DashboardSummary; charts: DashboardCharts };
  let after: { summary: DashboardSummary; charts: DashboardCharts };
  let assetIds: string[];
  let serialCounter = 0;

  const server = (): SupertestTarget => app.getHttpServer() as SupertestTarget;

  const snapshot = async (): Promise<{ summary: DashboardSummary; charts: DashboardCharts }> => {
    const summary = await hr.get('/dashboard/summary').expect(200);
    const charts = await hr.get('/dashboard/charts').expect(200);
    return { summary: summary.body as DashboardSummary, charts: charts.body as DashboardCharts };
  };

  /** Create an asset, then pin it to the suite's schedule (the override is
   *  an update-only field per P4-09 — creation resolves category/global). */
  const createAsset = async (
    scheduleId: string,
    body: Record<string, unknown>,
  ): Promise<string> => {
    // Manufacturers are category-scoped (FR-102): pick one that offers it.
    const m = await prisma.query(
      `SELECT id FROM manufacturers WHERE $1 = ANY(categories) ORDER BY name LIMIT 1`,
      [body.category],
    );
    const res = await hr
      .post('/assets')
      .set(XRW)
      .send({
        manufacturerId: (m.rows[0] as { id: string }).id,
        serialNumber: `${RUN}-sn-${++serialCounter}`,
        currentCondition: 'GOOD',
        specs: {},
        ...body,
      });
    if (res.status !== 201) throw new Error(`create failed: ${JSON.stringify(res.body)}`);
    const id = (res.body as { id: string }).id;
    await hr
      .patch(`/assets/${id}`)
      .set(XRW)
      .send({ depreciationScheduleId: scheduleId })
      .expect(200);
    return id;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [DashboardTestModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);

    hr = request.agent(server());
    await hr.post('/probe/login/HR_ADMIN').set(XRW).expect(201);
    const appAdmin = request.agent(server());
    await appAdmin.post('/probe/login/APP_ADMIN').set(XRW).expect(201);

    // Pin the schedule every fixture uses: L = 24, R = $100.00 fixed.
    const sched = await appAdmin
      .post('/schedules')
      .set(XRW)
      .send({
        name: `${RUN}-sched`,
        usefulLifeMonths: 24,
        residualType: 'FIXED_USD',
        residualValue: '100.00',
      })
      .expect(201);
    const scheduleId = (sched.body as { id: string }).id;

    // The lifecycle timeline (FR-131 #4) uses the global setting (DEC-07);
    // pin it to the seeded default so A2's completion month is exact.
    await prisma.query(
      `UPDATE app_settings SET value = '36'::jsonb WHERE key = 'lifecycle_months'`,
    );

    before = await snapshot();

    const a1 = await createAsset(scheduleId, {
      category: 'LAPTOP',
      model: 'ThinkPad X1',
      purchase: {
        price: '1300.00',
        purchaseDate: monthsAgo(12),
        vendor: 'CDW',
        conditionAtPurchase: 'NEW',
      },
      warranty: { warrantyType: 'NONE' },
    });
    const a2 = await createAsset(scheduleId, {
      category: 'SMARTPHONE',
      model: 'Pixel 10',
      specs: { imei: '490154203237518' }, // FR-103: phones carry an IMEI
      purchase: {
        price: '500.00',
        purchaseDate: monthsAgo(32),
        vendor: 'CDW',
        conditionAtPurchase: 'NEW',
      },
      warranty: { warrantyType: 'NONE' },
    });
    const a3 = await createAsset(scheduleId, {
      category: 'LAPTOP',
      model: 'ThinkPad T14',
      purchase: {
        price: '200.00',
        purchaseDate: monthsAgo(2),
        vendor: 'CDW',
        conditionAtPurchase: 'NEW',
      },
      warranty: {
        warrantyType: 'MANUFACTURER',
        startDate: monthsAgo(2),
        endDate: `${monthLabel(2)}-15`, // expires 2 months from now (FR-131 #4)
      },
    });
    const a4 = await createAsset(scheduleId, {
      category: 'TABLET',
      model: 'iPad Air',
      purchase: {
        price: '999.99',
        purchaseDate: monthsAgo(1),
        vendor: 'CDW',
        conditionAtPurchase: 'NEW',
      },
      warranty: { warrantyType: 'NONE' },
    });
    assetIds = [a1, a2, a3, a4];

    // FR-171 fixture: assign A3 to an active employee, then mark the
    // employee inactive (only the Workspace sync does this in production).
    const emp = await prisma.query(
      `INSERT INTO workspace_employees (google_id, primary_email, full_name, last_synced_at)
       VALUES ($1, $2, 'Ida Inactive', now()) RETURNING id`,
      [`${RUN}-google`, `${RUN}-ida@example.com`],
    );
    const empId = (emp.rows[0] as { id: string }).id;
    await hr.patch(`/assets/${a3}`).set(XRW).send({ assignedTo: empId }).expect(200);
    await prisma.query(`UPDATE workspace_employees SET active = false WHERE id = $1`, [empId]);

    // Decommissioned assets exist only via the P8-01 workflow; set the
    // status directly to prove the dashboard excludes them (task P7-01).
    await prisma.query(`UPDATE assets SET status = 'DECOMMISSIONED' WHERE id = $1`, [a4]);

    after = await snapshot();
  });

  afterAll(async () => {
    await prisma.query(`DELETE FROM assets WHERE serial_number LIKE $1`, [`${RUN}%`]);
    await prisma.query(`DELETE FROM depreciation_schedules WHERE name LIKE $1`, [`${RUN}%`]);
    await prisma.query(`DELETE FROM workspace_employees WHERE google_id LIKE $1`, [`${RUN}%`]);
    await prisma.query(
      `DELETE FROM audit_log WHERE actor_id IN (SELECT id FROM users WHERE idp_subject LIKE $1)`,
      [`${RUN}%`],
    );
    await prisma.query(`DELETE FROM users WHERE idp_subject LIKE $1`, [`${RUN}%`]);
    await app.close();
  });

  const catRow = (
    s: DashboardSummary,
    category: string,
  ): { count: number; originalValue: string; currentValue: string } => {
    const row = s.byCategory.find((c) => c.category === category);
    if (!row) throw new Error(`missing category ${category}`);
    return row;
  };

  it('summary totals match hand-computed values; decommissioned excluded (AC)', () => {
    // A1 700.00 + A2 100.00 + A3 191.67 = 991.67; A4 excluded.
    expect(after.summary.totals.assetCount - before.summary.totals.assetCount).toBe(3);
    expect(
      centsDelta(after.summary.totals.originalValue, before.summary.totals.originalValue),
    ).toBe(cents('2000.00'));
    expect(centsDelta(after.summary.totals.currentValue, before.summary.totals.currentValue)).toBe(
      cents('991.67'),
    );
  });

  it('per-category values match hand-computed values (FR-130)', () => {
    const lapAfter = catRow(after.summary, 'LAPTOP');
    const lapBefore = catRow(before.summary, 'LAPTOP');
    expect(lapAfter.count - lapBefore.count).toBe(2);
    expect(centsDelta(lapAfter.originalValue, lapBefore.originalValue)).toBe(cents('1500.00'));
    expect(centsDelta(lapAfter.currentValue, lapBefore.currentValue)).toBe(cents('891.67'));

    const phoneAfter = catRow(after.summary, 'SMARTPHONE');
    const phoneBefore = catRow(before.summary, 'SMARTPHONE');
    expect(phoneAfter.count - phoneBefore.count).toBe(1);
    expect(centsDelta(phoneAfter.currentValue, phoneBefore.currentValue)).toBe(cents('100.00')); // residual floor

    // A4 (TABLET) is decommissioned — no category contribution at all.
    const tabAfter = catRow(after.summary, 'TABLET');
    const tabBefore = catRow(before.summary, 'TABLET');
    expect(tabAfter.count - tabBefore.count).toBe(0);
    expect(centsDelta(tabAfter.originalValue, tabBefore.originalValue)).toBe(0n);
  });

  it('status breakdown counts every status, including DECOMMISSIONED', () => {
    const count = (s: DashboardSummary, status: string): number =>
      s.byStatus.find((r) => r.status === status)?.count ?? 0;
    expect(count(after.summary, 'IN_STOCK') - count(before.summary, 'IN_STOCK')).toBe(2);
    expect(count(after.summary, 'ASSIGNED') - count(before.summary, 'ASSIGNED')).toBe(1);
    expect(count(after.summary, 'DECOMMISSIONED') - count(before.summary, 'DECOMMISSIONED')).toBe(
      1,
    );
  });

  it('flags assets assigned to inactive employees (FR-171)', () => {
    expect(after.summary.inactiveAssignees.count - before.summary.inactiveAssignees.count).toBe(1);
    const flagged = after.summary.inactiveAssignees.assets.find((a) => a.id === assetIds[2]);
    expect(flagged).toBeDefined();
    expect(flagged?.assigneeName).toBe('Ida Inactive');
    expect(flagged?.assetTag).toMatch(/^AST-\d{6}$/);
  });

  it('value-over-time series matches hand-computed values per month (FR-131 #1)', () => {
    const at = (
      snap: DashboardCharts,
      label: string,
    ): { originalValue: string; currentValue: string } =>
      snap.valueOverTime.find((p) => p.month === label) ?? {
        // A label absent from the earlier snapshot means the axis did not
        // reach it — the portfolio was worth nothing there.
        originalValue: '0.00',
        currentValue: '0.00',
      };

    // 12 months ago (A1 just purchased, A2 at 20 elapsed months):
    //   original: 1300 + 500 = 1800
    //   current:  1300.00 + (500 − 400×20/24 = 166.67) = 1466.67
    const p12After = at(after.charts, monthLabel(-12));
    const p12Before = at(before.charts, monthLabel(-12));
    expect(centsDelta(p12After.originalValue, p12Before.originalValue)).toBe(cents('1800.00'));
    expect(centsDelta(p12After.currentValue, p12Before.currentValue)).toBe(cents('1466.67'));

    // Current month (as-of today): matches the summary card exactly.
    const nowAfter = at(after.charts, monthLabel(0));
    const nowBefore = at(before.charts, monthLabel(0));
    expect(centsDelta(nowAfter.originalValue, nowBefore.originalValue)).toBe(cents('2000.00'));
    expect(centsDelta(nowAfter.currentValue, nowBefore.currentValue)).toBe(cents('991.67'));
    expect(nowAfter.currentValue).toBe(after.summary.totals.currentValue);

    // 40 months ago predates every fixture: zero delta.
    const p40After = at(after.charts, monthLabel(-40));
    const p40Before = at(before.charts, monthLabel(-40));
    expect(centsDelta(p40After.originalValue, p40Before.originalValue)).toBe(0n);
  });

  it('age histogram buckets by complete months elapsed (FR-131 #3)', () => {
    const count = (snap: DashboardCharts, bucket: string): number =>
      snap.ageHistogram.find((b) => b.bucket === bucket)?.count ?? 0;
    // A3 at 2 months → 0-6; A1 at 12 → 12-24; A2 at 32 → 24-36; A4 excluded.
    expect(count(after.charts, '0-6') - count(before.charts, '0-6')).toBe(1);
    expect(count(after.charts, '12-24') - count(before.charts, '12-24')).toBe(1);
    expect(count(after.charts, '24-36') - count(before.charts, '24-36')).toBe(1);
    expect(count(after.charts, '6-12') - count(before.charts, '6-12')).toBe(0);
    expect(count(after.charts, '36+') - count(before.charts, '36+')).toBe(0);
  });

  it('expiration timeline covers the next 6 months (FR-131 #4)', () => {
    expect(after.charts.expirations.map((e) => e.month)).toEqual(
      [0, 1, 2, 3, 4, 5].map(monthLabel),
    );

    const at = (
      snap: DashboardCharts,
      label: string,
    ): { warrantyExpirations: number; lifecycleCompletions: number } =>
      snap.expirations.find((e) => e.month === label) ?? {
        warrantyExpirations: 0,
        lifecycleCompletions: 0,
      };

    // A3's warranty ends 2 months out; A1/A2/A4 contribute nothing
    // (NONE warranties have no end date, AC-11; A4 is decommissioned).
    const m2After = at(after.charts, monthLabel(2));
    const m2Before = at(before.charts, monthLabel(2));
    expect(m2After.warrantyExpirations - m2Before.warrantyExpirations).toBe(1);

    // Lifecycle completion uses the *global* 36-month setting (DEC-07),
    // never the asset schedule's L = 24: A2 (32 months old) completes
    // 4 months out; nothing else lands inside the window.
    const m4After = at(after.charts, monthLabel(4));
    const m4Before = at(before.charts, monthLabel(4));
    expect(m4After.lifecycleCompletions - m4Before.lifecycleCompletions).toBe(1);
    for (const n of [0, 1, 2, 3, 5]) {
      expect(
        at(after.charts, monthLabel(n)).lifecycleCompletions -
          at(before.charts, monthLabel(n)).lifecycleCompletions,
      ).toBe(0);
    }
  });

  it('charts byCategory matches the summary card values (FR-131 #2)', () => {
    for (const category of ['LAPTOP', 'SMARTPHONE', 'TABLET', 'DESKTOP']) {
      const chart = after.charts.byCategory.find((c) => c.category === category);
      const card = after.summary.byCategory.find((c) => c.category === category);
      expect(chart?.count).toBe(card?.count);
      expect(chart?.currentValue).toBe(card?.currentValue);
    }
  });

  it('dashboard endpoints are readable by View Only (FR-165)', async () => {
    const viewer = request.agent(server());
    await viewer.post('/probe/login/VIEW_ONLY').set(XRW).expect(201);
    await viewer.get('/dashboard/summary').expect(200);
    await viewer.get('/dashboard/charts').expect(200);
  });
});
