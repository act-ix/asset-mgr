/**
 * P8-09/P8-10 AC (FR-183/184, FR-161, NFR-204/205, D§13a) — first-run setup
 * wizard, guided + automatic flows:
 *  - token gate: invalid and expired tokens rejected (uniform 401), 5/min
 *    rate limit (429), reuse after completion rejected
 *  - setup mode: non-exempt API routes refuse with `setup/incomplete`
 *    while active; auth/setup/health remain reachable; mode exits at
 *    completion
 *  - guided flow completes for each logging option (CloudWatch runs its
 *    real local path; S3/SMB run against a provisioner fixture — live
 *    smoke once credentials are provided, stakeholder decision 2026-07-22)
 *    and each SSO path (google + microsoft configs both accepted)
 *  - provisioners are idempotent: repeated step runs produce the same
 *    passed state (empty vs. pre-provisioned is the AWS live-smoke half)
 *  - completing setup grants App Admin exactly once and invalidates the
 *    token; a second complete is rejected
 *  - automatic mode (P8-10): completes against a fixture account, pauses
 *    at SSO, resumes only on the server-side validation marker; temporary
 *    credentials never echo and become unusable after completion; the
 *    completion report carries the run's generated policy + action log
 *
 * All FIXTURE values are synthetic placeholders, not credentials.
 */
jest.mock('openid-client', () => ({}));

import { Controller, INestApplication, Module, Param, Post, Req } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { getStorageToken } from '@nestjs/throttler';
import type { Request } from 'express';
import request from 'supertest';
import type TestAgent from 'supertest/lib/agent';
import { AuditInterceptor } from '../../src/audit/audit.interceptor';
import { AuthModule } from '../../src/auth/auth.module';
import { CsrfGuard } from '../../src/auth/csrf.guard';
import { Public } from '../../src/auth/roles.decorator';
import { RolesGuard } from '../../src/auth/roles.guard';
import { SessionGuard } from '../../src/auth/session.guard';
import { SessionModule } from '../../src/auth/session.module';
import { ProblemDetailsFilter } from '../../src/common/errors/problem-details.filter';
import { ConfigModule } from '../../src/config/config.module';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SECRET_STORE, type SecretStore } from '../../src/settings/secret-store';
import { LogDestinationProvisioner } from '../../src/settings/log-destination-provisioner';
import { AssetsModule } from '../../src/assets/assets.module';
import { SetupCredentialStore, STS_CLIENT } from '../../src/setup/setup-credentials';
import { SetupModule } from '../../src/setup/setup.module';
import { SetupService } from '../../src/setup/setup.service';
import { SETUP_TOKEN_SECRET_NAME } from '../../src/setup/setup-token.service';

const RUN = `p809-${Date.now()}`;
const TOKEN = `${RUN}-fixture-setup-token-material-0123456789abcdef`;

@Controller('auth')
class LoginProbeController {
  constructor(private readonly prisma: PrismaService) {}

  /** Simulates the in-wizard OIDC sign-in (FR-161 default: VIEW_ONLY). */
  @Public()
  @Post('probe-login/:role')
  async login(@Req() req: Request, @Param('role') role: string): Promise<{ id: string }> {
    const res = await this.prisma.query(
      `INSERT INTO users (email, display_name, idp, idp_subject, role)
       VALUES ($1, 'P8-09 Probe', 'google', $2, $3)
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
  imports: [ConfigModule, PrismaModule, SessionModule, AuthModule, AssetsModule, SetupModule],
  controllers: [LoginProbeController],
  providers: [
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_GUARD, useClass: SessionGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_FILTER, useClass: ProblemDetailsFilter },
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
  ],
})
class SetupTestModule {}

type SupertestTarget = Parameters<typeof request>[0];
const XRW = { 'X-Requested-With': 'XMLHttpRequest' };
const SETTINGS_KEYS = [
  'setup_state',
  'idp_config',
  'logging_config',
  'database_config',
  'object_storage_config',
  'idp_validation',
];

/** Fixture STS seam (P8-10): synthetic material, never a real credential. */
const STS_FIXTURE = {
  accessKeyId: 'ASIAFIXTURE0000000000',
  secretAccessKey: `${RUN}-fixture-sts-secret-material`,
  sessionToken: `${RUN}-fixture-sts-session-token`,
};

const GOOGLE_IDP = {
  clientId: `${RUN}.apps.googleusercontent.com`,
  clientSecret: `${RUN}-fixture-google-material`,
  enabled: true,
};
const MICROSOFT_IDP = {
  tenantId: '00000000-1111-2222-3333-444444444444',
  clientId: '55555555-6666-7777-8888-999999999999',
  clientSecret: `${RUN}-fixture-ms-material`,
  enabled: true,
};

// Matches the docker-compose Postgres the integration suite runs against.
const DB_CONFIG = {
  host: 'localhost',
  port: 5432,
  database: 'assetmgr',
  username: 'app',
  password: 'app', // docker-compose local-only credential
  sslMode: 'disable' as const,
};

describe('First-run setup wizard — guided flow (P8-09, FR-183)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let secrets: SecretStore;
  let provisioner: LogDestinationProvisioner;
  let saved: Map<string, unknown>;

  const server = (): SupertestTarget => app.getHttpServer() as SupertestTarget;

  const putToken = async (issuedAt = new Date()): Promise<void> => {
    await secrets.put(
      SETUP_TOKEN_SECRET_NAME,
      JSON.stringify({ token: TOKEN, issuedAt: issuedAt.toISOString() }),
    );
  };

  const enterSetup = async (): Promise<TestAgent> => {
    const agent = request.agent(server());
    await agent.post('/api/v1/setup/session').set(XRW).send({ token: TOKEN }).expect(200);
    return agent;
  };

  /** Puts the app into fresh-deployment setup mode: an incomplete
   *  setup_state row (FR-183 #1's second disjunct). */
  const startSetupRun = async (): Promise<void> => {
    await prisma.query(
      `INSERT INTO app_settings (key, value, updated_at)
       VALUES ('setup_state', $1::jsonb, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [JSON.stringify({ mode: null, steps: {}, boundUserId: null, completedAt: null })],
    );
  };

  const setupState = async (): Promise<{
    steps: Record<string, { status: string }>;
    boundUserId: string | null;
    completedAt: string | null;
  } | null> => {
    const res = await prisma.query(`SELECT value FROM app_settings WHERE key = 'setup_state'`);
    return res.rowCount ? (res.rows[0] as { value: never }).value : null;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [SetupTestModule] })
      .overrideProvider(STS_CLIENT)
      .useValue({
        assumeRole: (_roleArn: string, durationSeconds: number) =>
          Promise.resolve({ ...STS_FIXTURE, expiresAt: Date.now() + durationSeconds * 1000 }),
      })
      .compile();
    app = moduleRef.createNestApplication();
    // Same prefix as production (main.ts) — the setup-mode guard's /api/
    // path matching and exemptions are exercised for real.
    app.setGlobalPrefix('api/v1', { exclude: ['healthz', 'readyz'] });
    await app.init();
    prisma = app.get(PrismaService);
    secrets = app.get<SecretStore>(SECRET_STORE);
    provisioner = app.get(LogDestinationProvisioner);

    saved = new Map();
    for (const key of SETTINGS_KEYS) {
      const res = await prisma.query(`SELECT value FROM app_settings WHERE key = $1`, [key]);
      saved.set(key, res.rowCount ? (res.rows[0] as { value: unknown }).value : undefined);
    }
    await putToken();
  });

  afterAll(async () => {
    for (const key of SETTINGS_KEYS) {
      const value = saved.get(key);
      if (value === undefined) {
        await prisma.query(`DELETE FROM app_settings WHERE key = $1`, [key]);
      } else {
        await prisma.query(
          `INSERT INTO app_settings (key, value, updated_at) VALUES ($1, $2::jsonb, now())
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
          [key, JSON.stringify(value)],
        );
      }
    }
    await prisma.query(
      `DELETE FROM audit_log WHERE action LIKE 'setup.%' OR actor_id IN
        (SELECT id FROM users WHERE idp_subject LIKE $1)`,
      [`${RUN}%`],
    );
    await prisma.query(`DELETE FROM users WHERE idp_subject LIKE $1`, [`${RUN}%`]);
    await app.close();
  });

  describe('token gate (FR-183 #2)', () => {
    it('rejects an invalid token with a uniform 401', async () => {
      const res = await request(server())
        .post('/api/v1/setup/session')
        .set(XRW)
        .send({ token: 'wrong-token-material' })
        .expect(401);
      expect((res.body as { type: string }).type).toContain('setup/token-invalid');
    });

    it('rejects an expired token (72 h TTL)', async () => {
      await putToken(new Date(Date.now() - 73 * 60 * 60 * 1000));
      const res = await request(server())
        .post('/api/v1/setup/session')
        .set(XRW)
        .send({ token: TOKEN })
        .expect(401);
      expect((res.body as { type: string }).type).toContain('setup/token-invalid');
      await putToken(); // restore a fresh token
    });

    it('rejects wizard endpoints without a setup session', async () => {
      await request(server()).get('/api/v1/setup/state').expect(401);
      await request(server())
        .post('/api/v1/setup/steps/environment-check/run')
        .set(XRW)
        .expect(401);
    });
  });

  describe('setup mode enforcement (FR-183 #1)', () => {
    it('refuses non-exempt API routes while setup mode is active, and reports the flag', async () => {
      await startSetupRun();
      try {
        const status = await request(server()).get('/api/v1/setup/status').expect(200);
        expect(status.body).toEqual({ setupMode: true });

        const agent = await enterSetup();
        // Even an authenticated user is refused on non-exempt API routes
        // with setup/incomplete (503); the setup API itself stays reachable.
        await agent.post('/api/v1/auth/probe-login/VIEW_ONLY').set(XRW).expect(201);
        const blocked = await agent.get('/api/v1/assets').expect(503);
        expect((blocked.body as { type: string }).type).toContain('setup/incomplete');
        await agent.get('/api/v1/setup/state').expect(200);
      } finally {
        await prisma.query(`DELETE FROM app_settings WHERE key = 'setup_state'`);
      }
    });
  });

  describe('guided flow (FR-183 #3, FR-184 #3)', () => {
    let agent: TestAgent;

    beforeAll(async () => {
      await putToken();
      await startSetupRun();
      agent = await enterSetup();
    });

    it('records the mode choice (Let’s Get Started)', async () => {
      const res = await agent
        .put('/api/v1/setup/mode')
        .set(XRW)
        .send({ mode: 'GUIDED' })
        .expect(200);
      const body = res.body as { mode: string; steps: Record<string, { status: string }> };
      expect(body.mode).toBe('GUIDED');
      expect(body.steps['lets-get-started'].status).toBe('passed');
    });

    it('environment check passes locally (DB reachable, AWS checks skipped)', async () => {
      const res = await agent
        .post('/api/v1/setup/steps/environment-check/run')
        .set(XRW)
        .expect(200);
      const body = res.body as {
        steps: Record<string, { status: string }>;
        prerequisites: { id: string; status: string }[];
      };
      expect(body.steps['environment-check'].status).toBe('passed');
      const db = body.prerequisites.find((c) => c.id === 'database');
      expect(db?.status).toBe('ok');
    });

    it('database step: probe + schema verify pass against the live local Postgres', async () => {
      const res = await agent
        .post('/api/v1/setup/steps/database')
        .set(XRW)
        .send(DB_CONFIG)
        .expect(200);
      const body = res.body as {
        steps: Record<string, { status: string; output?: string }>;
        migrations: { current: boolean };
      };
      expect(body.steps.database.status).toBe('passed');
      expect(body.migrations.current).toBe(true);
      // Completing the database step persists state in the DB (D§13a).
      expect((await setupState())?.steps.database.status).toBe('passed');
    });

    it('database step fails cleanly with wrong credentials', async () => {
      const res = await agent
        .post('/api/v1/setup/steps/database')
        .set(XRW)
        .send({ ...DB_CONFIG, password: 'wrong-password-material' })
        .expect(200);
      const body = res.body as { steps: Record<string, { status: string; output?: string }> };
      expect(body.steps.database.status).toBe('failed');
      expect(body.steps.database.output).toContain('authentication failed');
      // Re-run with good credentials: idempotent recovery.
      const again = await agent
        .post('/api/v1/setup/steps/database')
        .set(XRW)
        .send(DB_CONFIG)
        .expect(200);
      expect(
        (again.body as { steps: Record<string, { status: string }> }).steps.database.status,
      ).toBe('passed');
    });

    it('object-storage step records the bucket (local skip path) and re-runs idempotently', async () => {
      for (let i = 0; i < 2; i++) {
        const res = await agent
          .post('/api/v1/setup/steps/object-storage')
          .set(XRW)
          .send({ mode: 'EXISTING', bucket: `${RUN}-assets`, region: 'us-east-1' })
          .expect(200);
        expect(
          (res.body as { steps: Record<string, { status: string }> }).steps['object-storage']
            .status,
        ).toBe('passed');
      }
      const cfg = await prisma.query(
        `SELECT value FROM app_settings WHERE key = 'object_storage_config'`,
      );
      expect((cfg.rows[0] as { value: { bucket: string } }).value.bucket).toBe(`${RUN}-assets`);
    });

    it('logging step passes for each destination option (CloudWatch real-local; S3/SMB via provisioner fixture)', async () => {
      // CloudWatch: the real local path (verify-or-create skipped outside AWS).
      const cw = await agent
        .post('/api/v1/setup/steps/logging')
        .set(XRW)
        .send({ destination: 'CLOUDWATCH', retentionDays: 90 })
        .expect(200);
      expect((cw.body as { steps: Record<string, { status: string }> }).steps.logging.status).toBe(
        'passed',
      );

      // S3 and SMB: provisioning fixtures (live smoke once credentials exist).
      const spy = jest
        .spyOn(provisioner, 'provision')
        .mockResolvedValue({ ok: true, message: 'fixture: folder structure created' });
      try {
        const s3 = await agent
          .post('/api/v1/setup/steps/logging')
          .set(XRW)
          .send({
            destination: 'S3',
            retentionDays: 90,
            s3: {
              bucket: `${RUN}-logs`,
              region: 'us-east-1',
              prefix: 'asset-mgr/logs',
              credentialSource: 'TASK_ROLE',
            },
          })
          .expect(200);
        expect(
          (s3.body as { steps: Record<string, { status: string }> }).steps.logging.status,
        ).toBe('passed');

        const smb = await agent
          .post('/api/v1/setup/steps/logging')
          .set(XRW)
          .send({
            destination: 'SMB',
            retentionDays: 90,
            smb: {
              host: 'files.example.test',
              share: 'logs',
              basePath: 'asset-mgr\\logs',
              username: 'svc-logs',
              password: `${RUN}-fixture-smb-material`,
            },
          })
          .expect(200);
        expect(
          (smb.body as { steps: Record<string, { status: string }> }).steps.logging.status,
        ).toBe('passed');
      } finally {
        spy.mockRestore();
      }

      // The log path is REQUIRED for external destinations (stakeholder CR
      // 2026-07-23): S3 without a key prefix is rejected at validation.
      await agent
        .post('/api/v1/setup/steps/logging')
        .set(XRW)
        .send({
          destination: 'S3',
          retentionDays: 90,
          s3: { bucket: `${RUN}-logs`, region: 'us-east-1', credentialSource: 'TASK_ROLE' },
        })
        .expect(400);

      // Leave CloudWatch configured for the remainder of the flow.
      await agent
        .post('/api/v1/setup/steps/logging')
        .set(XRW)
        .send({ destination: 'CLOUDWATCH', retentionDays: 90 })
        .expect(200);
    });

    it('SSO step accepts both provider configs and stays in_progress until bind (FR-183 #2)', async () => {
      const google = await agent
        .post('/api/v1/setup/steps/sso/google')
        .set(XRW)
        .send(GOOGLE_IDP)
        .expect(200);
      expect((google.body as { steps: Record<string, { status: string }> }).steps.sso.status).toBe(
        'in_progress',
      );

      const microsoft = await agent
        .post('/api/v1/setup/steps/sso/microsoft')
        .set(XRW)
        .send(MICROSOFT_IDP)
        .expect(200);
      const body = microsoft.body as { steps: Record<string, { status: string }> };
      expect(body.steps.sso.status).toBe('in_progress');

      // Config responses never carry the secret material.
      expect(JSON.stringify(microsoft.body)).not.toContain('fixture-ms-material');
    });

    it('completion is refused before the admin account is bound', async () => {
      const res = await agent.post('/api/v1/setup/complete').set(XRW).expect(409);
      expect((res.body as { type: string }).type).toContain('setup/step-invalid');
    });

    it('bind after the in-wizard sign-in passes the SSO step', async () => {
      await agent.post('/api/v1/auth/probe-login/VIEW_ONLY').set(XRW).expect(201);
      const res = await agent.post('/api/v1/setup/bind').set(XRW).expect(200);
      const body = res.body as { steps: Record<string, { status: string }>; boundUserId: string };
      expect(body.steps.sso.status).toBe('passed');
      expect(body.boundUserId).toBeTruthy();
    });

    it('completing grants App Admin exactly once, invalidates the token, exits setup mode (FR-161 exception)', async () => {
      const res = await agent.post('/api/v1/setup/complete').set(XRW).expect(200);
      const body = res.body as { completedAt: string | null };
      expect(body.completedAt).toBeTruthy();

      // The bound user is now APP_ADMIN — granted exactly once.
      const user = await prisma.query(`SELECT role FROM users WHERE idp_subject = $1`, [
        `${RUN}-VIEW_ONLY`,
      ]);
      expect((user.rows[0] as { role: string }).role).toBe('APP_ADMIN');
      const grants = await prisma.query(
        `SELECT count(*)::int AS n FROM audit_log WHERE action = 'setup.completed.admin_granted'`,
      );
      expect((grants.rows[0] as { n: number }).n).toBe(1);

      // Setup mode exited; a second complete and token reuse are rejected.
      const status = await request(server()).get('/api/v1/setup/status').expect(200);
      expect(status.body).toEqual({ setupMode: false });
      await agent.post('/api/v1/setup/complete').set(XRW).expect(409);
      const reuse = await request(server())
        .post('/api/v1/setup/session')
        .set(XRW)
        .send({ token: TOKEN })
        .expect(409);
      expect((reuse.body as { type: string }).type).toContain('setup/already-complete');
    });
  });
  describe('automatic mode (P8-10, FR-183 #7/#8, NFR-204/205)', () => {
    let agent: TestAgent;
    let credStore: SetupCredentialStore;

    beforeAll(async () => {
      await startSetupRun();
      await putToken();
      await prisma.query(`DELETE FROM app_settings WHERE key = 'idp_validation'`);
      // The 5-second setup-mode cache may still hold the guided flow's
      // completed verdict; drop it so the guard sees the fresh run.
      app.get(SetupService).invalidateModeCache();
      // The guided suite already spent most of the shared 5/min token-gate
      // budget; reset the throttler window so this block's single (valid)
      // entry isn't starved. The rate limit itself is tested last.
      app.get<{ storage: Map<string, unknown> }>(getStorageToken()).storage.clear();
      credStore = app.get(SetupCredentialStore);
      agent = await enterSetup();
    });

    it('accepts a role ARN through the STS seam and returns metadata only (NFR-204)', async () => {
      const res = await agent
        .post('/api/v1/setup/credentials')
        .set(XRW)
        .send({ roleArn: 'arn:aws:iam::123456789012:role/asset-mgr-setup' })
        .expect(200);
      const body = res.body as { configured: boolean; source: string; expiresAt: string };
      expect(body.configured).toBe(true);
      expect(body.source).toBe('ASSUMED_ROLE');
      expect(Date.parse(body.expiresAt)).toBeGreaterThan(Date.now());
      // The credential values never appear in any response.
      expect(JSON.stringify(res.body)).not.toContain('fixture-sts');

      const state = await agent.get('/api/v1/setup/state').expect(200);
      const desc = state.body as { credentialsConfigured: boolean };
      expect(desc.credentialsConfigured).toBe(true);
      expect(JSON.stringify(state.body)).not.toContain('fixture-sts');

      // And never the audit log (metadata-only audit row).
      const audit = await prisma.query(
        `SELECT after FROM audit_log WHERE action = 'setup.credentials.configured'
         ORDER BY occurred_at DESC LIMIT 1`,
      );
      expect(JSON.stringify(audit.rows[0])).not.toContain('fixture-sts');
    });

    it('runs the orchestrator through the automatable steps and pauses at SSO', async () => {
      // The orchestrator refuses without the mode choice.
      await agent.post('/api/v1/setup/run-automatic').set(XRW).expect(409);
      await agent.put('/api/v1/setup/mode').set(XRW).send({ mode: 'AUTOMATIC' }).expect(200);

      const res = await agent.post('/api/v1/setup/run-automatic').set(XRW).expect(200);
      const body = res.body as {
        steps: Record<string, { status: string; actor: string } | undefined>;
        automaticState: string | null;
      };
      for (const step of ['environment-check', 'database', 'object-storage', 'logging']) {
        expect(body.steps[step]?.status).toBe('passed');
        expect(body.steps[step]?.actor).toBe('installer');
      }
      expect(body.steps.sso).toBeUndefined();
      expect(body.automaticState).toBe('waiting_for_sso');

      // Still in setup mode while paused: non-exempt API refuses.
      await agent.post('/api/v1/auth/probe-login/VIEW_ONLY').set(XRW).expect(201);
      const blocked = await agent.get('/api/v1/assets').expect(503);
      expect((blocked.body as { type: string }).type).toContain('setup/incomplete');
    });

    it('resumes only on the server-side validation marker, not the client’s word', async () => {
      // No marker yet: the client claiming success is not enough.
      const refused = await agent.post('/api/v1/setup/resume-automatic').set(XRW).expect(409);
      expect((refused.body as { detail?: string }).detail).toContain('Validate sign-in');

      // Configure a provider, then simulate the OIDC callback's validation
      // marker (the popup round-trip writes this row — oidc.service.ts).
      await agent.post('/api/v1/setup/steps/sso/google').set(XRW).send(GOOGLE_IDP).expect(200);
      await prisma.query(
        `INSERT INTO app_settings (key, value, updated_at) VALUES ('idp_validation', $1::jsonb, now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
        [JSON.stringify({ idp: 'google', validatedAt: new Date().toISOString() })],
      );

      const res = await agent.post('/api/v1/setup/resume-automatic').set(XRW).expect(200);
      expect((res.body as { automaticState: string | null }).automaticState).toBe('resumed');
    });

    it('bind self-completes the run; temporary credentials become unusable (NFR-205)', async () => {
      expect(credStore.size).toBeGreaterThan(0);

      const res = await agent.post('/api/v1/setup/bind').set(XRW).expect(200);
      const body = res.body as {
        completedAt: string | null;
        steps: Record<string, { status: string; actor: string } | undefined>;
      };
      // The installer finished the run on its own: deferrables skipped,
      // setup completed, without a separate /complete call.
      expect(body.completedAt).toBeTruthy();
      for (const step of ['workspace', 'email', 'ai']) {
        expect(body.steps[step]?.status).toBe('skipped');
        expect(body.steps[step]?.actor).toBe('installer');
      }

      const user = await prisma.query(`SELECT role FROM users WHERE idp_subject = $1`, [
        `${RUN}-VIEW_ONLY`,
      ]);
      expect((user.rows[0] as { role: string }).role).toBe('APP_ADMIN');

      // Temporary credentials are discarded at completion.
      expect(credStore.size).toBe(0);

      const status = await request(server()).get('/api/v1/setup/status').expect(200);
      expect(status.body).toEqual({ setupMode: false });
    });

    it('serves the completion report (run-scoped policy) and the action log (FR-183 #8)', async () => {
      const res = await agent.get('/api/v1/setup/completion-report').expect(200);
      const body = res.body as {
        completedAt: string;
        steps: Array<{ step: string; actor: string; status: string }>;
        verification: Array<{ check: string; ok: boolean }>;
        policy: { Statement: Array<{ Resource: string[] | string }> };
        revocation: string[];
      };
      expect(body.completedAt).toBeTruthy();
      expect(body.steps.find((s) => s.step === 'database')?.actor).toBe('installer');
      expect(body.steps.find((s) => s.step === 'sso')?.actor).toBe('administrator');
      expect(body.verification.every((v) => v.ok)).toBe(true);
      expect(body.revocation.length).toBeGreaterThan(0);

      // Policy ARNs are the run's own or explicit REPLACE markers — nothing
      // foreign. `*` resources are the template's non-scopable API
      // statements (D§16); the template-parity half is unit-tested.
      const arns = body.policy.Statement.flatMap((s) =>
        Array.isArray(s.Resource) ? s.Resource : [s.Resource],
      );
      expect(arns.length).toBeGreaterThan(0);
      for (const arn of arns) {
        expect(
          arn === '*' ||
            arn.includes('REPLACE_WITH_') ||
            arn.startsWith('arn:aws:s3:::') ||
            arn.startsWith('arn:aws:logs:') ||
            arn.startsWith('arn:aws:secretsmanager:'),
        ).toBe(true);
      }
      // The bucket recorded by this run's object-storage step is present.
      expect(arns.some((a) => a.startsWith('arn:aws:s3:::'))).toBe(true);
      expect(JSON.stringify(body)).not.toContain('fixture-sts');

      const log = await agent.get('/api/v1/setup/action-log').expect(200);
      expect(log.headers['content-type']).toContain('application/x-ndjson');
      const lines = log.text.trim().split('\n');
      expect(lines.length).toBeGreaterThan(3);
      expect(lines.some((l) => l.includes('setup.automatic.paused_sso'))).toBe(true);
      expect(lines.some((l) => l.includes('setup.completed'))).toBe(true);
      expect(log.text).not.toContain('fixture-sts');
    });
  });

  // Runs last: exhausting the 5/min budget would starve every earlier
  // /setup/session call in this suite (shared per-IP throttler bucket).
  describe('token-attempt rate limit (D§13a)', () => {
    it('throttles after 5 attempts per minute', async () => {
      const agent = request.agent(server());
      let saw429 = false;
      for (let i = 0; i < 8; i++) {
        const res = await agent
          .post('/api/v1/setup/session')
          .set(XRW)
          .send({ token: `nope-${i}` });
        if (res.status === 429) saw429 = true;
      }
      expect(saw429).toBe(true);
    });
  });
});
