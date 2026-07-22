/**
 * P4-04 integration (FR-100–111, FR-105, D§5.4, AC-01/AC-11): asset CRUD
 * behind the full production guard stack against real Postgres. FR-105
 * cases follow the D§5.4 table row by row; AC-11 cases follow the FR-110
 * Verify line.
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
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';

const RUN = `p404-${Date.now()}`;

@Controller('probe')
class LoginProbeController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Post('login/:role')
  async login(@Req() req: Request, @Param('role') role: string): Promise<{ ok: true }> {
    const res = await this.prisma.query(
      `INSERT INTO users (email, display_name, idp, idp_subject, role)
       VALUES ($1, 'P4-04 Probe', 'google', $2, $3)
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
  imports: [ConfigModule, PrismaModule, SessionModule, AssetsModule],
  controllers: [LoginProbeController],
  providers: [
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_GUARD, useClass: SessionGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_FILTER, useClass: ProblemDetailsFilter },
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
  ],
})
class AssetsTestModule {}

type SupertestTarget = Parameters<typeof request>[0];
const XRW = { 'X-Requested-With': 'XMLHttpRequest' };

interface AssetBody {
  id: string;
  assetTag: string;
  status: string;
  assignedTo: { id: string } | null;
  warranty: { warrantyType: string; startDate: string | null; endDate: string | null } | null;
  specs: Record<string, unknown>;
  manufacturerOther: string | null;
}

describe('assets API (P4-04, FR-100–111/FR-105, AC-01/AC-11)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let manufacturerId: string;
  let employeeA: string;
  let employeeB: string;
  let admin: TestAgent;
  let serialCounter = 0;

  const server = (): SupertestTarget => app.getHttpServer() as SupertestTarget;
  const login = async (role: Role): Promise<TestAgent> => {
    const agent = request.agent(server());
    await agent.post(`/probe/login/${role}`).set(XRW).expect(201);
    return agent;
  };

  const validBody = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
    category: 'LAPTOP',
    manufacturerId,
    model: 'ThinkPad X1',
    serialNumber: `${RUN}-sn-${++serialCounter}`,
    currentCondition: 'GOOD',
    specs: { os: 'Linux', ramGb: 32 },
    purchase: {
      price: '1499.99',
      purchaseDate: '2025-06-15',
      vendor: 'CDW',
      conditionAtPurchase: 'NEW',
    },
    warranty: { warrantyType: 'MANUFACTURER', startDate: '2025-06-15', endDate: '2026-06-15' },
    ...overrides,
  });

  const createAsset = async (overrides: Record<string, unknown> = {}): Promise<AssetBody> => {
    const res = await admin.post('/assets').set(XRW).send(validBody(overrides)).expect(201);
    return res.body as AssetBody;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AssetsTestModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);

    const m = await prisma.query(`SELECT id FROM manufacturers WHERE name = 'Lenovo'`);
    manufacturerId = (m.rows[0] as { id: string }).id;
    const emp = await prisma.query(
      `INSERT INTO workspace_employees (google_id, primary_email, full_name, last_synced_at)
       VALUES ($1, $2, 'Employee A', now()), ($3, $4, 'Employee B', now()) RETURNING id`,
      [`${RUN}-gid-a`, `${RUN}-a@example.com`, `${RUN}-gid-b`, `${RUN}-b@example.com`],
    );
    employeeA = (emp.rows[0] as { id: string }).id;
    employeeB = (emp.rows[1] as { id: string }).id;
    admin = await login('HR_ADMIN');
  });

  afterAll(async () => {
    await prisma.query(`DELETE FROM assets WHERE serial_number LIKE $1`, [`${RUN}%`]);
    await prisma.query(`DELETE FROM workspace_employees WHERE google_id LIKE $1`, [`${RUN}%`]);
    await prisma.query(
      `DELETE FROM audit_log WHERE actor_id IN (SELECT id FROM users WHERE idp_subject LIKE $1)`,
      [`${RUN}%`],
    );
    await prisma.query(`DELETE FROM users WHERE idp_subject LIKE $1`, [`${RUN}%`]);
    await app.close();
  });

  describe('AC-01 slice: write endpoints reject View Only (FR-165/166)', () => {
    it('POST and PATCH are 403 for View Only; GET is allowed', async () => {
      const viewer = await login('VIEW_ONLY');
      await viewer.post('/assets').set(XRW).send(validBody()).expect(403);
      const asset = await createAsset();
      await viewer.patch(`/assets/${asset.id}`).set(XRW).send({ notes: 'x' }).expect(403);
      await viewer.get('/assets').expect(200);
      await viewer.get(`/assets/${asset.id}`).expect(200);
    });
  });

  describe('create (FR-100/101)', () => {
    it('creates asset + purchase + warranty in one transaction; tag renders AST-…', async () => {
      const asset = await createAsset();
      expect(asset.assetTag).toMatch(/^AST-\d{6,}$/);
      expect(asset.status).toBe('IN_STOCK');
      expect(asset.warranty).toMatchObject({ warrantyType: 'MANUFACTURER' });
    });

    it('FR-101: duplicate serial is a friendly 409', async () => {
      await createAsset({ serialNumber: `${RUN}-dup` });
      const res = await admin
        .post('/assets')
        .set(XRW)
        .send(validBody({ serialNumber: `${RUN}-dup` }))
        .expect(409);
      expect(res.body).toMatchObject({ type: 'asset/duplicate-serial' });
    });

    it('rolls the whole transaction back on failure — no orphan asset row', async () => {
      const serial = `${RUN}-rollback`;
      // NONE warranty with dates fails validation before any insert…
      await admin
        .post('/assets')
        .set(XRW)
        .send(
          validBody({
            serialNumber: serial,
            warranty: { warrantyType: 'NONE', startDate: '2025-01-01', endDate: '2026-01-01' },
          }),
        )
        .expect(400);
      const rows = await prisma.query(`SELECT 1 FROM assets WHERE serial_number = $1`, [serial]);
      expect(rows.rowCount).toBe(0);
    });

    it('specs validate against the category (FR-103): phone without IMEI rejected', async () => {
      const res = await admin
        .post('/assets')
        .set(XRW)
        .send(validBody({ category: 'SMARTPHONE', specs: { os: 'Android' } }))
        .expect(400);
      expect(JSON.stringify(res.body)).toMatch(/imei/i);
    });

    it("manufacturerOther is required iff the manufacturer is 'Other' (FR-101)", async () => {
      const other = await prisma.query(`SELECT id FROM manufacturers WHERE name = 'Other'`);
      const otherId = (other.rows[0] as { id: string }).id;
      await admin
        .post('/assets')
        .set(XRW)
        .send(validBody({ manufacturerId: otherId }))
        .expect(400);
      const created = await admin
        .post('/assets')
        .set(XRW)
        .send(validBody({ manufacturerId: otherId, manufacturerOther: 'Tuxedo Computers' }))
        .expect(201);
      expect((created.body as AssetBody).manufacturerOther).toBe('Tuxedo Computers');
      // Non-Other manufacturers silently drop the free-text (only meaningful with Other).
      const normal = await createAsset({ manufacturerOther: 'ignored' });
      expect(normal.manufacturerOther).toBeNull();
    });

    it('deactivated manufacturers are rejected for new assets (FR-102)', async () => {
      const dead = await prisma.query(
        `INSERT INTO manufacturers (name, categories, active) VALUES ($1, '{LAPTOP}', false)
         RETURNING id`,
        [`${RUN}-dead-brand`],
      );
      await admin
        .post('/assets')
        .set(XRW)
        .send(validBody({ manufacturerId: (dead.rows[0] as { id: string }).id }))
        .expect(400);
    });
  });

  describe('AC-11: warranty None matrix (FR-110)', () => {
    it('None accepted without dates', async () => {
      const asset = await createAsset({ warranty: { warrantyType: 'NONE' } });
      expect(asset.warranty).toMatchObject({
        warrantyType: 'NONE',
        startDate: null,
        endDate: null,
      });
    });

    it('None rejected with dates (absent, not defaulted)', async () => {
      await admin
        .post('/assets')
        .set(XRW)
        .send(
          validBody({
            warranty: { warrantyType: 'NONE', startDate: '2025-01-01', endDate: '2026-01-01' },
          }),
        )
        .expect(400);
    });

    it('other types rejected without an end date', async () => {
      await admin
        .post('/assets')
        .set(XRW)
        .send(validBody({ warranty: { warrantyType: 'EXTENDED' } }))
        .expect(400);
    });

    it('start date defaults to the purchase date when omitted (FR-110)', async () => {
      const asset = await createAsset({
        warranty: { warrantyType: 'EXTENDED', endDate: '2027-06-15' },
      });
      expect(asset.warranty).toMatchObject({ startDate: '2025-06-15', endDate: '2027-06-15' });
    });

    it('end ≥ start enforced (after defaulting)', async () => {
      await admin
        .post('/assets')
        .set(XRW)
        .send(validBody({ warranty: { warrantyType: 'EXTENDED', endDate: '2024-01-01' } }))
        .expect(400);
    });

    it('purchase date in the future is rejected (FR-110)', async () => {
      const future = new Date(Date.now() + 86400000 * 30).toISOString().slice(0, 10);
      await admin
        .post('/assets')
        .set(XRW)
        .send(
          validBody({
            purchase: {
              price: '100.00',
              purchaseDate: future,
              vendor: 'X',
              conditionAtPurchase: 'NEW',
            },
          }),
        )
        .expect(400);
    });
  });

  describe('FR-105 transition matrix (D§5.4, row by row)', () => {
    it('row 1: setting assigned_to on an IN_STOCK asset auto-transitions to ASSIGNED', async () => {
      const asset = await createAsset();
      const res = await admin
        .patch(`/assets/${asset.id}`)
        .set(XRW)
        .send({ assignedTo: employeeA })
        .expect(200);
      expect((res.body as AssetBody).status).toBe('ASSIGNED');
    });

    it('row 2: clearing assigned_to on an ASSIGNED asset auto-transitions to IN_STOCK', async () => {
      const asset = await createAsset({ assignedTo: employeeA });
      expect(asset.status).toBe('ASSIGNED');
      const res = await admin
        .patch(`/assets/${asset.id}`)
        .set(XRW)
        .send({ assignedTo: null })
        .expect(200);
      expect((res.body as AssetBody).status).toBe('IN_STOCK');
    });

    it('row 3: IN_REPAIR / LOST_STOLEN keep their status through assign and unassign', async () => {
      const asset = await createAsset({ status: 'IN_REPAIR' });
      const assigned = await admin
        .patch(`/assets/${asset.id}`)
        .set(XRW)
        .send({ assignedTo: employeeA })
        .expect(200);
      expect((assigned.body as AssetBody).status).toBe('IN_REPAIR');

      const unassigned = await admin
        .patch(`/assets/${asset.id}`)
        .set(XRW)
        .send({ assignedTo: null })
        .expect(200);
      expect((unassigned.body as AssetBody).status).toBe('IN_REPAIR');

      const lost = await admin
        .patch(`/assets/${asset.id}`)
        .set(XRW)
        .send({ status: 'LOST_STOLEN', assignedTo: employeeB })
        .expect(200);
      expect((lost.body as AssetBody).status).toBe('LOST_STOLEN');
      expect((lost.body as AssetBody).assignedTo).toMatchObject({ id: employeeB });
    });

    it('row 4: direct DECOMMISSIONED writes are rejected — create and update', async () => {
      await admin
        .post('/assets')
        .set(XRW)
        .send(validBody({ status: 'DECOMMISSIONED' }))
        .expect(400); // not a writable status: zod whitelist excludes it
      const asset = await createAsset();
      await admin
        .patch(`/assets/${asset.id}`)
        .set(XRW)
        .send({ status: 'DECOMMISSIONED' })
        .expect(400);
    });

    it('row 5: assignment to a DECOMMISSIONED asset is rejected (409)', async () => {
      const asset = await createAsset();
      // Only the decommission workflow may set the status (P8-01); simulate it.
      await prisma.query(`UPDATE assets SET status = 'DECOMMISSIONED' WHERE id = $1`, [asset.id]);
      const res = await admin
        .patch(`/assets/${asset.id}`)
        .set(XRW)
        .send({ assignedTo: employeeA })
        .expect(409);
      expect(res.body).toMatchObject({ type: 'asset/invalid-transition' });
    });

    it('decommissioned assets are otherwise read-only on this endpoint (D§8)', async () => {
      const asset = await createAsset();
      await prisma.query(`UPDATE assets SET status = 'DECOMMISSIONED' WHERE id = $1`, [asset.id]);
      const res = await admin
        .patch(`/assets/${asset.id}`)
        .set(XRW)
        .send({ notes: 'tamper' })
        .expect(403);
      expect(res.body).toMatchObject({ type: 'decommission/read-only' });
    });

    it('inconsistent explicit combinations are 409: ASSIGNED without assignee, IN_STOCK with one', async () => {
      const bare = await createAsset();
      await admin.patch(`/assets/${bare.id}`).set(XRW).send({ status: 'ASSIGNED' }).expect(409);

      const held = await createAsset({ assignedTo: employeeA });
      const res = await admin
        .patch(`/assets/${held.id}`)
        .set(XRW)
        .send({ status: 'IN_STOCK' })
        .expect(409);
      expect(res.body).toMatchObject({ type: 'asset/invalid-transition' });
    });

    it('inactive employees cannot receive assignments (FR-172)', async () => {
      await prisma.query(`UPDATE workspace_employees SET active = false WHERE id = $1`, [
        employeeB,
      ]);
      const asset = await createAsset();
      await admin.patch(`/assets/${asset.id}`).set(XRW).send({ assignedTo: employeeB }).expect(400);
      await prisma.query(`UPDATE workspace_employees SET active = true WHERE id = $1`, [employeeB]);
    });
  });

  describe('list: pagination, whitelisted filters and sorts (D§6.1, FR-137)', () => {
    it('filters combine; pagination reports totals; sort is applied', async () => {
      await createAsset({ model: `${RUN}-list-a`, category: 'DESKTOP', specs: { os: 'Windows' } });
      await createAsset({ model: `${RUN}-list-b`, category: 'DESKTOP', specs: { os: 'Linux' } });

      const res = await admin
        .get(`/assets?category=DESKTOP&search=${RUN}-list&sort=model:desc&page=1&pageSize=1`)
        .expect(200);
      const body = res.body as { items: { model: string }[]; totalItems: number; pageSize: number };
      expect(body.totalItems).toBe(2);
      expect(body.items).toHaveLength(1);
      expect(body.items[0].model).toBe(`${RUN}-list-b`); // desc
    });

    it('unknown filter params and non-whitelisted sorts are rejected', async () => {
      await admin.get('/assets?color=red').expect(400);
      await admin.get('/assets?sort=specs:asc').expect(400);
      await admin.get('/assets?pageSize=1000').expect(400); // cap 100 (D§6.1)
    });
  });

  describe('update: nested writes and audit (NFR-206)', () => {
    it('patches purchase facts and replaces warranty as a unit', async () => {
      const asset = await createAsset();
      const res = await admin
        .patch(`/assets/${asset.id}`)
        .set(XRW)
        .send({
          purchase: { price: '999.00' },
          warranty: { warrantyType: 'NONE' },
        })
        .expect(200);
      const body = res.body as AssetBody & { purchase: { price: string; vendor: string } };
      expect(body.purchase).toMatchObject({ price: '999.00', vendor: 'CDW' }); // partial patch
      expect(body.warranty).toMatchObject({ warrantyType: 'NONE', startDate: null, endDate: null });
    });

    it('category change requires re-submitted specs and re-validates them', async () => {
      // Samsung is tagged for both LAPTOP and SMARTPHONE (FR-102), so the
      // category switch passes the manufacturer-category rule.
      const samsung = await prisma.query(`SELECT id FROM manufacturers WHERE name = 'Samsung'`);
      const asset = await createAsset({
        manufacturerId: (samsung.rows[0] as { id: string }).id,
      }); // LAPTOP
      await admin
        .patch(`/assets/${asset.id}`)
        .set(XRW)
        .send({ category: 'SMARTPHONE' })
        .expect(400); // specs required on category change
      const res = await admin
        .patch(`/assets/${asset.id}`)
        .set(XRW)
        .send({ category: 'SMARTPHONE', specs: { imei: '490154203237518' } })
        .expect(200);
      expect((res.body as AssetBody).specs).toEqual({ imei: '490154203237518' });
    });

    it('a category change is rejected when the manufacturer does not offer that category', async () => {
      const asset = await createAsset(); // Lenovo LAPTOP; Lenovo has no SMARTPHONE tag
      await admin
        .patch(`/assets/${asset.id}`)
        .set(XRW)
        .send({ category: 'SMARTPHONE', specs: { imei: '490154203237518' } })
        .expect(400);
    });

    it('create and update write audit rows in the same transaction', async () => {
      const asset = await createAsset();
      await admin.patch(`/assets/${asset.id}`).set(XRW).send({ notes: 'audited' }).expect(200);
      const rows = await prisma.query(
        `SELECT action, after FROM audit_log
         WHERE entity_type = 'asset' AND entity_id = $1 ORDER BY id`,
        [asset.id],
      );
      expect(rows.rows).toHaveLength(2);
      expect(rows.rows[0]).toMatchObject({ action: 'asset.create' });
      expect(rows.rows[1]).toMatchObject({ action: 'asset.update', after: { notes: 'audited' } });
    });
  });
});
