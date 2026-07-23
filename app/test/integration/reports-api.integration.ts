/**
 * P7-03 AC (FR-135, FR-112, FR-155/156, NFR-207, AC-14):
 *  - depreciation report horizons (+3/6/12/18/24/36) match hand-computed
 *    FR-111 values for one asset per parameter source — asset schedule,
 *    category schedule, global fallback — including a residual-floor case
 *    reached mid-horizon; subtotals/grand totals equal the sum of rows;
 *    decommissioned assets excluded
 *  - per-asset monthly depreciation table (months 0…L)
 *  - warranty report buckets + `None` assets listed separately
 *  - lifecycle report past/approaching against the global setting
 *  - assignment report by employee
 *  - decommission report: sold gain/loss, disposed book value + cost as
 *    separate columns, write-off loss — all from the *frozen* book value;
 *    buyer contact redacted for View Only in JSON and CSV (D§14a)
 *  - filter whitelists reject unknown params (D§6.1); CSV export works
 *
 * Fixtures are suite-created (RUN-prefixed serials) — reports return
 * global rows, so per-asset assertions match on our IDs and totals are
 * checked for *consistency* (subtotal = sum of its rows), which holds on
 * any database state. Suites run sequentially (--runInBand).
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
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import {
  DecommissionReport,
  DepreciationReport,
  DepreciationScheduleTable,
  LifecycleReport,
  ValueReport,
  WarrantyReport,
} from '../../src/reports/report-dtos';
import { ReportsModule } from '../../src/reports/reports.module';
import { SchedulesModule } from '../../src/schedules/schedules.module';

const RUN = `p703-${Date.now()}`;

@Controller('probe')
class LoginProbeController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Post('login/:role')
  async login(@Req() req: Request, @Param('role') role: string): Promise<{ id: string }> {
    const res = await this.prisma.query(
      `INSERT INTO users (email, display_name, idp, idp_subject, role)
       VALUES ($1, 'P7-03 Probe', 'google', $2, $3)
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
    ReportsModule,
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
class ReportsTestModule {}

type SupertestTarget = Parameters<typeof request>[0];
const XRW = { 'X-Requested-With': 'XMLHttpRequest' };

/** `n` months before today, day clamped ≤ 28 (no age() month borrow). */
const monthsAgo = (n: number): string => {
  const t = new Date();
  const d = new Date(
    Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - n, Math.min(t.getUTCDate(), 28)),
  );
  return d.toISOString().slice(0, 10);
};
const daysFromNow = (n: number): string =>
  new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

const cents = (s: string): bigint => BigInt(s.replace('.', '').replace('−', '-'));
const sumCents = (values: (string | null)[]): bigint =>
  values.reduce<bigint>((acc, v) => acc + (v ? cents(v) : 0n), 0n);

describe('report queries + CSV export (P7-03, FR-135)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let hr: TestAgent;
  let appAdmin: TestAgent;
  let viewer: TestAgent;
  let serialCounter = 0;
  let savedLaptopAssignment: { scheduleId: string; assignedBy: string } | null = null;
  let assetScheduleId: string; // L=24, R=$100 fixed
  let catScheduleId: string; // L=12, R=10 % — assigned to DESKTOP
  let empId: string;

  // Fixture asset IDs (see ledger in the header comment).
  let fGlobal: string; // LAPTOP  $3600, 12 mo old, global fallback (36/0)
  let fCategory: string; // DESKTOP $1000, 6 mo old, category schedule
  let fAsset: string; // SMARTPHONE $500, 20 mo old, asset schedule → floor case
  let fLifePast: string; // LAPTOP 40 mo old → lifecycle past
  let fLifeSoon: string; // LAPTOP 35 mo old → lifecycle ~1 mo out
  let dSold: string; // decommissioned SOLD
  let dDisposed: string; // decommissioned DISPOSED
  let dWrittenOff: string; // decommissioned WRITTEN_OFF

  const server = (): SupertestTarget => app.getHttpServer() as SupertestTarget;

  const createAsset = async (body: Record<string, unknown>): Promise<string> => {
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
        purchase: {
          price: '100.00',
          purchaseDate: monthsAgo(1),
          vendor: 'CDW',
          conditionAtPurchase: 'NEW',
        },
        warranty: { warrantyType: 'NONE' },
        ...body,
      });
    if (res.status !== 201) throw new Error(`create failed: ${JSON.stringify(res.body)}`);
    return (res.body as { id: string }).id;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ReportsTestModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);

    hr = request.agent(server());
    await hr.post('/probe/login/HR_ADMIN').set(XRW).expect(201);
    appAdmin = request.agent(server());
    await appAdmin.post('/probe/login/APP_ADMIN').set(XRW).expect(201);
    viewer = request.agent(server());
    await viewer.post('/probe/login/VIEW_ONLY').set(XRW).expect(201);

    // Pin the global fallbacks to the seeded defaults (DEC-01/02).
    await prisma.query(
      `UPDATE app_settings SET value = '36'::jsonb WHERE key = 'lifecycle_months'`,
    );
    await prisma.query(
      `UPDATE app_settings SET value = '0.00'::jsonb WHERE key = 'residual_value'`,
    );
    // The global-fallback asset lives in LAPTOP: park any existing category
    // assignment for the suite's duration and restore it in afterAll.
    const existing = await prisma.query(
      `SELECT schedule_id, assigned_by FROM category_schedule_assignments WHERE category = 'LAPTOP'`,
    );
    const existingRow = existing.rows[0] as
      { schedule_id: string; assigned_by: string } | undefined;
    savedLaptopAssignment = existingRow
      ? { scheduleId: existingRow.schedule_id, assignedBy: existingRow.assigned_by }
      : null;
    if (savedLaptopAssignment) {
      await prisma.query(`DELETE FROM category_schedule_assignments WHERE category = 'LAPTOP'`);
    }

    // Parameter sources (AC-14): asset-level and category-level schedules.
    const sa = await appAdmin
      .post('/schedules')
      .set(XRW)
      .send({
        name: `${RUN}-asset-sched`,
        usefulLifeMonths: 24,
        residualType: 'FIXED_USD',
        residualValue: '100.00',
      })
      .expect(201);
    assetScheduleId = (sa.body as { id: string }).id;
    const sc = await appAdmin
      .post('/schedules')
      .set(XRW)
      .send({
        name: `${RUN}-cat-sched`,
        usefulLifeMonths: 12,
        residualType: 'PERCENT',
        residualValue: '10',
      })
      .expect(201);
    catScheduleId = (sc.body as { id: string }).id;
    await appAdmin
      .put('/settings/category-schedules/DESKTOP')
      .set(XRW)
      .send({ scheduleId: catScheduleId })
      .expect(200);

    // --- valuation fixtures -------------------------------------------------
    fGlobal = await createAsset({
      category: 'LAPTOP',
      model: 'ThinkPad X1',
      purchase: {
        price: '3600.00',
        purchaseDate: monthsAgo(12),
        vendor: 'CDW',
        conditionAtPurchase: 'NEW',
      },
      warranty: {
        warrantyType: 'MANUFACTURER',
        startDate: monthsAgo(12),
        endDate: daysFromNow(45), // → D60 bucket
      },
    });
    fCategory = await createAsset({
      category: 'DESKTOP',
      model: 'OptiPlex 7000',
      purchase: {
        price: '1000.00',
        purchaseDate: monthsAgo(6),
        vendor: 'CDW',
        conditionAtPurchase: 'NEW',
      },
      warranty: {
        warrantyType: 'DELL_PROSUPPORT',
        startDate: monthsAgo(6),
        endDate: daysFromNow(-10), // → EXPIRED bucket
      },
    });
    fAsset = await createAsset({
      category: 'SMARTPHONE',
      model: 'Pixel 10',
      specs: { imei: '490154203237518' },
      purchase: {
        price: '500.00',
        purchaseDate: monthsAgo(20),
        vendor: 'CDW',
        conditionAtPurchase: 'NEW',
      },
      warranty: { warrantyType: 'NONE' }, // → noWarranty section
    });
    await hr
      .patch(`/assets/${fAsset}`)
      .set(XRW)
      .send({ depreciationScheduleId: assetScheduleId })
      .expect(200);

    // --- lifecycle fixtures (global L = 36) ----------------------------------
    fLifePast = await createAsset({
      category: 'LAPTOP',
      model: 'ThinkPad Old',
      purchase: {
        price: '360.00',
        purchaseDate: monthsAgo(40),
        vendor: 'CDW',
        conditionAtPurchase: 'USED',
      },
      warranty: { warrantyType: 'NONE' },
    });
    fLifeSoon = await createAsset({
      category: 'LAPTOP',
      model: 'ThinkPad Aging',
      purchase: {
        price: '360.00',
        purchaseDate: monthsAgo(35),
        vendor: 'CDW',
        conditionAtPurchase: 'USED',
      },
      warranty: { warrantyType: 'NONE' },
    });

    // --- assignment fixture --------------------------------------------------
    const emp = await prisma.query(
      `INSERT INTO workspace_employees (google_id, primary_email, full_name, last_synced_at)
       VALUES ($1, $2, 'Alex Assignee', now()) RETURNING id`,
      [`${RUN}-google`, `${RUN}-alex@example.com`],
    );
    empId = (emp.rows[0] as { id: string }).id;
    await hr.patch(`/assets/${fGlobal}`).set(XRW).send({ assignedTo: empId }).expect(200);

    // --- decommission fixtures (workflow is P8-01; seed rows directly) -------
    const seedDecommission = async (
      type: string,
      columns: string,
      values: string,
      params: unknown[],
    ): Promise<string> => {
      const assetId = await createAsset({
        category: 'TABLET',
        model: `iPad ${type}`,
      });
      await prisma.query(
        `UPDATE assets SET status = 'DECOMMISSIONED', assigned_to = NULL WHERE id = $1`,
        [assetId],
      );
      const performer = await prisma.query(`SELECT id FROM users WHERE idp_subject = $1`, [
        `${RUN}-HR_ADMIN`,
      ]);
      await prisma.query(
        `INSERT INTO decommissions
           (asset_id, decommission_type, decommission_date, book_value_at_decommission,
            performed_by, ${columns})
         VALUES ($1, $2, CURRENT_DATE, $3, $4, ${values})`,
        [assetId, type, params[0], (performer.rows[0] as { id: string }).id, ...params.slice(1)],
      );
      return assetId;
    };

    dSold = await seedDecommission(
      'SOLD',
      `condition_at_decommission, buyer_name, buyer_email, buyer_phone, buyer_address,
       sale_price, sale_date, parts_included`,
      `'GOOD', $5, $6, $7, $8, $9, $10, '{CHARGER}'`,
      [
        '400.00',
        'Bob Buyer',
        `${RUN}-buyer@example.com`,
        '555-0100',
        '1 Main St',
        '500.00',
        monthsAgo(1),
      ],
    );
    dDisposed = await seedDecommission(
      'DISPOSED',
      `condition_at_decommission, disposal_company, disposal_cost, disposal_date, data_destruction`,
      `'POOR', $5, $6, $7, 'DESTROYED_BY_VENDOR'`,
      ['200.00', 'EcoRecycle', '25.00', monthsAgo(1)],
    );
    dWrittenOff = await seedDecommission(
      'WRITTEN_OFF',
      `writeoff_date, writeoff_circumstances, incident_report_ref`,
      `$5, 'Stolen from vehicle', $6`,
      ['150.00', monthsAgo(2), 'IR-1234'],
    );
  });

  afterAll(async () => {
    await prisma.query(
      `DELETE FROM decommissions WHERE asset_id IN
         (SELECT id FROM assets WHERE serial_number LIKE $1)`,
      [`${RUN}%`],
    );
    await prisma.query(`DELETE FROM assets WHERE serial_number LIKE $1`, [`${RUN}%`]);
    await prisma.query(`DELETE FROM category_schedule_assignments WHERE category = 'DESKTOP'`);
    if (savedLaptopAssignment) {
      await prisma.query(
        `INSERT INTO category_schedule_assignments (category, schedule_id, assigned_by)
         VALUES ('LAPTOP', $1, $2)
         ON CONFLICT (category) DO UPDATE SET schedule_id = EXCLUDED.schedule_id`,
        [savedLaptopAssignment.scheduleId, savedLaptopAssignment.assignedBy],
      );
    }
    await prisma.query(`DELETE FROM depreciation_schedules WHERE name LIKE $1`, [`${RUN}%`]);
    await prisma.query(`DELETE FROM workspace_employees WHERE google_id LIKE $1`, [`${RUN}%`]);
    await prisma.query(
      `DELETE FROM audit_log WHERE actor_id IN (SELECT id FROM users WHERE idp_subject LIKE $1)`,
      [`${RUN}%`],
    );
    await prisma.query(`DELETE FROM users WHERE idp_subject LIKE $1`, [`${RUN}%`]);
    await app.close();
  });

  // --- AC-14: depreciation horizons -----------------------------------------

  it('depreciation horizons match hand-computed values per parameter source (AC-14)', async () => {
    const res = await hr.get('/reports/depreciation').expect(200);
    const report = res.body as DepreciationReport;
    const row = (id: string): DepreciationReport['rows'][number] => {
      const r = report.rows.find((x) => x.id === id);
      if (!r) throw new Error(`row ${id} missing`);
      return r;
    };

    // Global fallback (L=36, R=0): $3600 at 12 months = 2400.00;
    // +3 → 2100.00, +6 → 1800.00, +12 → 1200.00, +18 → 600.00,
    // +24 → months 36 = 0.00, +36 → clamped at L → 0.00.
    const g = row(fGlobal);
    expect(g.scheduleSource).toBe('GLOBAL');
    expect(g.scheduleName).toBe('Global default');
    expect(g.currentValue).toBe('2400.00');
    expect(g.projected).toEqual({
      h3: '2100.00',
      h6: '1800.00',
      h12: '1200.00',
      h18: '600.00',
      h24: '0.00',
      h36: '0.00',
    });

    // Category schedule (L=12, R=10 % of $1000 = $100): at 6 months
    // = 1000 − 900×6/12 = 550.00; +3 → 325.00; +6 → floor 100.00; beyond
    // stays at the residual floor (AC-14 floor case for PERCENT).
    const c = row(fCategory);
    expect(c.scheduleSource).toBe('CATEGORY');
    expect(c.currentValue).toBe('550.00');
    expect(c.projected).toEqual({
      h3: '325.00',
      h6: '100.00',
      h12: '100.00',
      h18: '100.00',
      h24: '100.00',
      h36: '100.00',
    });

    // Asset schedule (L=24, R=$100): $500 at 20 months = 166.67;
    // +3 → month 23 = 116.67; +6 → month 26 ≥ L → residual floor 100.00
    // (the AC-14 "reaches its floor mid-horizon" case).
    const a = row(fAsset);
    expect(a.scheduleSource).toBe('ASSET');
    expect(a.scheduleName).toBe(`${RUN}-asset-sched`);
    expect(a.currentValue).toBe('166.67');
    expect(a.projected).toEqual({
      h3: '116.67',
      h6: '100.00',
      h12: '100.00',
      h18: '100.00',
      h24: '100.00',
      h36: '100.00',
    });

    // Decommissioned assets are excluded (AC-14).
    for (const id of [dSold, dDisposed, dWrittenOff]) {
      expect(report.rows.find((x) => x.id === id)).toBeUndefined();
    }
  });

  it('depreciation subtotals and grand total equal the sum of their rows (AC-14)', async () => {
    const res = await hr.get('/reports/depreciation').expect(200);
    const report = res.body as DepreciationReport;

    for (const subtotal of report.categoryTotals) {
      const rows = report.rows.filter((r) => r.category === subtotal.category);
      expect(rows).toHaveLength(subtotal.count);
      expect(sumCents(rows.map((r) => r.currentValue))).toBe(cents(subtotal.currentValue));
      for (const h of ['h3', 'h6', 'h12', 'h18', 'h24', 'h36'] as const) {
        expect(sumCents(rows.map((r) => r.projected[h]))).toBe(cents(subtotal.projected[h]));
      }
    }
    expect(report.rows).toHaveLength(report.grandTotal.count);
    expect(sumCents(report.rows.map((r) => r.currentValue))).toBe(
      cents(report.grandTotal.currentValue),
    );
    for (const h of ['h3', 'h6', 'h12', 'h18', 'h24', 'h36'] as const) {
      expect(sumCents(report.rows.map((r) => r.projected[h]))).toBe(
        cents(report.grandTotal.projected[h]),
      );
    }
  });

  it('per-asset monthly depreciation table spans months 0…L (FR-135 #4)', async () => {
    const res = await hr.get(`/reports/depreciation/schedule/${fAsset}`).expect(200);
    const table = res.body as DepreciationScheduleTable;
    expect(table.lifeMonths).toBe(24);
    expect(table.residualValue).toBe('100.00');
    expect(table.rows).toHaveLength(25); // 0…24 inclusive
    expect(table.rows[0]).toMatchObject({ month: 0, value: '500.00' });
    expect(table.rows[20].value).toBe('166.67'); // matches the report row today
    expect(table.rows[24].value).toBe('100.00'); // residual at L
    expect(table.rows[12].value).toBe('300.00'); // 500 − 400×12/24

    await hr.get(`/reports/depreciation/schedule/${dSold}`).expect(404); // decommissioned
  });

  // --- Value + inventory ------------------------------------------------------

  it('value report totals are consistent and per-asset values match (FR-135 #2)', async () => {
    const res = await hr.get('/reports/value').expect(200);
    const report = res.body as ValueReport;

    const g = report.rows.find((r) => r.id === fGlobal);
    expect(g?.price).toBe('3600.00');
    expect(g?.currentValue).toBe('2400.00');

    for (const subtotal of report.categoryTotals) {
      const rows = report.rows.filter((r) => r.category === subtotal.category);
      expect(rows).toHaveLength(subtotal.count);
      expect(sumCents(rows.map((r) => r.price))).toBe(cents(subtotal.originalValue));
      expect(sumCents(rows.map((r) => r.currentValue))).toBe(cents(subtotal.currentValue));
    }
    expect(sumCents(report.rows.map((r) => r.price))).toBe(cents(report.grandTotal.originalValue));

    // Decommissioned assets never appear in value totals (FR-150).
    expect(report.rows.find((r) => r.id === dSold)).toBeUndefined();
  });

  it('inventory report carries all fields and supports filters (FR-135 #1)', async () => {
    const res = await hr
      .get('/reports/inventory')
      .query({ category: 'LAPTOP', sort: 'price:desc' })
      .expect(200);
    const rows = (
      res.body as { rows: { id: string; serialNumber: string; price: string | null }[] }
    ).rows;
    const mine = rows.filter((r) => r.serialNumber.startsWith(RUN));
    expect(mine.map((r) => r.id)).toEqual(expect.arrayContaining([fGlobal, fLifePast, fLifeSoon]));
    // Sorted by price desc among our rows: 3600 before 360.
    expect(mine[0].id).toBe(fGlobal);

    // Inventory includes decommissioned assets when asked (current status).
    const dec = await hr.get('/reports/inventory').query({ status: 'DECOMMISSIONED' }).expect(200);
    const decRows = (dec.body as { rows: { id: string }[] }).rows;
    expect(decRows.map((r) => r.id)).toEqual(expect.arrayContaining([dSold]));
  });

  // --- Warranty + lifecycle + assignment ---------------------------------------

  it('warranty report buckets by window and lists None separately (FR-135 #5)', async () => {
    const res = await hr.get('/reports/warranty').expect(200);
    const report = res.body as WarrantyReport;

    expect(report.rows.find((r) => r.id === fGlobal)?.bucket).toBe('D60');
    expect(report.rows.find((r) => r.id === fCategory)?.bucket).toBe('EXPIRED');
    // NONE-type assets are never bucket rows — separate section (FR-110).
    expect(report.rows.find((r) => r.id === fAsset)).toBeUndefined();
    expect(report.noWarranty.map((r) => r.id)).toEqual(expect.arrayContaining([fAsset]));
  });

  it('lifecycle report flags past and approaching completion (FR-135 #6, FR-140)', async () => {
    const res = await hr.get('/reports/lifecycle').query({ withinDays: 90 }).expect(200);
    const report = res.body as LifecycleReport;

    const past = report.rows.find((r) => r.id === fLifePast);
    expect(past?.past).toBe(true);
    expect(past?.monthsRemaining).toBe(-4); // 40 months old, L = 36

    const soon = report.rows.find((r) => r.id === fLifeSoon);
    expect(soon?.past).toBe(false);
    expect(soon?.monthsRemaining).toBe(1); // 35 months old

    // 12 months old → lifecycle end 24 months out: outside the window.
    expect(report.rows.find((r) => r.id === fGlobal)).toBeUndefined();
  });

  it('assignment report lists assets by employee (FR-135 #7)', async () => {
    const res = await hr.get('/reports/assignment').expect(200);
    const rows = (res.body as { rows: { id: string; assigneeName: string; assigneeId: string }[] })
      .rows;
    const mine = rows.find((r) => r.id === fGlobal);
    expect(mine?.assigneeName).toBe('Alex Assignee');
    expect(mine?.assigneeId).toBe(empId);
  });

  // --- Decommission report (FR-155/156, NFR-207) --------------------------------

  it('decommission report derives gain/loss from the frozen book value (FR-155/156)', async () => {
    const res = await hr.get('/reports/decommission').expect(200);
    const report = res.body as DecommissionReport;
    const byAsset = (model: string): DecommissionReport['rows'][number] => {
      const r = report.rows.find((x) => x.model === model);
      if (!r) throw new Error(`${model} missing`);
      return r;
    };

    const sold = byAsset('iPad SOLD');
    expect(sold.bookValueAtDecommission).toBe('400.00');
    expect(sold.salePrice).toBe('500.00');
    expect(sold.gainLoss).toBe('100.00'); // sale − frozen book value
    expect(sold.buyerName).toBe('Bob Buyer');

    const disposed = byAsset('iPad DISPOSED');
    expect(disposed.bookValueAtDecommission).toBe('200.00'); // separate columns
    expect(disposed.disposalCost).toBe('25.00');
    expect(disposed.totalLoss).toBe('225.00'); // book value + disposal cost
    expect(disposed.gainLoss).toBeNull();

    const writtenOff = byAsset('iPad WRITTEN_OFF');
    expect(writtenOff.writeoffLoss).toBe('150.00'); // loss = frozen book value
    expect(writtenOff.salePrice).toBeNull();

    // FR-155/AC-12 slice: a later settings change never re-prices the
    // frozen value.
    await prisma.query(
      `UPDATE app_settings SET value = '12'::jsonb WHERE key = 'lifecycle_months'`,
    );
    const after = await hr.get('/reports/decommission').expect(200);
    expect(
      (after.body as DecommissionReport).rows.find((x) => x.model === 'iPad SOLD')
        ?.bookValueAtDecommission,
    ).toBe('400.00');
    await prisma.query(
      `UPDATE app_settings SET value = '36'::jsonb WHERE key = 'lifecycle_months'`,
    );
  });

  it('buyer contact is omitted for View Only in JSON and CSV (NFR-207, D§14a)', async () => {
    const json = await viewer.get('/reports/decommission').expect(200);
    const sold = (json.body as DecommissionReport).rows.find((r) => r.model === 'iPad SOLD');
    expect(sold).toBeDefined();
    for (const field of ['buyerName', 'buyerEmail', 'buyerPhone', 'buyerAddress']) {
      expect(sold).not.toHaveProperty(field);
    }
    expect(JSON.stringify(json.body)).not.toContain(`${RUN}-buyer@example.com`);

    const csv = await viewer.get('/reports/decommission').query({ format: 'csv' }).expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).not.toContain('Bob Buyer'); // buyer_name dropped in CSV too
    expect(csv.text).not.toContain(`${RUN}-buyer@example.com`);
    expect(csv.text.split('\r\n')[0]).not.toContain('buyerName');

    // HR Admin export keeps the buyer columns (FR-152 data is theirs to see).
    const hrCsv = await hr.get('/reports/decommission').query({ format: 'csv' }).expect(200);
    expect(hrCsv.text).toContain('Bob Buyer');
  });

  // --- CSV + whitelist ----------------------------------------------------------

  it('CSV export streams an attachment with the filtered rows (FR-135)', async () => {
    const res = await hr
      .get('/reports/value')
      .query({ format: 'csv', category: 'LAPTOP' })
      .expect(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="asset-value-/);
    const lines = res.text.trim().split('\r\n');
    expect(lines[0]).toBe('assetTag,category,model,purchaseDate,price,currentValue');
    expect(res.text).toContain('3600.00');
    expect(res.text).not.toContain('Pixel 10'); // SMARTPHONE filtered out
  });

  it('unknown query params and off-whitelist sorts are rejected (D§6.1)', async () => {
    const bogus = await hr.get('/reports/value').query({ bogus: '1' }).expect(400);
    expect((bogus.body as { type: string }).type).toContain('request/');
    await hr.get('/reports/value').query({ sort: 'price;DROP TABLE' }).expect(400);
    await hr.get('/reports/age').query({ category: 'LAPTOP' }).expect(400); // not whitelisted here
    await hr.get('/reports/lifecycle').query({ withinDays: '9999' }).expect(400);
  });
});
