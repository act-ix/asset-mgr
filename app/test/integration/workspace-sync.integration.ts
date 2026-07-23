/**
 * P8-03 AC (FR-170–172, D§9), fixture-driven per the task row:
 *  - initial sync imports directory users (upsert on google_id)
 *  - a user suspended upstream becomes inactive; a user absent from the
 *    response becomes inactive; their assets are flagged on the dashboard
 *    (FR-171) and assignment is NOT auto-cleared
 *  - re-running the sync is idempotent (advisory lock + upserts)
 *  - the employees typeahead lists only active employees, searches by name
 *    or email, and rejects unknown params (FR-172, D§6.1)
 *  - sync failures record status (consecutiveFailures) for the FR-171
 *    banner and NFR-222 alerting; the next success resets it
 *
 * The DIRECTORY_CLIENT token is overridden with an in-memory fake — the
 * production googleapis client is exercised only against a real tenant.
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
import { DashboardModule } from '../../src/dashboard/dashboard.module';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import {
  DIRECTORY_CLIENT,
  type DirectoryPage,
  type DirectoryUser,
} from '../../src/workspace/directory-client';
import { WorkspaceModule } from '../../src/workspace/workspace.module';
import { WorkspaceSyncService } from '../../src/workspace/workspace-sync.service';
import type { DashboardSummary } from '../../src/dashboard/dashboard-dtos';
import type { EmployeesResponse } from '../../src/workspace/employees.controller';

const RUN = `p803-${Date.now()}`;

/** In-memory Directory fixture: mutate `users` / `fail` between runs. */
class FakeDirectoryClient {
  users: DirectoryUser[] = [];
  fail = false;
  pages = 0;

  listUsers(pageToken?: string): Promise<DirectoryPage> {
    if (this.fail) return Promise.reject(new Error('directory unavailable (fixture)'));
    this.pages += 1;
    // Two pages to exercise pagination: first user alone, rest on page 2.
    if (!pageToken && this.users.length > 1) {
      return Promise.resolve({ users: this.users.slice(0, 1), nextPageToken: 'page2' });
    }
    return Promise.resolve({
      users: pageToken ? this.users.slice(1) : this.users,
    });
  }
}

@Controller('probe')
class LoginProbeController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Post('login/:role')
  async login(@Req() req: Request, @Param('role') role: string): Promise<{ id: string }> {
    const res = await this.prisma.query(
      `INSERT INTO users (email, display_name, idp, idp_subject, role)
       VALUES ($1, 'P8-03 Probe', 'google', $2, $3)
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
    DashboardModule,
    WorkspaceModule,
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
class WorkspaceTestModule {}

type SupertestTarget = Parameters<typeof request>[0];
const XRW = { 'X-Requested-With': 'XMLHttpRequest' };

const fixtureUser = (n: number, overrides: Partial<DirectoryUser> = {}): DirectoryUser => ({
  googleId: `${RUN}-g${n}`,
  primaryEmail: `${RUN}-emp${n}@example.com`,
  fullName: `Employee ${n} ${RUN}`,
  orgUnitPath: '/Engineering',
  suspended: false,
  ...overrides,
});

describe('workspace sync + employees typeahead (P8-03, FR-170–172)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let sync: WorkspaceSyncService;
  let directory: FakeDirectoryClient;
  let hr: TestAgent;
  let viewer: TestAgent;
  let assetId: string;

  const server = (): SupertestTarget => app.getHttpServer() as SupertestTarget;

  const employeeByGoogleId = async (
    googleId: string,
  ): Promise<{ id: string; active: boolean; full_name: string; primary_email: string }> => {
    const res = await prisma.query(
      `SELECT id, active, full_name, primary_email FROM workspace_employees WHERE google_id = $1`,
      [googleId],
    );
    return res.rows[0] as { id: string; active: boolean; full_name: string; primary_email: string };
  };

  beforeAll(async () => {
    directory = new FakeDirectoryClient();
    const moduleRef = await Test.createTestingModule({ imports: [WorkspaceTestModule] })
      .overrideProvider(DIRECTORY_CLIENT)
      .useValue(directory)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    sync = app.get(WorkspaceSyncService);

    hr = request.agent(server());
    await hr.post('/probe/login/HR_ADMIN').set(XRW).expect(201);
    viewer = request.agent(server());
    await viewer.post('/probe/login/VIEW_ONLY').set(XRW).expect(201);

    // An asset that will be assigned to a soon-to-be-suspended employee.
    const m = await prisma.query(
      `SELECT id FROM manufacturers WHERE 'LAPTOP' = ANY(categories) ORDER BY name LIMIT 1`,
    );
    const res = await hr
      .post('/assets')
      .set(XRW)
      .send({
        category: 'LAPTOP',
        manufacturerId: (m.rows[0] as { id: string }).id,
        model: `${RUN} ThinkPad`,
        serialNumber: `${RUN}-sn-1`,
        currentCondition: 'GOOD',
        specs: {},
        purchase: {
          price: '1000.00',
          purchaseDate: '2026-01-15',
          vendor: 'CDW',
          conditionAtPurchase: 'NEW',
        },
        warranty: { warrantyType: 'NONE' },
      })
      .expect(201);
    assetId = (res.body as { id: string }).id;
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

  it('initial sync imports users across pages, upserting on google_id (FR-170)', async () => {
    directory.users = [fixtureUser(1), fixtureUser(2), fixtureUser(3)];
    const result = await sync.sync();
    expect(result).toMatchObject({ upserted: 3, deactivated: 0 });
    expect(directory.pages).toBeGreaterThanOrEqual(2); // pagination exercised

    const emp1 = await employeeByGoogleId(`${RUN}-g1`);
    expect(emp1.active).toBe(true);
    expect(emp1.primary_email).toBe(`${RUN}-emp1@example.com`);
  });

  it('re-running the sync is idempotent', async () => {
    const result = await sync.sync();
    expect(result).toMatchObject({ upserted: 3, deactivated: 0 });
    const count = await prisma.query(
      `SELECT count(*)::int AS n FROM workspace_employees WHERE google_id LIKE $1`,
      [`${RUN}%`],
    );
    expect((count.rows[0] as { n: number }).n).toBe(3);
  });

  it('field changes upstream propagate on the next sync', async () => {
    directory.users = [
      fixtureUser(1, { fullName: `Employee 1 ${RUN} (renamed)`, orgUnitPath: '/Sales' }),
      fixtureUser(2),
      fixtureUser(3),
    ];
    await sync.sync();
    const emp1 = await employeeByGoogleId(`${RUN}-g1`);
    expect(emp1.full_name).toBe(`Employee 1 ${RUN} (renamed)`);
  });

  it('suspended upstream → inactive, assets flagged, assignment kept (FR-171, task AC)', async () => {
    // Assign the asset to employee 2, then suspend them upstream and drop
    // employee 3 from the response entirely.
    const emp2 = await employeeByGoogleId(`${RUN}-g2`);
    await hr.patch(`/assets/${assetId}`).set(XRW).send({ assignedTo: emp2.id }).expect(200);

    directory.users = [
      fixtureUser(1, { fullName: `Employee 1 ${RUN} (renamed)`, orgUnitPath: '/Sales' }),
      fixtureUser(2, { suspended: true }),
      // fixtureUser(3) absent → deactivated (D§9 step 3)
    ];
    const result = await sync.sync();
    expect(result?.deactivated).toBe(1); // absent employee 3
    expect(result?.flaggedAssets).toBeGreaterThanOrEqual(1);

    expect((await employeeByGoogleId(`${RUN}-g2`)).active).toBe(false); // suspended
    expect((await employeeByGoogleId(`${RUN}-g3`)).active).toBe(false); // absent

    // Assignment is NOT auto-cleared (FR-171) …
    const asset = await hr.get(`/assets/${assetId}`).expect(200);
    const assigned = (asset.body as { assignedTo: { id: string } | null }).assignedTo;
    expect(assigned?.id).toBe(emp2.id);

    // … and the dashboard flags the inactive assignee (FR-171).
    const dash = await hr.get('/dashboard/summary').expect(200);
    const summary = dash.body as DashboardSummary;
    const flagged = summary.inactiveAssignees.assets.find((a) => a.id === assetId);
    expect(summary.inactiveAssignees.count).toBeGreaterThanOrEqual(1);
    expect(flagged?.assigneeName).toContain('Employee 2');
  });

  it('typeahead lists only active employees, searchable by name or email (FR-172, task AC)', async () => {
    const all = await hr.get(`/employees?query=${RUN}`).expect(200);
    const items = (all.body as EmployeesResponse).items;
    expect(items.map((i) => i.fullName)).toEqual([`Employee 1 ${RUN} (renamed)`]);

    // Search by email fragment.
    const byEmail = await hr.get(`/employees?query=${RUN}-emp1@`).expect(200);
    expect((byEmail.body as EmployeesResponse).items).toHaveLength(1);

    // Suspended/absent employees are excluded (the dropdown never offers them).
    const gone = await hr.get(`/employees?query=${RUN}-emp2`).expect(200);
    expect((gone.body as EmployeesResponse).items).toHaveLength(0);
  });

  it('assigning an inactive employee is rejected server-side (FR-105/172)', async () => {
    const emp3 = await employeeByGoogleId(`${RUN}-g3`);
    // Unassign first so the patch is a pure assign attempt.
    await hr.patch(`/assets/${assetId}`).set(XRW).send({ assignedTo: null }).expect(200);
    await hr.patch(`/assets/${assetId}`).set(XRW).send({ assignedTo: emp3.id }).expect(400);
  });

  it('employees endpoint: RBAC and param whitelist (FR-165, D§6.1)', async () => {
    await viewer.get(`/employees?query=x`).expect(403);
    await hr.get(`/employees?query=x&surprise=1`).expect(400);
    await hr.get(`/employees?limit=999`).expect(400);
  });

  it('failures record status for the banner and reset on success (FR-171, NFR-222)', async () => {
    directory.fail = true;
    await expect(sync.sync()).rejects.toThrow('directory unavailable');
    await expect(sync.sync()).rejects.toThrow('directory unavailable');
    let status = await sync.status();
    expect(status.consecutiveFailures).toBe(2);
    expect(status.lastError).toContain('directory unavailable');

    directory.fail = false;
    await sync.sync();
    status = await sync.status();
    expect(status.consecutiveFailures).toBe(0);
    expect(status.lastError).toBeNull();
    expect(status.lastSuccessAt).not.toBeNull();
  });
});
