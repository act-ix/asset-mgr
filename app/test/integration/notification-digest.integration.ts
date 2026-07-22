/**
 * P6-02 AC (FR-143, D§10 step 3): one digest per opted-in active HR/App
 * Admin per run; opted-out admins and View Only users receive nothing;
 * the digest body renders asset tag, event type, and event date;
 * `email_sent_at` is stamped so the next run emails nothing. SES is
 * stubbed at the EmailService seam (live delivery proven by the verified
 * identity + smoke sends, 2026-07-22); DB, job, recipient selection, and
 * stamping are real.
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
import { EmailService } from '../../src/email/email.service';
import { JobsModule } from '../../src/jobs/jobs.module';
import { NotificationGenerationJob } from '../../src/jobs/notification-generation.job';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';

const RUN = `p602-${Date.now()}`;
const TODAY = '2026-07-22';

const outbox: { to: string; subject: string; body: string }[] = [];
const emailStub = {
  enabled: true,
  send: (to: string, subject: string, body: string): Promise<void> => {
    outbox.push({ to, subject, body });
    return Promise.resolve();
  },
};

@Controller('probe')
class LoginProbeController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Post('login/:role')
  async login(@Req() req: Request, @Param('role') role: string): Promise<{ ok: true }> {
    const res = await this.prisma.query(
      `INSERT INTO users (email, display_name, idp, idp_subject, role)
       VALUES ($1, 'P6-02 Probe', 'google', $2, $3)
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
class DigestTestModule {}

type SupertestTarget = Parameters<typeof request>[0];
const XRW = { 'X-Requested-With': 'XMLHttpRequest' };

describe('notification digest (P6-02, FR-143)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let job: NotificationGenerationJob;
  let hr: TestAgent;
  let serialCounter = 0;

  const server = (): SupertestTarget => app.getHttpServer() as SupertestTarget;

  const addUser = async (
    role: string,
    emailNotifications: boolean,
    tag: string,
  ): Promise<string> => {
    const res = await prisma.query(
      `INSERT INTO users (email, display_name, idp, idp_subject, role, preferences)
       VALUES ($1, 'P6-02 Fixture', 'google', $2, $3, $4)
       RETURNING email`,
      [
        `${RUN}-${tag}@example.com`,
        `${RUN}-${tag}`,
        role,
        JSON.stringify({ theme: 'system', emailNotifications }),
      ],
    );
    return (res.rows[0] as { email: string }).email;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [DigestTestModule] })
      .overrideProvider(EmailService)
      .useValue(emailStub)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    job = app.get(NotificationGenerationJob);
    hr = request.agent(server());
    await hr.post('/probe/login/HR_ADMIN').set(XRW).expect(201);
    // The probe HR admin must not receive digests from these tests.
    await prisma.query(
      `UPDATE users SET preferences = jsonb_set(preferences, '{emailNotifications}', 'false')
        WHERE idp_subject = $1`,
      [`${RUN}-HR_ADMIN`],
    );
    // Baseline: any unsent rows left by other suites get stamped by a
    // throwaway run so this suite's outbox assertions start clean.
    await job.runAsOfBlocking(TODAY);
    outbox.length = 0;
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

  it('emails one digest per opted-in admin, none to opt-outs or View Only, and stamps (AC)', async () => {
    const optedIn = await addUser('HR_ADMIN', true, 'in-hr');
    const optedInApp = await addUser('APP_ADMIN', true, 'in-app');
    const optedOut = await addUser('APP_ADMIN', false, 'out-app');
    // FR-143: the toggle has no effect for View Only — even opted in.
    const viewer = await addUser('VIEW_ONLY', true, 'in-view');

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
        specs: { os: 'Linux', ramGb: 32 },
        purchase: {
          price: '1200.00',
          purchaseDate: '2025-04-22',
          vendor: 'CDW',
          conditionAtPurchase: 'NEW',
        },
        warranty: {
          warrantyType: 'MANUFACTURER',
          startDate: '2025-04-22',
          endDate: '2026-10-22', // M6 + M3 due at TODAY
        },
      })
      .expect(201);
    const assetTag = (asset.body as { assetTag: string }).assetTag;

    await job.runAsOfBlocking(TODAY);

    // Recipient set (assertions are inclusion-scoped: other integration
    // suites sharing the DB may register their own admins concurrently):
    // both opted-in admins got exactly one digest each; the opted-out
    // admin and the opted-in View Only user got nothing.
    const tos = outbox.map((m) => m.to);
    expect(tos).toContain(optedIn);
    expect(tos).toContain(optedInApp);
    expect(tos).not.toContain(optedOut);
    expect(tos).not.toContain(viewer);
    expect(new Set(tos).size).toBe(tos.length); // one digest per recipient

    // AC: digest renders asset tag, event type, event date.
    const mine = outbox.find((m) => m.to === optedIn)!;
    expect(mine.body).toContain(assetTag);
    expect(mine.body).toContain('Warranty expiration');
    expect(mine.body).toContain('2026-10-22');
    expect(mine.subject).toMatch(/^Asset Manager: \d+ new notifications?$/);

    // email_sent_at stamped on every row that rode this digest.
    const unstamped = await prisma.query(
      `SELECT count(*)::int AS n FROM notifications n
        JOIN assets a ON a.id = n.asset_id
       WHERE a.serial_number LIKE $1 AND n.email_sent_at IS NULL`,
      [`${RUN}%`],
    );
    expect((unstamped.rows[0] as { n: number }).n).toBe(0);

    // Second run: this suite's rows are stamped and deduped — no digest
    // mentions this asset again (scoped: other suites may generate rows).
    outbox.length = 0;
    await job.runAsOfBlocking(TODAY);
    expect(outbox.filter((m) => m.body.includes(assetTag))).toHaveLength(0);
  });
});
