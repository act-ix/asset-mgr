/**
 * P4-09 integration (FR-112, D§5.5/§6.2): depreciation schedule CRUD,
 * archive rules, category assignment, bulk apply, and the effective-
 * schedule resolution (asset → category → global) surfaced on the asset
 * detail. Expected values come from the P4-05 TypeScript mirror — the SQL
 * is authoritative, so agreement here is the parity evidence at the API
 * layer.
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
import { Public, Role } from '../../src/auth/roles.decorator';
import { RolesGuard } from '../../src/auth/roles.guard';
import { SessionGuard } from '../../src/auth/session.guard';
import { SessionModule } from '../../src/auth/session.module';
import { ProblemDetailsFilter } from '../../src/common/errors/problem-details.filter';
import { ConfigModule } from '../../src/config/config.module';
import { depreciatedValueAt, EffectiveParams } from '../../src/depreciation/depreciation';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SchedulesModule } from '../../src/schedules/schedules.module';

const RUN = `p409-${Date.now()}`;

@Controller('probe')
class LoginProbeController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Post('login/:role')
  async login(@Req() req: Request, @Param('role') role: string): Promise<{ ok: true }> {
    const res = await this.prisma.query(
      `INSERT INTO users (email, display_name, idp, idp_subject, role)
       VALUES ($1, 'P4-09 Probe', 'google', $2, $3)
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
  imports: [ConfigModule, PrismaModule, SessionModule, AssetsModule, SchedulesModule],
  controllers: [LoginProbeController],
  providers: [
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_GUARD, useClass: SessionGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_FILTER, useClass: ProblemDetailsFilter },
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
  ],
})
class SchedulesTestModule {}

type SupertestTarget = Parameters<typeof request>[0];
const XRW = { 'X-Requested-With': 'XMLHttpRequest' };

interface ScheduleBody {
  id: string;
  name: string;
  usefulLifeMonths: number;
  residualType: string;
  residualValue: string;
  archived: boolean;
  usage: { categories: string[]; assetCount: number };
}

interface DetailComputed {
  monthsElapsed: number | null;
  lifecycleEndDate: string | null;
  currentValue: string | null;
  schedule: { name: string; source: 'ASSET' | 'CATEGORY' | 'GLOBAL'; lifeMonths: number };
}

describe('depreciation schedules (P4-09, FR-112, D§5.5)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let admin: TestAgent;
  let hr: TestAgent;
  let manufacturerId: string;
  let today: string;
  let serialCounter = 0;

  const server = (): SupertestTarget => app.getHttpServer() as SupertestTarget;
  const login = async (role: Role): Promise<TestAgent> => {
    const agent = request.agent(server());
    await agent.post(`/probe/login/${role}`).set(XRW).expect(201);
    return agent;
  };

  const createSchedule = async (overrides: Record<string, unknown> = {}): Promise<ScheduleBody> => {
    const res = await admin
      .post('/schedules')
      .set(XRW)
      .send({
        name: `${RUN} schedule ${++serialCounter}`,
        usefulLifeMonths: 24,
        residualType: 'FIXED_USD',
        residualValue: '100.00',
        ...overrides,
      })
      .expect(201);
    return res.body as ScheduleBody;
  };

  const createAsset = async (overrides: Record<string, unknown> = {}): Promise<{ id: string }> => {
    const res = await hr
      .post('/assets')
      .set(XRW)
      .send({
        category: 'LAPTOP',
        manufacturerId,
        model: 'ThinkPad X1',
        serialNumber: `${RUN}-sn-${++serialCounter}`,
        currentCondition: 'GOOD',
        specs: { os: 'Linux', ramGb: 32 },
        purchase: {
          price: '1200.00',
          purchaseDate: '2025-01-15',
          vendor: 'CDW',
          conditionAtPurchase: 'NEW',
        },
        warranty: { warrantyType: 'NONE' },
        ...overrides,
      })
      .expect(201);
    return res.body as { id: string };
  };

  const detailComputed = async (assetId: string): Promise<DetailComputed> => {
    const res = await hr.get(`/assets/${assetId}`).expect(200);
    return (res.body as { computed: DetailComputed }).computed;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [SchedulesTestModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);

    const m = await prisma.query(`SELECT id FROM manufacturers WHERE name = 'Lenovo'`);
    manufacturerId = (m.rows[0] as { id: string }).id;
    const d = await prisma.query(`SELECT CURRENT_DATE::text AS today`);
    today = (d.rows[0] as { today: string }).today;
    admin = await login('APP_ADMIN');
    hr = await login('HR_ADMIN');
  });

  afterAll(async () => {
    await prisma.query(`DELETE FROM assets WHERE serial_number LIKE $1`, [`${RUN}%`]);
    await prisma.query(
      `DELETE FROM category_schedule_assignments
       WHERE schedule_id IN (SELECT id FROM depreciation_schedules WHERE name LIKE $1)`,
      [`${RUN}%`],
    );
    await prisma.query(`DELETE FROM depreciation_schedules WHERE name LIKE $1`, [`${RUN}%`]);
    await prisma.query(
      `DELETE FROM audit_log WHERE actor_id IN (SELECT id FROM users WHERE idp_subject LIKE $1)`,
      [`${RUN}%`],
    );
    await prisma.query(`DELETE FROM users WHERE idp_subject LIKE $1`, [`${RUN}%`]);
    await app.close();
  });

  describe('CRUD + RBAC (FR-112 #1, FR-165)', () => {
    it('creates, reads, and lists schedules; writes are App Admin only', async () => {
      const created = await createSchedule();
      expect(created.usage).toEqual({ categories: [], assetCount: 0 });

      const got = await admin.get(`/schedules/${created.id}`).expect(200);
      expect((got.body as ScheduleBody).name).toBe(created.name);

      // Reads open to every role (the detail page shows the schedule);
      // writes rejected below App Admin.
      await hr.get('/schedules').expect(200);
      await hr
        .post('/schedules')
        .set(XRW)
        .send({
          name: `${RUN} hr-attempt`,
          usefulLifeMonths: 12,
          residualType: 'FIXED_USD',
          residualValue: '0.00',
        })
        .expect(403);
      await hr.patch(`/schedules/${created.id}`).set(XRW).send({ name: 'nope' }).expect(403);
      const viewer = await login('VIEW_ONLY');
      await viewer.get('/schedules').expect(200);
      await viewer.post(`/schedules/${created.id}/archive`).set(XRW).expect(403);
    });

    it('enforces FR-112 bounds: life 1–120, percent 0–100, money residual ≥ 0', async () => {
      const base = { residualType: 'FIXED_USD', residualValue: '0.00' };
      for (const usefulLifeMonths of [0, 121, 1.5]) {
        await admin
          .post('/schedules')
          .set(XRW)
          .send({ name: `${RUN} bad`, usefulLifeMonths, ...base })
          .expect(400);
      }
      await admin
        .post('/schedules')
        .set(XRW)
        .send({
          name: `${RUN} bad-pct`,
          usefulLifeMonths: 12,
          residualType: 'PERCENT',
          residualValue: '100.01',
        })
        .expect(400);
      await admin
        .post('/schedules')
        .set(XRW)
        .send({
          name: `${RUN} bad-usd`,
          usefulLifeMonths: 12,
          residualType: 'FIXED_USD',
          residualValue: '-1.00',
        })
        .expect(400);
      // Boundary values are accepted.
      await createSchedule({ usefulLifeMonths: 1 });
      await createSchedule({
        usefulLifeMonths: 120,
        residualType: 'PERCENT',
        residualValue: '100',
      });
    });

    it('duplicate name is 409 schedule/duplicate-name', async () => {
      const first = await createSchedule();
      const res = await admin
        .post('/schedules')
        .set(XRW)
        .send({
          name: first.name,
          usefulLifeMonths: 12,
          residualType: 'FIXED_USD',
          residualValue: '0.00',
        })
        .expect(409);
      expect((res.body as { type: string }).type).toContain('schedule/duplicate-name');
    });

    it('patch edits parameters; residual fields must change together', async () => {
      const s = await createSchedule();
      await admin.patch(`/schedules/${s.id}`).set(XRW).send({ residualValue: '55.00' }).expect(400); // type missing
      const res = await admin
        .patch(`/schedules/${s.id}`)
        .set(XRW)
        .send({ usefulLifeMonths: 48, residualType: 'PERCENT', residualValue: '10' })
        .expect(200);
      expect(res.body as Partial<ScheduleBody>).toMatchObject({
        usefulLifeMonths: 48,
        residualType: 'PERCENT',
        residualValue: '10.00',
      });
    });
  });

  describe('archive rules (FR-112 #6)', () => {
    it('archive is blocked while a category or asset references the schedule', async () => {
      const s = await createSchedule();
      await admin
        .put('/settings/category-schedules/TABLET')
        .set(XRW)
        .send({ scheduleId: s.id })
        .expect(200);
      const blocked = await admin.post(`/schedules/${s.id}/archive`).set(XRW).expect(409);
      expect((blocked.body as { type: string }).type).toContain('schedule/in-use');

      await admin.delete('/settings/category-schedules/TABLET').set(XRW).expect(200);
      const asset = await createAsset();
      await hr
        .patch(`/assets/${asset.id}`)
        .set(XRW)
        .send({ depreciationScheduleId: s.id })
        .expect(200);
      await admin.post(`/schedules/${s.id}/archive`).set(XRW).expect(409);

      // Clearing the last reference unblocks the archive.
      await hr
        .patch(`/assets/${asset.id}`)
        .set(XRW)
        .send({ depreciationScheduleId: null })
        .expect(200);
      const archived = await admin.post(`/schedules/${s.id}/archive`).set(XRW).expect(200);
      expect((archived.body as ScheduleBody).archived).toBe(true);
    });

    it('archived schedules reject every new assignment path (409 schedule/archived)', async () => {
      const s = await createSchedule();
      await admin.post(`/schedules/${s.id}/archive`).set(XRW).expect(200);

      const asset = await createAsset();
      const viaAsset = await hr
        .patch(`/assets/${asset.id}`)
        .set(XRW)
        .send({ depreciationScheduleId: s.id })
        .expect(409);
      expect((viaAsset.body as { type: string }).type).toContain('schedule/archived');
      await admin
        .put('/settings/category-schedules/TABLET')
        .set(XRW)
        .send({ scheduleId: s.id })
        .expect(409);
      await hr
        .post('/assets/bulk/schedule')
        .set(XRW)
        .send({ assetIds: [asset.id], scheduleId: s.id })
        .expect(409);
    });
  });

  describe('category assignment (FR-112 #2)', () => {
    it('PUT assigns, replaces, GET reflects, DELETE clears (then 404s)', async () => {
      const a = await createSchedule();
      const b = await createSchedule();
      await admin
        .put('/settings/category-schedules/DESKTOP')
        .set(XRW)
        .send({ scheduleId: a.id })
        .expect(200);
      // One per category: a second PUT replaces (upsert), never stacks.
      await admin
        .put('/settings/category-schedules/DESKTOP')
        .set(XRW)
        .send({ scheduleId: b.id })
        .expect(200);
      const got = await admin.get('/settings/category-schedules/DESKTOP').expect(200);
      expect((got.body as { assignment: { scheduleId: string } }).assignment.scheduleId).toBe(b.id);

      await admin.delete('/settings/category-schedules/DESKTOP').set(XRW).expect(200);
      const cleared = await admin.get('/settings/category-schedules/DESKTOP').expect(200);
      expect((cleared.body as { assignment: unknown }).assignment).toBeNull();
      await admin.delete('/settings/category-schedules/DESKTOP').set(XRW).expect(404);

      // Category assignment is App Admin only (FR-165 System Settings).
      await hr
        .put('/settings/category-schedules/DESKTOP')
        .set(XRW)
        .send({ scheduleId: a.id })
        .expect(403);
    });
  });

  describe('bulk apply (FR-112 #2, D§6.2)', () => {
    it('applies to live assets, skips decommissioned, clears with null', async () => {
      const s = await createSchedule();
      const live1 = await createAsset();
      const live2 = await createAsset();
      const dead = await createAsset();
      // The decommission workflow is P8-01; simulate its end state directly.
      await prisma.query(
        `UPDATE assets SET status = 'DECOMMISSIONED', assigned_to = NULL WHERE id = $1`,
        [dead.id],
      );

      const res = await hr
        .post('/assets/bulk/schedule')
        .set(XRW)
        .send({ assetIds: [live1.id, live2.id, dead.id], scheduleId: s.id })
        .expect(200);
      expect(res.body).toMatchObject({ applied: 2, skippedDecommissioned: 1 });
      expect((res.body as { results: unknown[] }).results).toContainEqual({
        assetId: dead.id,
        outcome: 'SKIPPED_DECOMMISSIONED',
      });

      const usage = await admin.get(`/schedules/${s.id}`).expect(200);
      expect((usage.body as ScheduleBody).usage.assetCount).toBe(2);

      // Clear returns them to resolution (FR-180 #5).
      await hr
        .post('/assets/bulk/schedule')
        .set(XRW)
        .send({ assetIds: [live1.id, live2.id], scheduleId: null })
        .expect(200);
      const after = await admin.get(`/schedules/${s.id}`).expect(200);
      expect((after.body as ScheduleBody).usage.assetCount).toBe(0);
    });

    it('any unknown asset ID rejects the whole batch (nothing applied)', async () => {
      const s = await createSchedule();
      const live = await createAsset();
      await hr
        .post('/assets/bulk/schedule')
        .set(XRW)
        .send({ assetIds: [live.id, '00000000-0000-7000-8000-000000000000'], scheduleId: s.id })
        .expect(400);
      const usage = await admin.get(`/schedules/${s.id}`).expect(200);
      expect((usage.body as ScheduleBody).usage.assetCount).toBe(0);
    });
  });

  describe('D§5.5 effective resolution on the asset detail (FR-112 #3)', () => {
    const PRICE = '1200.00';
    const PURCHASE = '2025-01-15';
    const expected = (params: EffectiveParams): string =>
      depreciatedValueAt(PRICE, params, PURCHASE, today);

    it('walks the precedence chain: global → category → asset override → cleared', async () => {
      const asset = await createAsset();

      // 1. No schedule anywhere: global settings (FR-180 #5 defaults).
      let c = await detailComputed(asset.id);
      expect(c.schedule).toEqual({ name: 'Global default', source: 'GLOBAL', lifeMonths: 36 });
      expect(c.currentValue).toBe(
        expected({ lifeMonths: 36, residualType: 'FIXED_USD', residualValue: '0.00' }),
      );

      // 2. Category schedule beats global (percent residual converts
      //    against this asset's own price, D§5.5).
      const catSched = await createSchedule({
        usefulLifeMonths: 12,
        residualType: 'PERCENT',
        residualValue: '10',
      });
      await admin
        .put('/settings/category-schedules/LAPTOP')
        .set(XRW)
        .send({ scheduleId: catSched.id })
        .expect(200);
      c = await detailComputed(asset.id);
      expect(c.schedule).toMatchObject({ source: 'CATEGORY', lifeMonths: 12 });
      expect(c.currentValue).toBe(
        expected({ lifeMonths: 12, residualType: 'PERCENT', residualValue: '10' }),
      );

      // 3. Asset override beats category.
      const assetSched = await createSchedule({
        usefulLifeMonths: 60,
        residualType: 'FIXED_USD',
        residualValue: '200.00',
      });
      await hr
        .patch(`/assets/${asset.id}`)
        .set(XRW)
        .send({ depreciationScheduleId: assetSched.id })
        .expect(200);
      c = await detailComputed(asset.id);
      expect(c.schedule).toEqual({
        name: assetSched.name,
        source: 'ASSET',
        lifeMonths: 60,
      });
      expect(c.currentValue).toBe(
        expected({ lifeMonths: 60, residualType: 'FIXED_USD', residualValue: '200.00' }),
      );

      // 4. Clearing the override falls back to the category schedule.
      await hr
        .patch(`/assets/${asset.id}`)
        .set(XRW)
        .send({ depreciationScheduleId: null })
        .expect(200);
      c = await detailComputed(asset.id);
      expect(c.schedule.source).toBe('CATEGORY');

      await admin.delete('/settings/category-schedules/LAPTOP').set(XRW).expect(200);
      c = await detailComputed(asset.id);
      expect(c.schedule.source).toBe('GLOBAL');
    });

    it('lifecycle end stays on the global setting regardless of schedule (DEC-07)', async () => {
      const s = await createSchedule({ usefulLifeMonths: 6 });
      const asset = await createAsset();
      await hr
        .patch(`/assets/${asset.id}`)
        .set(XRW)
        .send({ depreciationScheduleId: s.id })
        .expect(200);
      const c = await detailComputed(asset.id);
      // Global lifecycle_months is 36 (P4-01 seed): 2025-01-15 + 36 months.
      expect(c.lifecycleEndDate).toBe('2028-01-15');
      expect(c.schedule.lifeMonths).toBe(6);
    });

    it('schedule edits recompute asset values on next read (FR-112 #4)', async () => {
      const s = await createSchedule({
        usefulLifeMonths: 24,
        residualType: 'FIXED_USD',
        residualValue: '0.00',
      });
      const asset = await createAsset();
      await hr
        .patch(`/assets/${asset.id}`)
        .set(XRW)
        .send({ depreciationScheduleId: s.id })
        .expect(200);
      const beforeEdit = await detailComputed(asset.id);

      await admin.patch(`/schedules/${s.id}`).set(XRW).send({ usefulLifeMonths: 6 }).expect(200);
      const afterEdit = await detailComputed(asset.id);
      expect(afterEdit.schedule.lifeMonths).toBe(6);
      expect(afterEdit.currentValue).toBe(
        expected({ lifeMonths: 6, residualType: 'FIXED_USD', residualValue: '0.00' }),
      );
      expect(afterEdit.currentValue).not.toBe(beforeEdit.currentValue);
    });

    it('unknown schedule on asset PATCH is a 400 validation error', async () => {
      const asset = await createAsset();
      await hr
        .patch(`/assets/${asset.id}`)
        .set(XRW)
        .send({ depreciationScheduleId: '00000000-0000-7000-8000-000000000000' })
        .expect(400);
    });
  });
});
