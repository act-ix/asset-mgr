/**
 * P5-03 integration (D§12 step 4): the 5-minute sweep folds the scanner's
 * S3 verdict tags into `attachments.scan_status`. S3 is stubbed at the
 * service seam (the tag pipeline itself is P5-02's live evidence); the
 * database, job, guard conditions, and audit trail are real. AC: a row
 * whose object was tagged infected transitions PENDING→INFECTED within a
 * single sweep run.
 */
import { Controller, INestApplication, Module, Param, Post, Req } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import type { Request } from 'express';
import request from 'supertest';
import type TestAgent from 'supertest/lib/agent';
import { AssetsModule } from '../../src/assets/assets.module';
import { AttachmentsModule } from '../../src/attachments/attachments.module';
import { AuditInterceptor } from '../../src/audit/audit.interceptor';
import { CsrfGuard } from '../../src/auth/csrf.guard';
import { Public } from '../../src/auth/roles.decorator';
import { RolesGuard } from '../../src/auth/roles.guard';
import { SessionGuard } from '../../src/auth/session.guard';
import { SessionModule } from '../../src/auth/session.module';
import { ProblemDetailsFilter } from '../../src/common/errors/problem-details.filter';
import { ConfigModule } from '../../src/config/config.module';
import { JobsModule } from '../../src/jobs/jobs.module';
import { ScanSweepJob } from '../../src/jobs/scan-sweep.job';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { S3Service } from '../../src/s3/s3.service';

const RUN = `p503-${Date.now()}`;

/** Verdicts by s3_key, set per test; unknown keys read as untagged. */
const verdicts = new Map<string, string | null>();

const s3Stub = {
  presignUpload: (): Promise<string> =>
    Promise.resolve('https://stub.s3.local/put?X-Amz-Expires=300'),
  getScanVerdict: (key: string): Promise<string | null> =>
    Promise.resolve(verdicts.get(key) ?? null),
};

@Controller('probe')
class LoginProbeController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Post('login/:role')
  async login(@Req() req: Request, @Param('role') role: string): Promise<{ ok: true }> {
    const res = await this.prisma.query(
      `INSERT INTO users (email, display_name, idp, idp_subject, role)
       VALUES ($1, 'P5-03 Probe', 'google', $2, $3)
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
  imports: [ConfigModule, PrismaModule, SessionModule, AssetsModule, AttachmentsModule, JobsModule],
  controllers: [LoginProbeController],
  providers: [
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_GUARD, useClass: SessionGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_FILTER, useClass: ProblemDetailsFilter },
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
  ],
})
class SweepTestModule {}

type SupertestTarget = Parameters<typeof request>[0];
const XRW = { 'X-Requested-With': 'XMLHttpRequest' };

describe('scan-status sweep (P5-03, D§12 step 4)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let sweep: ScanSweepJob;
  let hr: TestAgent;
  let assetId: string;
  let serialCounter = 0;

  const server = (): SupertestTarget => app.getHttpServer() as SupertestTarget;

  const addAttachment = async (filename: string): Promise<{ id: string; s3Key: string }> => {
    const res = await hr
      .post(`/assets/${assetId}/attachments`)
      .set(XRW)
      .send({ filename, contentType: 'application/pdf', sizeBytes: 1024 })
      .expect(201);
    const id = (res.body as { attachment: { id: string } }).attachment.id;
    const row = await prisma.query(`SELECT s3_key FROM attachments WHERE id = $1`, [id]);
    return { id, s3Key: (row.rows[0] as { s3_key: string }).s3_key };
  };

  const statusOf = async (id: string): Promise<string> => {
    const res = await prisma.query(`SELECT scan_status FROM attachments WHERE id = $1`, [id]);
    return (res.rows[0] as { scan_status: string }).scan_status;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [SweepTestModule] })
      .overrideProvider(S3Service)
      .useValue(s3Stub)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    sweep = app.get(ScanSweepJob);

    hr = request.agent(server());
    await hr.post('/probe/login/HR_ADMIN').set(XRW).expect(201);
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
          purchaseDate: '2025-01-15',
          vendor: 'CDW',
          conditionAtPurchase: 'NEW',
        },
        warranty: { warrantyType: 'NONE' },
      })
      .expect(201);
    assetId = (asset.body as { id: string }).id;
  });

  afterAll(async () => {
    await prisma.query(`DELETE FROM assets WHERE serial_number LIKE $1`, [`${RUN}%`]);
    await prisma.query(
      `DELETE FROM audit_log WHERE entity_type = 'attachment' AND actor_id IS NULL
        AND entity_id NOT IN (SELECT id FROM attachments)`,
    );
    await prisma.query(
      `DELETE FROM audit_log WHERE actor_id IN (SELECT id FROM users WHERE idp_subject LIKE $1)`,
      [`${RUN}%`],
    );
    await prisma.query(`DELETE FROM users WHERE idp_subject LIKE $1`, [`${RUN}%`]);
    verdicts.clear();
    await app.close();
  });

  it('transitions PENDING rows per verdict within a single sweep (P5-03 AC)', async () => {
    const eicar = await addAttachment('eicar.pdf');
    const clean = await addAttachment('clean.pdf');
    const failed = await addAttachment('mismatch.pdf');
    const untagged = await addAttachment('still-scanning.pdf');

    verdicts.set(eicar.s3Key, 'infected');
    verdicts.set(clean.s3Key, 'clean');
    verdicts.set(failed.s3Key, 'failed');

    await sweep.run(); // one sweep

    expect(await statusOf(eicar.id)).toBe('INFECTED');
    expect(await statusOf(clean.id)).toBe('CLEAN');
    expect(await statusOf(failed.id)).toBe('FAILED');
    expect(await statusOf(untagged.id)).toBe('PENDING');

    // System audit rows rode the same run (NFR-206), actorless.
    const audit = await prisma.query(
      `SELECT entity_id FROM audit_log
        WHERE action = 'attachment.scan_status' AND actor_id IS NULL AND entity_id = ANY($1)`,
      [[eicar.id, clean.id, failed.id]],
    );
    expect(audit.rowCount).toBe(3);
  });

  it('is idempotent: a second run changes nothing (AGENTS §5)', async () => {
    const before = await prisma.query(
      `SELECT count(*)::int AS n FROM audit_log WHERE action = 'attachment.scan_status'`,
    );
    await sweep.run();
    const after = await prisma.query(
      `SELECT count(*)::int AS n FROM audit_log WHERE action = 'attachment.scan_status'`,
    );
    expect(after.rows[0]).toEqual(before.rows[0]);
  });

  it('a late verdict resolves a previously-untagged row on the next sweep (catch-up)', async () => {
    const straggler = await addAttachment('straggler.pdf');
    await sweep.run();
    expect(await statusOf(straggler.id)).toBe('PENDING');

    verdicts.set(straggler.s3Key, 'clean');
    await sweep.run();
    expect(await statusOf(straggler.id)).toBe('CLEAN');
  });
});
