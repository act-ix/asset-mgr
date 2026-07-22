/**
 * P5-01 integration (FR-120–122, D§5.1/§12): attachment upload intents.
 * The API validates declared type/size/count *before* presigning, reserves
 * a PENDING metadata row, and returns a 5-minute presigned S3 PUT for a
 * UUID-based key. Presigning is offline crypto, so these tests run without
 * AWS access — the URL's shape and signed parameters are asserted directly.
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
import { Public, Role } from '../../src/auth/roles.decorator';
import { RolesGuard } from '../../src/auth/roles.guard';
import { SessionGuard } from '../../src/auth/session.guard';
import { SessionModule } from '../../src/auth/session.module';
import { ProblemDetailsFilter } from '../../src/common/errors/problem-details.filter';
import { ConfigModule } from '../../src/config/config.module';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';

const RUN = `p501-${Date.now()}`;
const MAX_BYTES = 26_214_400; // 25 MB (FR-121)

@Controller('probe')
class LoginProbeController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Post('login/:role')
  async login(@Req() req: Request, @Param('role') role: string): Promise<{ ok: true }> {
    const res = await this.prisma.query(
      `INSERT INTO users (email, display_name, idp, idp_subject, role)
       VALUES ($1, 'P5-01 Probe', 'google', $2, $3)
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
class AttachmentsTestModule {}

type SupertestTarget = Parameters<typeof request>[0];
const XRW = { 'X-Requested-With': 'XMLHttpRequest' };

interface CreatedBody {
  attachment: {
    id: string;
    assetId: string;
    originalFilename: string;
    contentType: string;
    sizeBytes: number;
    scanStatus: string;
    context: string;
    uploadedBy: string;
    createdAt: string;
  };
  upload: {
    url: string;
    method: string;
    expiresInSeconds: number;
    headers: Record<string, string>;
  };
}

interface Problem {
  type: string;
  status: number;
}

describe('attachments upload API (P5-01, FR-120–122, D§12)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let hr: TestAgent;
  let viewer: TestAgent;
  let assetId: string;
  let serialCounter = 0;

  const server = (): SupertestTarget => app.getHttpServer() as SupertestTarget;
  const login = async (role: Role): Promise<TestAgent> => {
    const agent = request.agent(server());
    await agent.post(`/probe/login/${role}`).set(XRW).expect(201);
    return agent;
  };

  const createAsset = async (): Promise<string> => {
    const m = await prisma.query(`SELECT id FROM manufacturers WHERE name = 'Lenovo'`);
    const res = await hr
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
    return (res.body as { id: string }).id;
  };

  const upload = (agent: TestAgent, target: string, body: Record<string, unknown>): request.Test =>
    agent.post(`/assets/${target}/attachments`).set(XRW).send(body);

  const pdfIntent = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
    filename: 'receipt.pdf',
    contentType: 'application/pdf',
    sizeBytes: 123_456,
    ...overrides,
  });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AttachmentsTestModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    hr = await login('HR_ADMIN');
    viewer = await login('VIEW_ONLY');
    assetId = await createAsset();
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

  describe('happy path (FR-120, FR-122, D§12 step 1)', () => {
    it('creates a PENDING row and returns a 5-minute presigned PUT with a UUID-based key', async () => {
      const res = await upload(hr, assetId, pdfIntent()).expect(201);
      const body = res.body as CreatedBody;

      expect(body.attachment.scanStatus).toBe('PENDING');
      expect(body.attachment.context).toBe('ASSET');
      expect(body.attachment.originalFilename).toBe('receipt.pdf');
      expect(body.attachment.sizeBytes).toBe(123_456);

      // FR-122: 5-minute expiry, signed content headers, UUID-based key
      // never derived from user input (the filename appears nowhere).
      expect(body.upload.method).toBe('PUT');
      expect(body.upload.expiresInSeconds).toBe(300);
      expect(body.upload.headers['Content-Type']).toBe('application/pdf');
      const url = new URL(body.upload.url);
      expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
      expect(url.searchParams.get('X-Amz-SignedHeaders')).toContain('content-length');
      expect(url.searchParams.get('X-Amz-SignedHeaders')).toContain('content-type');
      const uuidRe = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
      expect(url.pathname).toMatch(new RegExp(`/attachments/${assetId}/${uuidRe}$`));
      expect(url.pathname).not.toContain('receipt');

      // The DB row stores the same key and an audit entry rode the transaction.
      const row = await prisma.query(`SELECT s3_key, scan_status FROM attachments WHERE id = $1`, [
        body.attachment.id,
      ]);
      expect(url.pathname.endsWith((row.rows[0] as { s3_key: string }).s3_key)).toBe(true);
      const audit = await prisma.query(
        `SELECT count(*)::int AS n FROM audit_log
          WHERE action = 'attachment.create' AND entity_id = $1`,
        [body.attachment.id],
      );
      expect((audit.rows[0] as { n: number }).n).toBe(1);
    });

    it('lists metadata for the asset (every role can read)', async () => {
      const res = await viewer.get(`/assets/${assetId}/attachments`).expect(200);
      const items = (res.body as { items: { originalFilename: string }[] }).items;
      expect(items.length).toBeGreaterThanOrEqual(1);
      expect(items[0].originalFilename).toBe('receipt.pdf');
    });
  });

  describe('FR-121 limits — all rejected before presigning', () => {
    it('rejects a 26 MB file with 400 before any row is written', async () => {
      const before = await prisma.query(
        `SELECT count(*)::int AS n FROM attachments WHERE asset_id = $1`,
        [assetId],
      );
      const res = await upload(hr, assetId, pdfIntent({ sizeBytes: 27_262_976 })).expect(400);
      expect((res.body as Problem).type).toContain('request/validation-failed');
      const after = await prisma.query(
        `SELECT count(*)::int AS n FROM attachments WHERE asset_id = $1`,
        [assetId],
      );
      expect(after.rows[0]).toEqual(before.rows[0]);
    });

    it('accepts exactly 25 MB (boundary)', async () => {
      await upload(hr, assetId, pdfIntent({ sizeBytes: MAX_BYTES })).expect(201);
    });

    it('rejects a disallowed type with attachment/type-not-allowed', async () => {
      const res = await upload(
        hr,
        assetId,
        pdfIntent({ filename: 'run.exe', contentType: 'application/x-msdownload' }),
      ).expect(400);
      expect((res.body as Problem).type).toContain('attachment/type-not-allowed');
    });

    it('rejects the 21st attachment with attachment/limit-exceeded', async () => {
      const fresh = await createAsset();
      for (let i = 0; i < 20; i += 1) {
        await upload(hr, fresh, pdfIntent({ filename: `f${i}.pdf` })).expect(201);
      }
      const res = await upload(hr, fresh, pdfIntent({ filename: 'straw.pdf' })).expect(409);
      expect((res.body as Problem).type).toContain('attachment/limit-exceeded');
      const count = await prisma.query(
        `SELECT count(*)::int AS n FROM attachments WHERE asset_id = $1 AND deleted_at IS NULL`,
        [fresh],
      );
      expect((count.rows[0] as { n: number }).n).toBe(20);
    });
  });

  describe('download URLs (P5-04, FR-122/123, D§12)', () => {
    const setStatus = async (id: string, status: string): Promise<void> => {
      await prisma.query(`UPDATE attachments SET scan_status = $1 WHERE id = $2`, [status, id]);
    };

    it('issues a 5-minute presigned GET with attachment disposition for CLEAN files', async () => {
      const created = await upload(hr, assetId, pdfIntent({ filename: 'manual.pdf' })).expect(201);
      const id = (created.body as CreatedBody).attachment.id;
      await setStatus(id, 'CLEAN');

      const res = await viewer.post(`/attachments/${id}/download-url`).set(XRW).expect(200);
      const body = res.body as { url: string; expiresInSeconds: number };
      expect(body.expiresInSeconds).toBe(300);
      const url = new URL(body.url);
      expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
      // FR-122 attachment disposition with the original filename.
      expect(url.searchParams.get('response-content-disposition')).toBe(
        'attachment; filename="manual.pdf"',
      );
      // The key in the URL is the stored UUID key, not filename-derived.
      expect(url.pathname).toMatch(new RegExp(`/attachments/${assetId}/`));
      expect(url.pathname).not.toContain('manual');
    });

    it('refuses non-CLEAN downloads with attachment/not-clean (FR-123)', async () => {
      const created = await upload(hr, assetId, pdfIntent()).expect(201);
      const id = (created.body as CreatedBody).attachment.id;

      // PENDING (fresh row), INFECTED, FAILED — all 409, never a URL.
      for (const status of ['PENDING', 'INFECTED', 'FAILED']) {
        await setStatus(id, status);
        const res = await hr.post(`/attachments/${id}/download-url`).set(XRW).expect(409);
        expect((res.body as Problem).type).toContain('attachment/not-clean');
      }
    });

    it('404s unknown attachments', async () => {
      await hr
        .post('/attachments/00000000-0000-4000-8000-000000000000/download-url')
        .set(XRW)
        .expect(404);
    });
  });

  describe('authz + validation (FR-120, D§4.2)', () => {
    it('rejects View Only uploads with 403', async () => {
      const res = await upload(viewer, assetId, pdfIntent()).expect(403);
      expect((res.body as Problem).type).toContain('auth/forbidden');
    });

    it('404s an unknown asset', async () => {
      await upload(hr, '00000000-0000-4000-8000-000000000000', pdfIntent()).expect(404);
    });

    it('rejects unknown fields and non-UUID asset ids (strict DTOs)', async () => {
      await upload(hr, assetId, pdfIntent({ s3Key: 'attacker/controlled' })).expect(400);
      await upload(hr, 'not-a-uuid', pdfIntent()).expect(400);
    });

    it('DB CHECK backs the API size limit (belt and suspenders)', async () => {
      await expect(
        prisma.query(
          `INSERT INTO attachments (asset_id, s3_key, original_filename, content_type, size_bytes, uploaded_by)
           SELECT $1, 'attachments/x/oversize-check', 'x.pdf', 'application/pdf', $2, id
             FROM users WHERE idp_subject = $3`,
          [assetId, MAX_BYTES + 1, `${RUN}-HR_ADMIN`],
        ),
      ).rejects.toThrow(/attachments_size_bytes_check/);
    });
  });
});
