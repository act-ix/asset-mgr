/**
 * P5-04 delete slice (D§12, NFR-207): soft delete + immediate S3 object
 * removal. S3 is stubbed at the service seam to record the delete calls
 * (presigning stays offline-testable elsewhere); DB effects, RBAC, audit,
 * and the freed FR-121 slot are asserted against the real stack.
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
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { S3Service } from '../../src/s3/s3.service';

const RUN = `p504-${Date.now()}`;

const deletedKeys: string[] = [];
const s3Stub = {
  presignUpload: (): Promise<string> =>
    Promise.resolve('https://stub.s3.local/put?X-Amz-Expires=300'),
  presignDownload: (): Promise<string> =>
    Promise.resolve('https://stub.s3.local/get?X-Amz-Expires=300'),
  deleteObject: (key: string): Promise<void> => {
    deletedKeys.push(key);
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
       VALUES ($1, 'P5-04 Probe', 'google', $2, $3)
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
  imports: [ConfigModule, PrismaModule, SessionModule, AssetsModule, AttachmentsModule],
  controllers: [LoginProbeController],
  providers: [
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_GUARD, useClass: SessionGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_FILTER, useClass: ProblemDetailsFilter },
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
  ],
})
class DeleteTestModule {}

type SupertestTarget = Parameters<typeof request>[0];
const XRW = { 'X-Requested-With': 'XMLHttpRequest' };

describe('attachment delete (P5-04, D§12, NFR-207)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let hr: TestAgent;
  let viewer: TestAgent;
  let assetId: string;
  let serialCounter = 0;

  const server = (): SupertestTarget => app.getHttpServer() as SupertestTarget;
  const login = async (role: string): Promise<TestAgent> => {
    const agent = request.agent(server());
    await agent.post(`/probe/login/${role}`).set(XRW).expect(201);
    return agent;
  };

  const addAttachment = async (filename = 'doc.pdf'): Promise<{ id: string; s3Key: string }> => {
    const res = await hr
      .post(`/assets/${assetId}/attachments`)
      .set(XRW)
      .send({ filename, contentType: 'application/pdf', sizeBytes: 2048 })
      .expect(201);
    const id = (res.body as { attachment: { id: string } }).attachment.id;
    const row = await prisma.query(`SELECT s3_key FROM attachments WHERE id = $1`, [id]);
    return { id, s3Key: (row.rows[0] as { s3_key: string }).s3_key };
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [DeleteTestModule] })
      .overrideProvider(S3Service)
      .useValue(s3Stub)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    hr = await login('HR_ADMIN');
    viewer = await login('VIEW_ONLY');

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
      `DELETE FROM audit_log WHERE actor_id IN (SELECT id FROM users WHERE idp_subject LIKE $1)`,
      [`${RUN}%`],
    );
    await prisma.query(`DELETE FROM users WHERE idp_subject LIKE $1`, [`${RUN}%`]);
    await app.close();
  });

  it('soft-deletes the row, removes both possible S3 objects, audits (D§12)', async () => {
    const { id, s3Key } = await addAttachment('kill-me.pdf');
    deletedKeys.length = 0;

    await hr.delete(`/attachments/${id}`).set(XRW).expect(204);

    // Row survives with deleted_at (history) but leaves the listing.
    const row = await prisma.query(`SELECT deleted_at FROM attachments WHERE id = $1`, [id]);
    expect((row.rows[0] as { deleted_at: Date | null }).deleted_at).not.toBeNull();
    const list = await hr.get(`/assets/${assetId}/attachments`).expect(200);
    expect((list.body as { items: { id: string }[] }).items.some((i) => i.id === id)).toBe(false);

    // Object removed at its live key and the quarantine mirror (idempotent).
    expect(deletedKeys).toEqual([s3Key, `quarantine/${s3Key.replace(/^attachments\//, '')}`]);

    // Deleted attachments are not downloadable and not re-deletable.
    await hr.post(`/attachments/${id}/download-url`).set(XRW).expect(404);
    await hr.delete(`/attachments/${id}`).set(XRW).expect(404);

    const audit = await prisma.query(
      `SELECT count(*)::int AS n FROM audit_log WHERE action = 'attachment.delete' AND entity_id = $1`,
      [id],
    );
    expect((audit.rows[0] as { n: number }).n).toBe(1);
  });

  it('is HR/App Admin only (FR-165)', async () => {
    const { id } = await addAttachment();
    await viewer.delete(`/attachments/${id}`).set(XRW).expect(403);
  });

  it('frees an FR-121 slot: the cap counts live attachments only', async () => {
    const fresh = await hr
      .post('/assets')
      .set(XRW)
      .send({
        category: 'LAPTOP',
        manufacturerId: (
          (await prisma.query(`SELECT id FROM manufacturers WHERE name = 'Lenovo'`)).rows[0] as {
            id: string;
          }
        ).id,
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
    const freshId = (fresh.body as { id: string }).id;

    let firstId = '';
    for (let i = 0; i < 20; i += 1) {
      const res = await hr
        .post(`/assets/${freshId}/attachments`)
        .set(XRW)
        .send({ filename: `f${i}.pdf`, contentType: 'application/pdf', sizeBytes: 100 })
        .expect(201);
      if (i === 0) firstId = (res.body as { attachment: { id: string } }).attachment.id;
    }
    await hr
      .post(`/assets/${freshId}/attachments`)
      .set(XRW)
      .send({ filename: 'straw.pdf', contentType: 'application/pdf', sizeBytes: 100 })
      .expect(409);

    await hr.delete(`/attachments/${firstId}`).set(XRW).expect(204);
    await hr
      .post(`/assets/${freshId}/attachments`)
      .set(XRW)
      .send({ filename: 'fits-now.pdf', contentType: 'application/pdf', sizeBytes: 100 })
      .expect(201);
  });
});
