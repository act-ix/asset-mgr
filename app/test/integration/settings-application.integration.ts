/**
 * P8-05 AC (FR-180 #4/#5, FR-165, DEC-01/02, AC-12):
 *  - application settings GET/PUT are App Admin-only, strict, and audited
 *  - AC-12 settings-shift half: changing lifecycle months to 24 shifts the
 *    depreciation table (reports) and the lifecycle notification event date
 *    (job), while the frozen book value on an existing decommission is
 *    unchanged
 *  - user management: list, role assignment, deactivation (audited);
 *    removing the last active App Admin is rejected with 409
 *  - deactivated users cannot log in: the OIDC callback rejection is
 *    covered in `src/auth/oidc.service.spec.ts` (FR-161); this suite
 *    verifies the flag the callback reads
 *
 * AC-13 (one-per-category, archive guard) is covered by the P4-09 suite
 * (`schedules.integration.ts`) — the P8-05 UI reuses those APIs unchanged.
 */
jest.mock('openid-client', () => ({}));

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
import { DecommissionsModule } from '../../src/decommissions/decommissions.module';
import { JobsModule } from '../../src/jobs/jobs.module';
import { NotificationGenerationJob } from '../../src/jobs/notification-generation.job';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { ReportsModule } from '../../src/reports/reports.module';
import { SettingsModule } from '../../src/settings/settings.module';
import { UsersModule } from '../../src/users/users.module';
import type { ApplicationSettings } from '../../src/settings/application-settings.service';
import type { AdminUser } from '../../src/users/users-admin.controller';

const RUN = `p805-${Date.now()}`;

@Controller('probe')
class LoginProbeController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Post('login/:role')
  async login(@Req() req: Request, @Param('role') role: string): Promise<{ id: string }> {
    const res = await this.prisma.query(
      `INSERT INTO users (email, display_name, idp, idp_subject, role)
       VALUES ($1, 'P8-05 Probe', 'google', $2, $3)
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
    DecommissionsModule,
    ReportsModule,
    JobsModule,
    SettingsModule,
    UsersModule,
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
class ApplicationSettingsTestModule {}

type SupertestTarget = Parameters<typeof request>[0];
const XRW = { 'X-Requested-With': 'XMLHttpRequest' };
const SETTINGS_KEYS = ['lifecycle_months', 'residual_value', 'notification_intervals', 'currency'];

const monthsAgo = (n: number): string => {
  const t = new Date();
  return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - n, Math.min(t.getUTCDate(), 28)))
    .toISOString()
    .slice(0, 10);
};

describe('application settings + user management (P8-05, FR-180 #4/#5)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let job: NotificationGenerationJob;
  let admin: TestAgent;
  let hr: TestAgent;
  let viewer: TestAgent;
  let adminId: string;
  let saved: Map<string, unknown>;
  let savedLaptopScheduleId: string | null = null;
  let generatedNotificationIds: string[] = [];
  let serialCounter = 0;

  const server = (): SupertestTarget => app.getHttpServer() as SupertestTarget;
  const login = async (role: string): Promise<{ agent: TestAgent; id: string }> => {
    const agent = request.agent(server());
    const res = await agent.post(`/probe/login/${role}`).set(XRW).expect(201);
    return { agent, id: (res.body as { id: string }).id };
  };

  const createAsset = async (purchaseDate: string, price: string): Promise<string> => {
    const m = await prisma.query(
      `SELECT id FROM manufacturers WHERE 'LAPTOP' = ANY(categories) ORDER BY name LIMIT 1`,
    );
    const res = await admin
      .post('/assets')
      .set(XRW)
      .send({
        category: 'LAPTOP',
        manufacturerId: (m.rows[0] as { id: string }).id,
        model: 'Settings Test',
        serialNumber: `${RUN}-sn-${++serialCounter}`,
        currentCondition: 'GOOD',
        specs: {},
        purchase: { price, purchaseDate, vendor: 'CDW', conditionAtPurchase: 'NEW' },
        warranty: { warrantyType: 'NONE' },
      })
      .expect(201);
    return (res.body as { id: string }).id;
  };

  const putSettings = (body: Record<string, unknown>): request.Test =>
    admin
      .put('/settings/application')
      .set(XRW)
      .send({
        lifecycleMonths: 36,
        residualValue: '0.00',
        notificationIntervals: [6, 3, 2, 1, 0],
        currency: 'USD',
        ...body,
      });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ApplicationSettingsTestModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    job = app.get(NotificationGenerationJob);

    saved = new Map();
    for (const key of SETTINGS_KEYS) {
      const res = await prisma.query(`SELECT value FROM app_settings WHERE key = $1`, [key]);
      saved.set(key, res.rowCount ? (res.rows[0] as { value: unknown }).value : undefined);
    }

    // The effective-schedule resolution (D§5.5) prefers a category schedule
    // over the global setting; park any LAPTOP assignment so the AC-12 test
    // exercises the GLOBAL fallback, and restore it afterwards.
    const csa = await prisma.query(
      `DELETE FROM category_schedule_assignments WHERE category = 'LAPTOP' RETURNING schedule_id`,
    );
    savedLaptopScheduleId = csa.rowCount
      ? (csa.rows[0] as { schedule_id: string }).schedule_id
      : null;

    ({ agent: admin, id: adminId } = await login('APP_ADMIN'));
    ({ agent: hr } = await login('HR_ADMIN'));
    ({ agent: viewer } = await login('VIEW_ONLY'));
  });

  afterAll(async () => {
    for (const key of SETTINGS_KEYS) {
      const value = saved.get(key);
      if (value === undefined) {
        await prisma.query(`DELETE FROM app_settings WHERE key = $1`, [key]);
      } else {
        await prisma.query(
          `INSERT INTO app_settings (key, value, updated_at) VALUES ($1, $2::jsonb, now())
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
          [key, JSON.stringify(value)],
        );
      }
    }
    if (savedLaptopScheduleId) {
      await prisma.query(
        `INSERT INTO category_schedule_assignments (category, schedule_id)
         VALUES ('LAPTOP', $1) ON CONFLICT (category) DO UPDATE SET schedule_id = EXCLUDED.schedule_id`,
        [savedLaptopScheduleId],
      );
    }
    if (generatedNotificationIds.length > 0) {
      await prisma.query(`DELETE FROM notifications WHERE id = ANY($1::uuid[])`, [
        generatedNotificationIds,
      ]);
    }
    await prisma.query(
      `DELETE FROM notifications WHERE asset_id IN
         (SELECT id FROM assets WHERE serial_number LIKE $1)`,
      [`${RUN}%`],
    );
    await prisma.query(
      `DELETE FROM decommissions WHERE asset_id IN
         (SELECT id FROM assets WHERE serial_number LIKE $1)`,
      [`${RUN}%`],
    );
    await prisma.query(`DELETE FROM assets WHERE serial_number LIKE $1`, [`${RUN}%`]);
    await prisma.query(
      `DELETE FROM audit_log WHERE actor_id IN (SELECT id FROM users WHERE idp_subject LIKE $1)`,
      [`${RUN}%`],
    );
    await prisma.query(`DELETE FROM users WHERE idp_subject LIKE $1`, [`${RUN}%`]);
    await app.close();
  });

  it('GET returns defaults with the fixed session timeout; App Admin only (FR-180 #5)', async () => {
    await viewer.get('/settings/application').expect(403);
    await hr.get('/settings/application').expect(403);
    const res = await admin.get('/settings/application').expect(200);
    const body = res.body as ApplicationSettings;
    expect(body.sessionTimeoutMinutes).toBe(60);
    expect(body.currency).toBe('USD');
    expect(body.lifecycleMonths).toBeGreaterThan(0);
  });

  it('PUT validates strictly: unknown fields, out-of-vocabulary intervals, bad bounds', async () => {
    await putSettings({ extra: true }).expect(400);
    await putSettings({ notificationIntervals: [6, 4] }).expect(400);
    await putSettings({ lifecycleMonths: 0 }).expect(400);
    await putSettings({ currency: 'EUR' }).expect(400);
    await hr
      .put('/settings/application')
      .set(XRW)
      .send({
        lifecycleMonths: 36,
        residualValue: '0.00',
        notificationIntervals: [6],
        currency: 'USD',
      })
      .expect(403);
  });

  it('PUT persists and audits the change (FR-181)', async () => {
    const res = await putSettings({
      lifecycleMonths: 30,
      residualValue: '25.00',
      notificationIntervals: [3, 1, 0],
    }).expect(200);
    const body = res.body as ApplicationSettings;
    expect(body.lifecycleMonths).toBe(30);
    expect(body.residualValue).toBe('25.00');
    expect(body.notificationIntervals).toEqual([3, 1, 0]);

    const audit = await prisma.query(
      `SELECT before, after FROM audit_log
       WHERE action = 'settings.application_update' ORDER BY occurred_at DESC LIMIT 1`,
    );
    expect(audit.rowCount).toBe(1);
    const row = audit.rows[0] as { after: { lifecycleMonths: number; residualValue: string } };
    expect(row.after.lifecycleMonths).toBe(30);
    expect(row.after.residualValue).toBe('25.00');
  });

  it('AC-12: lifecycle 24 shifts depreciation and notifications; frozen book values are unchanged', async () => {
    // Pin the global 36/$0.00 baseline through the real API.
    await putSettings({}).expect(200);

    // Asset A: purchased 30 months ago, $3600 ⇒ on L=36: 3600×6/36 = 600.00.
    const aId = await createAsset(monthsAgo(30), '3600.00');
    // Asset B: same purchase, decommissioned (sold) today ⇒ frozen at 600.00.
    const bId = await createAsset(monthsAgo(30), '3600.00');
    const dec = await admin
      .post(`/assets/${bId}/decommission`)
      .set(XRW)
      .send({
        type: 'SOLD',
        buyerName: 'Settings Buyer',
        buyerEmail: 'buyer@example.com',
        salePrice: '500.00',
        saleDate: monthsAgo(0),
        conditionAtDecommission: 'GOOD',
        partsIncluded: ['NONE'],
      })
      .expect(201);
    const frozen = (dec.body as { bookValueAtDecommission: string }).bookValueAtDecommission;
    expect(frozen).toBe('600.00');

    // Change the global lifecycle to 24 months through the settings API.
    await putSettings({ lifecycleMonths: 24 }).expect(200);

    // Depreciation shifts: A is now past its 24-month life ⇒ value 0.00, and
    // the per-asset table runs to month 24 (FR-135 #4 reads the setting).
    const table = await admin.get(`/reports/depreciation/schedule/${aId}`).expect(200);
    const body = table.body as {
      scheduleSource: string;
      rows: { month: number; value: string }[];
    };
    expect(body.scheduleSource).toBe('GLOBAL');
    expect(body.rows[body.rows.length - 1].month).toBe(24);
    expect(body.rows[body.rows.length - 1].value).toBe('0.00');

    // Notifications shift: the lifecycle-completion event date is purchase
    // + 24 months (already in the past ⇒ catch-up generates it now).
    const generated = await job.runAsOfBlocking(monthsAgo(0));
    generatedNotificationIds = generated.map((g) => g.id);
    const notif = await prisma.query(
      `SELECT event_date::text AS event_date FROM notifications
       WHERE asset_id = $1 AND event_type = 'LIFECYCLE_COMPLETION' LIMIT 1`,
      [aId],
    );
    expect(notif.rowCount).toBe(1);
    expect((notif.rows[0] as { event_date: string }).event_date).toBe(monthsAgo(6));

    // Frozen decommission is untouched by the setting change (FR-155).
    const after = await admin.get(`/assets/${bId}/decommission`).expect(200);
    expect((after.body as { bookValueAtDecommission: string }).bookValueAtDecommission).toBe(
      '600.00',
    );
  });

  it('user management: list + role assignment + deactivation, audited (FR-180 #4)', async () => {
    await viewer.get('/users').expect(403);
    const list = await admin.get('/users').expect(200);
    const items = (list.body as { items: AdminUser[] }).items;
    const target = items.find((u) => u.email === `${RUN}-VIEW_ONLY@example.com`);
    expect(target).toBeDefined();

    const promoted = await admin
      .patch(`/users/${target!.id}`)
      .set(XRW)
      .send({ role: 'HR_ADMIN' })
      .expect(200);
    expect((promoted.body as AdminUser).role).toBe('HR_ADMIN');

    const deactivated = await admin
      .patch(`/users/${target!.id}`)
      .set(XRW)
      .send({ active: false })
      .expect(200);
    expect((deactivated.body as AdminUser).active).toBe(false);

    const audit = await prisma.query(
      `SELECT before, after FROM audit_log
       WHERE action = 'user.admin_update' AND entity_id = $1 ORDER BY occurred_at DESC LIMIT 1`,
      [target!.id],
    );
    expect(audit.rowCount).toBe(1);
    const row = audit.rows[0] as { before: { active: boolean }; after: { active: boolean } };
    expect(row.before.active).toBe(true);
    expect(row.after.active).toBe(false);

    // The OIDC callback reads exactly this flag and rejects the sign-in
    // (FR-161, unit-covered in oidc.service.spec.ts).
    const flag = await prisma.query(`SELECT active FROM users WHERE id = $1`, [target!.id]);
    expect((flag.rows[0] as { active: boolean }).active).toBe(false);

    await admin.patch(`/users/${target!.id}`).set(XRW).send({}).expect(400);
    await admin.patch(`/users/${target!.id}`).set(XRW).send({ role: 'SUPER' }).expect(400);
  });

  it('removing the last active App Admin is rejected with 409', async () => {
    // Park every other active App Admin so ours is provably the last one.
    const parked = await prisma.query(
      `UPDATE users SET active = false
       WHERE role = 'APP_ADMIN' AND active = true AND id <> $1
       RETURNING id`,
      [adminId],
    );
    try {
      const demote = await admin
        .patch(`/users/${adminId}`)
        .set(XRW)
        .send({ role: 'HR_ADMIN' })
        .expect(409);
      expect((demote.body as { type: string }).type).toBe('users/last-app-admin');
      await admin.patch(`/users/${adminId}`).set(XRW).send({ active: false }).expect(409);
    } finally {
      for (const row of parked.rows as { id: string }[]) {
        await prisma.query(`UPDATE users SET active = true WHERE id = $1`, [row.id]);
      }
    }
  });
});
