/**
 * P6-03 AC (FR-144, D§10 state machine): list with status filter;
 * OPEN → ACKNOWLEDGED → CLEARED transitions (clear also straight from
 * OPEN); invalid transitions return 409; acknowledgment records actor and
 * timestamp; View Only can view but never acknowledge/clear; cleared rows
 * are queryable by App Admin only.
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
import { NotificationsModule } from '../../src/notifications/notifications.module';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';

const RUN = `p603-${Date.now()}`;

@Controller('probe')
class LoginProbeController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Post('login/:role')
  async login(@Req() req: Request, @Param('role') role: string): Promise<{ id: string }> {
    const res = await this.prisma.query(
      `INSERT INTO users (email, display_name, idp, idp_subject, role)
       VALUES ($1, 'P6-03 Probe', 'google', $2, $3)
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
  imports: [ConfigModule, PrismaModule, SessionModule, AssetsModule, NotificationsModule],
  controllers: [LoginProbeController],
  providers: [
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_GUARD, useClass: SessionGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_FILTER, useClass: ProblemDetailsFilter },
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
  ],
})
class NotificationsApiTestModule {}

type SupertestTarget = Parameters<typeof request>[0];
const XRW = { 'X-Requested-With': 'XMLHttpRequest' };

describe('notification API + state machine (P6-03, FR-144)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let hr: TestAgent;
  let appAdmin: TestAgent;
  let viewer: TestAgent;
  let hrUserId: string;
  let serialCounter = 0;

  const server = (): SupertestTarget => app.getHttpServer() as SupertestTarget;

  const createAsset = async (): Promise<string> => {
    const m = await prisma.query(`SELECT id FROM manufacturers WHERE name = 'Lenovo'`);
    const asset = await hr
      .post('/assets')
      .set(XRW)
      .send({
        category: 'LAPTOP',
        manufacturerId: (m.rows[0] as { id: string }).id,
        model: 'ThinkPad X1',
        serialNumber: `${RUN}-sn-${++serialCounter}`,
        currentCondition: 'GOOD',
        specs: { os: 'Linux', ramGb: 16 },
        purchase: {
          price: '999.00',
          purchaseDate: '2026-07-01', // recent: generation job runs from
          vendor: 'CDW', // other suites won't hit this asset's intervals
          conditionAtPurchase: 'NEW',
        },
        warranty: { warrantyType: 'NONE' },
      })
      .expect(201);
    return (asset.body as { id: string }).id;
  };

  /** Insert a notification row directly (generation is P6-01's concern).
   *  A fresh asset per row keeps the FR-145 UNIQUE constraint out of the
   *  way — this suite tests the state machine, not dedupe. */
  const seedNotification = async (intervalLabel: string, status = 'OPEN'): Promise<string> => {
    const assetId = await createAsset();
    const res = await prisma.query(
      `INSERT INTO notifications (asset_id, event_type, interval_label, event_date, status)
       VALUES ($1, 'WARRANTY_EXPIRATION', $2, '2026-12-01', $3)
       RETURNING id`,
      [assetId, intervalLabel, status],
    );
    return (res.rows[0] as { id: string }).id;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [NotificationsApiTestModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);

    hr = request.agent(server());
    const hrLogin = await hr.post('/probe/login/HR_ADMIN').set(XRW).expect(201);
    hrUserId = (hrLogin.body as { id: string }).id;
    appAdmin = request.agent(server());
    await appAdmin.post('/probe/login/APP_ADMIN').set(XRW).expect(201);
    viewer = request.agent(server());
    await viewer.post('/probe/login/VIEW_ONLY').set(XRW).expect(201);
  });

  afterAll(async () => {
    await prisma.query(`DELETE FROM assets WHERE serial_number LIKE $1`, [`${RUN}%`]);
    await prisma.query(
      `DELETE FROM audit_log WHERE actor_id IN (SELECT id FROM users WHERE idp_subject LIKE $1)`,
      [`${RUN}%`],
    );
    await prisma.query(`DELETE FROM users WHERE idp_subject LIKE $1`, [`${RUN}%`]);
    await app.close();
  });

  it('acknowledge records actor + timestamp; second acknowledge is 409 (AC)', async () => {
    const id = await seedNotification('M6');

    const res = await hr.post(`/notifications/${id}/acknowledge`).set(XRW).expect(200);
    const body = res.body as {
      status: string;
      acknowledgedBy: { id: string; displayName: string };
      acknowledgedAt: string;
    };
    expect(body.status).toBe('ACKNOWLEDGED');
    expect(body.acknowledgedBy.id).toBe(hrUserId); // actor recorded (AC)
    expect(body.acknowledgedAt).toBeTruthy(); // timestamp recorded

    // Invalid transition: ACKNOWLEDGED → ACKNOWLEDGED is 409 (AC).
    const dup = await hr.post(`/notifications/${id}/acknowledge`).set(XRW).expect(409);
    expect((dup.body as { type: string }).type).toContain('notification/invalid-transition');

    // Audit row rode the same transaction (NFR-206).
    const audit = await prisma.query(
      `SELECT actor_id FROM audit_log
        WHERE action = 'notification.acknowledge' AND entity_id = $1`,
      [id],
    );
    expect(audit.rowCount).toBe(1);
    expect((audit.rows[0] as { actor_id: string }).actor_id).toBe(hrUserId);
  });

  it('clear works from OPEN and from ACKNOWLEDGED; cleared is terminal (D§10)', async () => {
    const fromOpen = await seedNotification('M3');
    const cleared = await hr.post(`/notifications/${fromOpen}/clear`).set(XRW).expect(200);
    expect((cleared.body as { status: string; clearedAt: string }).status).toBe('CLEARED');
    expect((cleared.body as { clearedAt: string }).clearedAt).toBeTruthy();

    const fromAck = await seedNotification('M2', 'ACKNOWLEDGED');
    await hr.post(`/notifications/${fromAck}/clear`).set(XRW).expect(200);

    // Terminal: clearing or acknowledging a CLEARED row is 409.
    await hr.post(`/notifications/${fromOpen}/clear`).set(XRW).expect(409);
    await hr.post(`/notifications/${fromOpen}/acknowledge`).set(XRW).expect(409);
  });

  it('clear-acknowledged bulk clears only ACKNOWLEDGED rows and is idempotent', async () => {
    const ack1 = await seedNotification('M1', 'ACKNOWLEDGED');
    const ack2 = await seedNotification('AT_EXPIRATION', 'ACKNOWLEDGED');
    const open = await seedNotification('M3', 'OPEN');

    const res = await appAdmin.post('/notifications/clear-acknowledged').set(XRW).expect(200);
    expect((res.body as { cleared: number }).cleared).toBeGreaterThanOrEqual(2);

    const states = await prisma.query(
      `SELECT id, status FROM notifications WHERE id = ANY($1::uuid[])`,
      [[ack1, ack2, open]],
    );
    const byId = new Map(
      (states.rows as { id: string; status: string }[]).map((r) => [r.id, r.status]),
    );
    expect(byId.get(ack1)).toBe('CLEARED');
    expect(byId.get(ack2)).toBe('CLEARED');
    expect(byId.get(open)).toBe('OPEN'); // untouched

    // Idempotent: nothing acknowledged remains → cleared: 0.
    const again = await appAdmin.post('/notifications/clear-acknowledged').set(XRW).expect(200);
    expect((again.body as { cleared: number }).cleared).toBe(0);
  });

  it('View Only can list but never acknowledge/clear (FR-144/165)', async () => {
    const id = await seedNotification('M6');

    const list = await viewer.get('/notifications').set(XRW).expect(200);
    const items = (list.body as { items: { id: string }[] }).items;
    expect(items.some((n) => n.id === id)).toBe(true);

    await viewer.post(`/notifications/${id}/acknowledge`).set(XRW).expect(403);
    await viewer.post(`/notifications/${id}/clear`).set(XRW).expect(403);
    await viewer.post('/notifications/clear-acknowledged').set(XRW).expect(403);
    // Rows unchanged.
    const row = await prisma.query(`SELECT status FROM notifications WHERE id = $1`, [id]);
    expect((row.rows[0] as { status: string }).status).toBe('OPEN');
    await hr.post(`/notifications/${id}/clear`).set(XRW).expect(200);
  });

  it('cleared rows: App Admin audit view only; default list hides them (FR-144)', async () => {
    const id = await seedNotification('M1', 'CLEARED');

    // App Admin queries the audit view.
    const audit = await appAdmin.get('/notifications?status=CLEARED').set(XRW).expect(200);
    expect((audit.body as { items: { id: string }[] }).items.some((n) => n.id === id)).toBe(true);

    // HR Admin and View Only get 403 on the CLEARED filter.
    await hr.get('/notifications?status=CLEARED').set(XRW).expect(403);
    await viewer.get('/notifications?status=CLEARED').set(XRW).expect(403);

    // Default list (any role) excludes cleared rows but reports openCount.
    const list = await hr.get('/notifications').set(XRW).expect(200);
    const body = list.body as { items: { id: string; status: string }[]; openCount: number };
    expect(body.items.some((n) => n.id === id)).toBe(false);
    expect(body.items.every((n) => n.status !== 'CLEARED')).toBe(true);
    expect(typeof body.openCount).toBe('number');
  });

  it('rejects unknown query params and bad status values (D§6.1)', async () => {
    await hr.get('/notifications?bogus=1').set(XRW).expect(400);
    await hr.get('/notifications?status=NOPE').set(XRW).expect(400);
    const missing = '00000000-0000-7000-8000-000000000000';
    await hr.post(`/notifications/${missing}/acknowledge`).set(XRW).expect(404);
  });
});
