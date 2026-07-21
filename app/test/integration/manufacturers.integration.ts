/**
 * P4-02 integration (FR-102, FR-165): manufacturer seed + management API
 * behind the full production guard stack (CSRF → session → roles) against
 * real Postgres. Verify line: seed list present; deactivation hides from
 * the new-asset dropdown, retains on existing records.
 */
import { Controller, INestApplication, Module, Param, Post, Req } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import type { Request } from 'express';
import request from 'supertest';
import type TestAgent from 'supertest/lib/agent';
import { CsrfGuard } from '../../src/auth/csrf.guard';
import { Public, Role } from '../../src/auth/roles.decorator';
import { RolesGuard } from '../../src/auth/roles.guard';
import { SessionGuard } from '../../src/auth/session.guard';
import { SessionModule } from '../../src/auth/session.module';
import { ProblemDetailsFilter } from '../../src/common/errors/problem-details.filter';
import { ConfigModule } from '../../src/config/config.module';
import { ManufacturersModule } from '../../src/manufacturers/manufacturers.module';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';

const RUN = `p402-${Date.now()}`;

/** Stand-in for the OIDC callback: session with the requested role. */
@Controller('probe')
class LoginProbeController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Post('login/:role')
  async login(@Req() req: Request, @Param('role') role: string): Promise<{ ok: true }> {
    const res = await this.prisma.query(
      `INSERT INTO users (email, display_name, idp, idp_subject, role)
       VALUES ($1, 'P4-02 Probe', 'google', $2, $3)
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
  imports: [ConfigModule, PrismaModule, SessionModule, ManufacturersModule],
  controllers: [LoginProbeController],
  providers: [
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_GUARD, useClass: SessionGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_FILTER, useClass: ProblemDetailsFilter },
  ],
})
class ManufacturersTestModule {}

type SupertestTarget = Parameters<typeof request>[0];
const XRW = { 'X-Requested-With': 'XMLHttpRequest' };

interface Manufacturer {
  id: string;
  name: string;
  categories: string[];
  active: boolean;
  sortOrder: number;
}

describe('manufacturers API (P4-02, FR-102/FR-165)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const server = (): SupertestTarget => app.getHttpServer() as SupertestTarget;
  const login = async (role: Role): Promise<TestAgent> => {
    const agent = request.agent(server());
    await agent.post(`/probe/login/${role}`).set(XRW).expect(201);
    return agent;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ManufacturersTestModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await prisma.query(`DELETE FROM assets WHERE serial_number LIKE $1`, [`${RUN}%`]);
    await prisma.query(
      `DELETE FROM audit_log WHERE entity_type = 'manufacturer'
      AND entity_id IN (SELECT id FROM manufacturers WHERE name LIKE $1)`,
      [`${RUN}%`],
    );
    await prisma.query(`DELETE FROM manufacturers WHERE name LIKE $1`, [`${RUN}%`]);
    await prisma.query(`DELETE FROM users WHERE idp_subject LIKE $1`, [`${RUN}%`]);
    await app.close();
  });

  describe('seed (FR-102 Verify: seed list present)', () => {
    it('every FR-102 minimum entry is present with its category tags', async () => {
      const agent = await login('VIEW_ONLY');
      const res = await agent.get('/manufacturers').expect(200);
      const byName = new Map((res.body as { items: Manufacturer[] }).items.map((m) => [m.name, m]));

      const expectTagged = (name: string, category: string): void => {
        const entry = byName.get(name);
        expect(entry).toBeDefined();
        expect(entry!.categories).toContain(category);
      };

      for (const n of [
        'Apple',
        'Samsung',
        'Google',
        'Motorola',
        'OnePlus',
        'Xiaomi',
        'Sony',
        'Nokia (HMD)',
      ])
        expectTagged(n, 'SMARTPHONE');
      for (const n of ['Apple', 'Samsung', 'Microsoft', 'Lenovo', 'Amazon', 'Google'])
        expectTagged(n, 'TABLET');
      for (const n of [
        'Apple',
        'Dell',
        'HP',
        'Lenovo',
        'Microsoft',
        'ASUS',
        'Acer',
        'MSI',
        'Razer',
        'Framework',
        'Samsung',
      ])
        expectTagged(n, 'LAPTOP');
      for (const n of ['Dell', 'HP', 'Lenovo', 'Apple', 'ASUS', 'Acer', 'Intel (NUC)', 'Other'])
        expectTagged(n, 'DESKTOP');
    });

    it('AC: the dropdown source filters by category, Other sorts last', async () => {
      const agent = await login('VIEW_ONLY');
      const res = await agent.get('/manufacturers?category=SMARTPHONE').expect(200);
      const items = (res.body as { items: Manufacturer[] }).items;

      for (const m of items) expect(m.categories).toContain('SMARTPHONE');
      const names = items.map((m) => m.name);
      expect(names).toEqual(expect.arrayContaining(['Apple', 'Samsung', 'Xiaomi', 'Other']));
      expect(names).not.toContain('Dell'); // laptop/desktop only
      expect(names[names.length - 1]).toBe('Other'); // sort_order 100
    });

    it('rejects unknown query params (D§6.1 whitelist)', async () => {
      const agent = await login('VIEW_ONLY');
      const res = await agent.get('/manufacturers?vendor=acme').expect(400);
      expect(res.body).toMatchObject({ type: 'request/validation-failed' });
    });
  });

  describe('management API (FR-165: App Admin only)', () => {
    it('write endpoints reject View Only and HR Admin', async () => {
      const viewer = await login('VIEW_ONLY');
      await viewer
        .post('/settings/manufacturers')
        .set(XRW)
        .send({ name: `${RUN}-nope`, categories: ['LAPTOP'] })
        .expect(403);

      const hr = await login('HR_ADMIN');
      await hr.get('/settings/manufacturers').expect(403);
      await hr
        .post('/settings/manufacturers')
        .set(XRW)
        .send({ name: `${RUN}-nope`, categories: ['LAPTOP'] })
        .expect(403);
    });

    it('App Admin creates; duplicate name is a friendly 409', async () => {
      const admin = await login('APP_ADMIN');
      const created = await admin
        .post('/settings/manufacturers')
        .set(XRW)
        .send({ name: `${RUN}-brand`, categories: ['LAPTOP', 'DESKTOP'] })
        .expect(201);
      expect(created.body as Manufacturer).toMatchObject({
        name: `${RUN}-brand`,
        categories: ['LAPTOP', 'DESKTOP'],
        active: true,
      });

      const dup = await admin
        .post('/settings/manufacturers')
        .set(XRW)
        .send({ name: `${RUN}-brand`, categories: ['LAPTOP'] })
        .expect(409);
      expect(dup.body).toMatchObject({ type: 'manufacturer/duplicate-name' });
    });

    it('rejects unknown body fields and a non-UUID id', async () => {
      const admin = await login('APP_ADMIN');
      await admin
        .post('/settings/manufacturers')
        .set(XRW)
        .send({ name: `${RUN}-x`, categories: ['LAPTOP'], website: 'https://x.example' })
        .expect(400);
      await admin
        .patch('/settings/manufacturers/not-a-uuid')
        .set(XRW)
        .send({ active: false })
        .expect(400);
    });

    it('AC: deactivation hides from the dropdown but retains on existing assets', async () => {
      const admin = await login('APP_ADMIN');
      const created = await admin
        .post('/settings/manufacturers')
        .set(XRW)
        .send({ name: `${RUN}-legacy`, categories: ['LAPTOP'] })
        .expect(201);
      const manufacturer = created.body as Manufacturer;

      // An existing asset references it (raw insert; asset API lands P4-04).
      const userRow = await prisma.query(`SELECT id FROM users WHERE idp_subject = $1`, [
        `${RUN}-APP_ADMIN`,
      ]);
      const userId = (userRow.rows[0] as { id: string }).id;
      const asset = await prisma.query(
        `INSERT INTO assets (category, manufacturer_id, model, serial_number,
           current_condition, created_by, updated_by)
         VALUES ('LAPTOP', $1, 'Legacy Book', $2, 'GOOD', $3, $3) RETURNING id`,
        [manufacturer.id, `${RUN}-legacy-serial`, userId],
      );
      const assetId = (asset.rows[0] as { id: string }).id;

      await admin
        .patch(`/settings/manufacturers/${manufacturer.id}`)
        .set(XRW)
        .send({ active: false })
        .expect(200);

      // Hidden from the new-asset dropdown…
      const dropdown = await admin.get('/manufacturers?category=LAPTOP').expect(200);
      expect((dropdown.body as { items: Manufacturer[] }).items.map((m) => m.name)).not.toContain(
        `${RUN}-legacy`,
      );
      // …still listed for settings management…
      const settingsList = await admin.get('/settings/manufacturers').expect(200);
      expect(
        (settingsList.body as { items: Manufacturer[] }).items.find(
          (m) => m.id === manufacturer.id,
        ),
      ).toMatchObject({ active: false });
      // …and the existing asset still references it.
      const still = await prisma.query(
        `SELECT m.name FROM assets a JOIN manufacturers m ON m.id = a.manufacturer_id
         WHERE a.id = $1`,
        [assetId],
      );
      expect((still.rows[0] as { name: string }).name).toBe(`${RUN}-legacy`);
    });

    it('mutations are audited with actor and diff (NFR-206)', async () => {
      const admin = await login('APP_ADMIN');
      const created = await admin
        .post('/settings/manufacturers')
        .set(XRW)
        .send({ name: `${RUN}-audited`, categories: ['TABLET'] })
        .expect(201);
      const id = (created.body as Manufacturer).id;
      await admin
        .patch(`/settings/manufacturers/${id}`)
        .set(XRW)
        .send({ sortOrder: 5 })
        .expect(200);

      const rows = await prisma.query(
        `SELECT action, before, after FROM audit_log
         WHERE entity_type = 'manufacturer' AND entity_id = $1 ORDER BY id`,
        [id],
      );
      expect(rows.rows).toHaveLength(2);
      expect(rows.rows[0]).toMatchObject({ action: 'manufacturer.create' });
      expect(rows.rows[1]).toMatchObject({
        action: 'manufacturer.update',
        before: { sortOrder: 0 },
        after: { sortOrder: 5 },
      });
    });

    it('PATCH on an unknown manufacturer is 404', async () => {
      const admin = await login('APP_ADMIN');
      const res = await admin
        .patch('/settings/manufacturers/00000000-0000-7000-8000-000000000000')
        .set(XRW)
        .send({ active: true })
        .expect(404);
      expect(res.body).toMatchObject({ type: 'resource/not-found' });
    });
  });
});
