/**
 * P8-01 integration (FR-150–156, FR-105, AC-07, AC-12, NFR-207):
 *  - one-transaction workflow: branch validation, FR-155 book value frozen
 *    as of the entered event date (hand-computed on a pinned 36/$0 global),
 *    status → DECOMMISSIONED, assignee cleared, audit row
 *  - SOLD without any buyer contact rejected (AC-07); WRITTEN_OFF without
 *    circumstances rejected; branch/status mismatches are 409s (FR-156)
 *  - HR Admin writes to a decommissioned asset return 403 (FR-154)
 *  - frozen book value unaffected by later settings changes (AC-12) and
 *    re-frozen on an audited event-date correction (FR-155)
 *  - App Admin corrections stay within the record's branch; HR gets 403
 *  - GET omits buyer contact for View Only (NFR-207)
 *  - attachment upload intents with context=DECOMMISSION still work on the
 *    decommissioned asset (receipts/certificates)
 *
 * Fixtures are suite-created (RUN-prefixed serials); global settings are
 * pinned in beforeAll and restored in afterAll (--runInBand).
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
import { DecommissionsModule } from '../../src/decommissions/decommissions.module';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import type { DecommissionDetail } from '../../src/decommissions/decommission-dtos';

const RUN = `p801-${Date.now()}`;

@Controller('probe')
class LoginProbeController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Post('login/:role')
  async login(@Req() req: Request, @Param('role') role: string): Promise<{ id: string }> {
    const res = await this.prisma.query(
      `INSERT INTO users (email, display_name, idp, idp_subject, role)
       VALUES ($1, 'P8-01 Probe', 'google', $2, $3)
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
    AttachmentsModule,
    DecommissionsModule,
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
class DecommissionsTestModule {}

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

const SOLD_BODY = {
  type: 'SOLD',
  buyerName: 'Bob Buyer',
  buyerEmail: 'bob@example.com',
  salePrice: '650.00',
  conditionAtDecommission: 'GOOD',
  partsIncluded: ['CHARGER', 'CASE'],
} as const;

describe('decommission workflow (P8-01, FR-150–156)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let hr: TestAgent;
  let appAdmin: TestAgent;
  let viewer: TestAgent;
  let serialCounter = 0;
  let empId: string;

  let aSold: string; // LAPTOP $1200, 12 mo old, assigned → SOLD at −3 mo
  let aDisposed: string; // DESKTOP $600, 18 mo old → DISPOSED today
  let aWrittenOff: string; // SMARTPHONE $540, 6 mo old, LOST_STOLEN → write-off at −1 mo
  let aStock: string; // stays IN_STOCK for negative cases
  let soldRecordId: string;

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
      imports: [DecommissionsTestModule],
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

    // Pin the global fallbacks (DEC-01/02) so freezes are hand-computable.
    await prisma.query(
      `UPDATE app_settings SET value = '36'::jsonb WHERE key = 'lifecycle_months'`,
    );
    await prisma.query(
      `UPDATE app_settings SET value = '0.00'::jsonb WHERE key = 'residual_value'`,
    );

    aSold = await createAsset({
      category: 'LAPTOP',
      model: `${RUN} ThinkPad`,
      purchase: {
        price: '1200.00',
        purchaseDate: monthsAgo(12),
        vendor: 'CDW',
        conditionAtPurchase: 'NEW',
      },
    });
    aDisposed = await createAsset({
      category: 'DESKTOP',
      model: `${RUN} OptiPlex`,
      purchase: {
        price: '600.00',
        purchaseDate: monthsAgo(18),
        vendor: 'CDW',
        conditionAtPurchase: 'NEW',
      },
    });
    aWrittenOff = await createAsset({
      category: 'SMARTPHONE',
      model: `${RUN} Pixel`,
      specs: { imei: '490154203237518' },
      purchase: {
        price: '540.00',
        purchaseDate: monthsAgo(6),
        vendor: 'CDW',
        conditionAtPurchase: 'NEW',
      },
    });
    aStock = await createAsset({ category: 'LAPTOP', model: `${RUN} Latitude` });

    // aSold is assigned — FR-150 must clear it on decommission.
    const emp = await prisma.query(
      `INSERT INTO workspace_employees (google_id, primary_email, full_name, last_synced_at)
       VALUES ($1, $2, 'Alex Assignee', now()) RETURNING id`,
      [`${RUN}-google`, `${RUN}-alex@example.com`],
    );
    empId = (emp.rows[0] as { id: string }).id;
    await hr.patch(`/assets/${aSold}`).set(XRW).send({ assignedTo: empId }).expect(200);

    // aWrittenOff is Lost/Stolen (FR-156 precondition).
    await hr.patch(`/assets/${aWrittenOff}`).set(XRW).send({ status: 'LOST_STOLEN' }).expect(200);
  });

  afterAll(async () => {
    await prisma.query(
      `UPDATE app_settings SET value = '36'::jsonb WHERE key = 'lifecycle_months'`,
    );
    await prisma.query(
      `UPDATE app_settings SET value = '0.00'::jsonb WHERE key = 'residual_value'`,
    );
    await prisma.query(
      `DELETE FROM attachments WHERE asset_id IN (SELECT id FROM assets WHERE serial_number LIKE $1)`,
      [`${RUN}%`],
    );
    await prisma.query(
      `DELETE FROM decommissions WHERE asset_id IN (SELECT id FROM assets WHERE serial_number LIKE $1)`,
      [`${RUN}%`],
    );
    await prisma.query(`DELETE FROM assets WHERE serial_number LIKE $1`, [`${RUN}%`]);
    await prisma.query(`DELETE FROM workspace_employees WHERE google_id LIKE $1`, [`${RUN}%`]);
    await prisma.query(
      `DELETE FROM audit_log WHERE actor_id IN (SELECT id FROM users WHERE idp_subject LIKE $1)`,
      [`${RUN}%`],
    );
    await prisma.query(`DELETE FROM users WHERE idp_subject LIKE $1`, [`${RUN}%`]);
    await app.close();
  });

  // --- RBAC ------------------------------------------------------------------

  it('View Only cannot decommission (FR-165)', async () => {
    await viewer
      .post(`/assets/${aStock}/decommission`)
      .set(XRW)
      .send({ ...SOLD_BODY, saleDate: monthsAgo(0) })
      .expect(403);
  });

  // --- SOLD happy path (FR-150/152/155) ---------------------------------------

  it('SOLD: freezes book value as of the sale date, sets status, clears assignee', async () => {
    // Purchase −12 mo, sale −3 mo ⇒ 9 elapsed on L=36/R=0: 1200 − 1200×9/36 = 900.00.
    const res = await hr
      .post(`/assets/${aSold}/decommission`)
      .set(XRW)
      .send({ ...SOLD_BODY, saleDate: monthsAgo(3) })
      .expect(201);
    const detail = res.body as DecommissionDetail;
    soldRecordId = detail.id;
    expect(detail.bookValueAtDecommission).toBe('900.00');
    expect(detail.decommissionType).toBe('SOLD');
    expect(detail.decommissionDate).toBe(new Date().toISOString().slice(0, 10));
    expect(detail.buyerName).toBe('Bob Buyer');

    const asset = await hr.get(`/assets/${aSold}`).expect(200);
    const body = asset.body as { status: string; assignedTo: unknown };
    expect(body.status).toBe('DECOMMISSIONED');
    expect(body.assignedTo).toBeNull();

    const audit = await prisma.query(
      `SELECT after FROM audit_log WHERE action = 'asset.decommission' AND entity_id = $1`,
      [aSold],
    );
    expect(audit.rowCount).toBe(1);
    expect((audit.rows[0] as { after: { bookValueAtDecommission: string } }).after).toMatchObject({
      bookValueAtDecommission: '900.00',
      type: 'SOLD',
    });
  });

  it('HR Admin write to a decommissioned asset returns 403 (FR-154, task AC)', async () => {
    const res = await hr
      .patch(`/assets/${aSold}`)
      .set(XRW)
      .send({ model: 'sneaky edit' })
      .expect(403);
    expect((res.body as { type: string }).type).toBe('decommission/read-only');
  });

  it('decommissioning twice is rejected (409)', async () => {
    const res = await hr
      .post(`/assets/${aSold}/decommission`)
      .set(XRW)
      .send({ ...SOLD_BODY, saleDate: monthsAgo(1) })
      .expect(409);
    expect((res.body as { type: string }).type).toBe('decommission/invalid-state');
  });

  // --- AC-12: freeze invariance ------------------------------------------------

  it('frozen book value is unaffected by later settings changes (AC-12)', async () => {
    await prisma.query(
      `UPDATE app_settings SET value = '24'::jsonb WHERE key = 'lifecycle_months'`,
    );
    await prisma.query(
      `UPDATE app_settings SET value = '50.00'::jsonb WHERE key = 'residual_value'`,
    );
    try {
      const res = await hr.get(`/assets/${aSold}/decommission`).expect(200);
      expect((res.body as DecommissionDetail).bookValueAtDecommission).toBe('900.00');
    } finally {
      await prisma.query(
        `UPDATE app_settings SET value = '36'::jsonb WHERE key = 'lifecycle_months'`,
      );
      await prisma.query(
        `UPDATE app_settings SET value = '0.00'::jsonb WHERE key = 'residual_value'`,
      );
    }
  });

  // --- FR-154/155: App Admin corrections ---------------------------------------

  it('non-date corrections never touch the frozen value; the change is audited', async () => {
    const res = await appAdmin
      .patch(`/decommissions/${soldRecordId}`)
      .set(XRW)
      .send({ buyerName: 'Robert Buyer' })
      .expect(200);
    const detail = res.body as DecommissionDetail;
    expect(detail.buyerName).toBe('Robert Buyer');
    expect(detail.bookValueAtDecommission).toBe('900.00');

    const audit = await prisma.query(
      `SELECT after FROM audit_log WHERE action = 'decommission.correct' AND entity_id = $1`,
      [soldRecordId],
    );
    expect(audit.rowCount).toBe(1);
  });

  it('an event-date correction recomputes and re-freezes the book value (FR-155)', async () => {
    // Sale date −6 mo ⇒ 6 elapsed: 1200 − 1200×6/36 = 1000.00.
    const res = await appAdmin
      .patch(`/decommissions/${soldRecordId}`)
      .set(XRW)
      .send({ saleDate: monthsAgo(6) })
      .expect(200);
    expect((res.body as DecommissionDetail).bookValueAtDecommission).toBe('1000.00');
  });

  it('corrections are App Admin-only and stay within the branch (FR-154)', async () => {
    await hr
      .patch(`/decommissions/${soldRecordId}`)
      .set(XRW)
      .send({ buyerName: 'HR Edit' })
      .expect(403);

    const offBranch = await appAdmin
      .patch(`/decommissions/${soldRecordId}`)
      .set(XRW)
      .send({ disposalCompany: 'Wrong Branch Inc' })
      .expect(400);
    expect((offBranch.body as { errors: { field: string }[] }).errors[0].field).toBe(
      'disposalCompany',
    );

    // Nulling every contact channel would violate FR-152 on the merged row.
    await appAdmin
      .patch(`/decommissions/${soldRecordId}`)
      .set(XRW)
      .send({ buyerEmail: null, buyerPhone: null, buyerAddress: null })
      .expect(400);
  });

  // --- DISPOSED (FR-153) ---------------------------------------------------------

  it('DISPOSED: freezes as of the disposal date; branch fields validated', async () => {
    await hr
      .post(`/assets/${aDisposed}/decommission`)
      .set(XRW)
      .send({
        type: 'DISPOSED',
        disposalCompany: 'EcoRecycle',
        disposalDate: monthsAgo(0),
        disposalCost: '0.00', // 0.00 explicitly allowed (FR-153)
        conditionAtDecommission: 'POOR',
        // missing dataDestruction
      })
      .expect(400);

    // Purchase −18 mo, disposal today ⇒ 18 elapsed: 600 − 600×18/36 = 300.00.
    const res = await hr
      .post(`/assets/${aDisposed}/decommission`)
      .set(XRW)
      .send({
        type: 'DISPOSED',
        disposalCompany: 'EcoRecycle',
        disposalDate: monthsAgo(0),
        disposalCost: '0.00',
        dataDestruction: 'DESTROYED_BY_VENDOR',
        conditionAtDecommission: 'POOR',
      })
      .expect(201);
    const detail = res.body as DecommissionDetail;
    expect(detail.bookValueAtDecommission).toBe('300.00');
    expect(detail.disposalCost).toBe('0.00');
  });

  // --- WRITTEN_OFF (FR-156) --------------------------------------------------------

  it('WRITTEN_OFF applies only to Lost/Stolen; SOLD/DISPOSED rejected there (FR-156)', async () => {
    const wrongStatus = await hr
      .post(`/assets/${aStock}/decommission`)
      .set(XRW)
      .send({
        type: 'WRITTEN_OFF',
        writeoffDate: monthsAgo(0),
        writeoffCircumstances: 'not actually lost',
        remoteWipePerformed: true,
      })
      .expect(409);
    expect((wrongStatus.body as { type: string }).type).toBe('decommission/invalid-state');

    await hr
      .post(`/assets/${aWrittenOff}/decommission`)
      .set(XRW)
      .send({ ...SOLD_BODY, saleDate: monthsAgo(0) })
      .expect(409);
  });

  it('WRITTEN_OFF requires circumstances and the remote-wipe flag (FR-156, task AC)', async () => {
    await hr
      .post(`/assets/${aWrittenOff}/decommission`)
      .set(XRW)
      .send({ type: 'WRITTEN_OFF', writeoffDate: monthsAgo(1), remoteWipePerformed: true })
      .expect(400);
    await hr
      .post(`/assets/${aWrittenOff}/decommission`)
      .set(XRW)
      .send({ type: 'WRITTEN_OFF', writeoffDate: monthsAgo(1), writeoffCircumstances: 'Stolen' })
      .expect(400);
  });

  it('WRITTEN_OFF: freezes as of the write-off date (loss = frozen value)', async () => {
    // Purchase −6 mo, write-off −1 mo ⇒ 5 elapsed: 540 − 540×5/36 = 465.00.
    const res = await hr
      .post(`/assets/${aWrittenOff}/decommission`)
      .set(XRW)
      .send({
        type: 'WRITTEN_OFF',
        writeoffDate: monthsAgo(1),
        writeoffCircumstances: 'Stolen from vehicle; police notified.',
        incidentReportRef: 'IR-2026-0142',
        remoteWipePerformed: true,
      })
      .expect(201);
    expect((res.body as DecommissionDetail).bookValueAtDecommission).toBe('465.00');
  });

  // --- branch validation (AC-07) -----------------------------------------------

  it('SOLD without any buyer contact is rejected (AC-07)', async () => {
    const noContact: Record<string, unknown> = { ...SOLD_BODY, saleDate: monthsAgo(0) };
    delete noContact.buyerEmail;
    const res = await hr
      .post(`/assets/${aStock}/decommission`)
      .set(XRW)
      .send(noContact)
      .expect(400);
    expect(JSON.stringify(res.body)).toContain('buyer contact');
  });

  it('unknown fields and off-whitelist enum values are rejected (D§4.2)', async () => {
    await hr
      .post(`/assets/${aStock}/decommission`)
      .set(XRW)
      .send({ ...SOLD_BODY, saleDate: monthsAgo(0), surprise: true })
      .expect(400);
    await hr
      .post(`/assets/${aStock}/decommission`)
      .set(XRW)
      .send({ ...SOLD_BODY, saleDate: monthsAgo(0), partsIncluded: ['KITCHEN_SINK'] })
      .expect(400);
  });

  it('event dates cannot be in the future or precede the purchase date', async () => {
    await hr
      .post(`/assets/${aStock}/decommission`)
      .set(XRW)
      .send({ ...SOLD_BODY, saleDate: daysFromNow(2) })
      .expect(400);
    await hr
      .post(`/assets/${aStock}/decommission`)
      .set(XRW)
      .send({ ...SOLD_BODY, saleDate: monthsAgo(2) }) // aStock purchased −1 mo
      .expect(400);
  });

  // --- reads (NFR-207) -----------------------------------------------------------

  it('GET omits buyer contact for View Only entirely (NFR-207)', async () => {
    const forHr = (await hr.get(`/assets/${aSold}/decommission`).expect(200))
      .body as DecommissionDetail;
    expect(forHr.buyerName).toBe('Robert Buyer');

    const forViewer = (await viewer.get(`/assets/${aSold}/decommission`).expect(200))
      .body as Record<string, unknown>;
    for (const key of ['buyerName', 'buyerEmail', 'buyerPhone', 'buyerAddress']) {
      expect(forViewer).not.toHaveProperty(key);
    }
  });

  it('GET is 404 for an asset without a decommission record', async () => {
    await hr.get(`/assets/${aStock}/decommission`).expect(404);
  });

  // --- attachments (task scope: receipts/certificates) ----------------------------

  it('attachment upload intents with context=DECOMMISSION work on the decommissioned asset', async () => {
    const res = await hr
      .post(`/assets/${aSold}/attachments`)
      .set(XRW)
      .send({
        filename: 'bill-of-sale.pdf',
        contentType: 'application/pdf',
        sizeBytes: 12_345,
        context: 'DECOMMISSION',
      })
      .expect(201);
    const body = res.body as { attachment: { context: string; scanStatus: string } };
    expect(body.attachment.context).toBe('DECOMMISSION');
  });
});
