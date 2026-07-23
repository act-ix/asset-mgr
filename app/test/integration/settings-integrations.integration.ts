/**
 * P8-04 AC (FR-180/181/182, D§13):
 *  - a saved key/secret is never returned by any API — reads expose only
 *    { configured, lastFour, updatedAt } (deep-scanned across responses)
 *  - the audit row for a secret change reads "changed" only, never a value
 *  - disabling the last enabled identity provider is rejected (409); a
 *    disabled provider behaves as not-configured at login
 *  - an unreachable SMB host fails "Test connection" cleanly ({ ok: false },
 *    no raw error, no stack)
 *  - database "Test connection" works against the live local Postgres and
 *    fails cleanly with wrong credentials
 *  - all endpoints are App Admin-only; unknown fields are rejected (.strict())
 *
 * AI probes and the AWS-backed CloudWatch/S3 provisioning paths are covered
 * to their local boundary (no-key result, local skip messages) — live probes
 * run against real providers once credentials are supplied (stakeholder
 * decision 2026-07-22: fixtures for ACs + live smoke tests later).
 *
 * All FIXTURE values below are synthetic test placeholders, not credentials.
 */
// openid-client v6 is ESM-only (same treatment as the auth unit specs). The
// IdP tests here exercise config/enable-disable semantics, which never reach
// discovery — a disabled provider short-circuits to idp-not-configured.
jest.mock('openid-client', () => ({}));

import { Controller, INestApplication, Module, Param, Post, Req } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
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
import { ConfigService } from '../../src/config/config.service';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SettingsModule } from '../../src/settings/settings.module';
import type { IntegrationsResponse } from '../../src/settings/settings-dtos';
import {
  DIRECTORY_CLIENT,
  type DirectoryPage,
  type DirectoryUser,
} from '../../src/workspace/directory-client';

const RUN = `p804-${Date.now()}`;

// Distinctive synthetic placeholders (NOT real credentials, no real key
// formats) — the deep-scan asserts these strings never appear in any API
// response after being saved.
const FIXTURE = {
  aiKey: `${RUN}-fixture-ai-key-material`,
  dbPassword: `${RUN}-fixture-db-pass-material`,
  oidcSecret: `${RUN}-fixture-oidc-material`,
  saKeyPrivate: `${RUN}-fixture-sa-material`,
};

class FakeDirectoryClient {
  users: DirectoryUser[] = [
    {
      googleId: `${RUN}-g1`,
      primaryEmail: `${RUN}-emp1@example.com`,
      fullName: `Employee One ${RUN}`,
      orgUnitPath: '/Eng',
      suspended: false,
    },
  ];

  listUsers(): Promise<DirectoryPage> {
    return Promise.resolve({ users: this.users });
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
       VALUES ($1, 'P8-04 Probe', 'google', $2, $3)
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
  imports: [ConfigModule, PrismaModule, SessionModule, AuthModule, SettingsModule],
  controllers: [LoginProbeController],
  providers: [
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_GUARD, useClass: SessionGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_FILTER, useClass: ProblemDetailsFilter },
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
  ],
})
class SettingsTestModule {}

type SupertestTarget = Parameters<typeof request>[0];
const XRW = { 'X-Requested-With': 'XMLHttpRequest' };

const SETTINGS_KEYS = ['database_config', 'workspace_config', 'idp_config', 'logging_config'];

describe('System Settings — integrations (P8-04, FR-180/181/182)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let config: ConfigService;
  let admin: TestAgent;
  let hr: TestAgent;
  let viewer: TestAgent;
  let saved: Map<string, unknown>;

  const server = (): SupertestTarget => app.getHttpServer() as SupertestTarget;
  const login = async (role: string): Promise<TestAgent> => {
    const agent = request.agent(server());
    await agent.post(`/probe/login/${role}`).set(XRW).expect(201);
    return agent;
  };

  /** The AC's "never returned by any API": no fixture secret value may
   *  appear anywhere in the given response body. */
  const expectNoSecrets = (body: unknown): void => {
    const text = JSON.stringify(body);
    for (const value of Object.values(FIXTURE)) {
      expect(text).not.toContain(value);
    }
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [SettingsTestModule] })
      .overrideProvider(DIRECTORY_CLIENT)
      .useValue(new FakeDirectoryClient())
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    config = app.get(ConfigService);

    // Snapshot settings this suite writes, restored in afterAll.
    saved = new Map();
    for (const key of SETTINGS_KEYS) {
      const res = await prisma.query(`SELECT value FROM app_settings WHERE key = $1`, [key]);
      saved.set(key, res.rowCount ? (res.rows[0] as { value: unknown }).value : undefined);
    }

    admin = await login('APP_ADMIN');
    hr = await login('HR_ADMIN');
    viewer = await login('VIEW_ONLY');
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
    await prisma.query(`DELETE FROM workspace_employees WHERE google_id LIKE $1`, [`${RUN}%`]);
    await prisma.query(
      `DELETE FROM audit_log WHERE actor_id IN (SELECT id FROM users WHERE idp_subject LIKE $1)`,
      [`${RUN}%`],
    );
    await prisma.query(`DELETE FROM users WHERE idp_subject LIKE $1`, [`${RUN}%`]);
    await app.close();
  });

  it('is App Admin-only (FR-165): HR and View Only get 403', async () => {
    await viewer.get('/settings/integrations').expect(403);
    await hr.get('/settings/integrations').expect(403);
    await hr.put('/settings/ai/openai').set(XRW).send({ apiKey: FIXTURE.aiKey }).expect(403);
    await admin.get('/settings/integrations').expect(200);
  });

  it('AI key: write-only save returns masked metadata; the value never comes back (P8-04 AC)', async () => {
    const put = await admin
      .put('/settings/ai/openai')
      .set(XRW)
      .send({ apiKey: FIXTURE.aiKey })
      .expect(200);
    expect(put.body).toEqual({
      configured: true,
      lastFour: FIXTURE.aiKey.slice(-4),
      updatedAt: expect.any(String) as string,
    });
    expectNoSecrets(put.body);

    const get = await admin.get('/settings/integrations').expect(200);
    const body = get.body as IntegrationsResponse;
    expect(body.ai.openai.configured).toBe(true);
    expect(body.ai.openai.lastFour).toBe(FIXTURE.aiKey.slice(-4));
    expect(body.ai.anthropic.configured).toBe(false);
    expectNoSecrets(get.body);
  });

  it('the audit row for a secret change reads "changed" — never a value (FR-181, P8-04 AC)', async () => {
    const res = await prisma.query(
      `SELECT before, after FROM audit_log
       WHERE action = 'settings.ai_key_update' ORDER BY occurred_at DESC LIMIT 1`,
    );
    expect(res.rowCount).toBe(1);
    const row = res.rows[0] as { before: unknown; after: { provider: string; changed: string[] } };
    expect(row.after.changed).toEqual(['apiKey']);
    expect(JSON.stringify(row)).not.toContain(FIXTURE.aiKey);
  });

  it('unknown fields are rejected on every settings write (.strict(), D§4.2)', async () => {
    await admin
      .put('/settings/ai/openai')
      .set(XRW)
      .send({ apiKey: FIXTURE.aiKey, extra: 'nope' })
      .expect(400);
    await admin.put('/settings/ai/other-llm').set(XRW).send({ apiKey: FIXTURE.aiKey }).expect(404);
  });

  it('AI test action without a stored or candidate key fails cleanly', async () => {
    const res = await admin.post('/settings/ai/anthropic/test').set(XRW).send({}).expect(200);
    expect(res.body).toEqual({ ok: false, message: 'no API key saved or provided' });
  });

  it('database settings: password write-only; test connects to the live local Postgres (FR-180 #2)', async () => {
    const url = new URL(config.databaseUrl);
    const fields = {
      host: url.hostname,
      port: Number(url.port || 5432),
      database: url.pathname.slice(1),
      username: url.username,
      sslMode: 'disable',
      poolSize: 5,
    };

    const put = await admin
      .put('/settings/database')
      .set(XRW)
      .send({ ...fields, password: FIXTURE.dbPassword })
      .expect(200);
    const section = put.body as { host: string; password: { configured: boolean } };
    expect(section.host).toBe(fields.host);
    expect(section.password.configured).toBe(true);
    expectNoSecrets(put.body);

    // Candidate values with the REAL local password → ok.
    const good = await admin
      .post('/settings/database/test')
      .set(XRW)
      .send({ ...fields, password: url.password })
      .expect(200);
    expect(good.body).toEqual({ ok: true, message: 'connected successfully' });

    // Wrong password → clean failure, no raw error.
    const bad = await admin
      .post('/settings/database/test')
      .set(XRW)
      .send({ ...fields, password: 'definitely-wrong-fixture-pass' })
      .expect(200);
    const badBody = bad.body as { ok: boolean; message: string };
    expect(badBody.ok).toBe(false);
    expect(badBody.message).not.toMatch(/at |Error:|stack/i);
  });

  it('workspace config: SA key upload is write-only and validated; sync now runs (FR-180 #3)', async () => {
    await admin
      .put('/settings/workspace')
      .set(XRW)
      .send({
        domain: 'example.com',
        delegatedAdmin: 'admin@example.com',
        syncHourUtc: 2,
        serviceAccountKey: 'not-json',
      })
      .expect(422);

    const saKey = JSON.stringify({
      type: 'service_account',
      client_email: `svc@${RUN}.iam.gserviceaccount.com`,
      private_key: FIXTURE.saKeyPrivate,
    });
    const put = await admin
      .put('/settings/workspace')
      .set(XRW)
      .send({
        domain: 'example.com',
        delegatedAdmin: 'admin@example.com',
        syncHourUtc: 2,
        serviceAccountKey: saKey,
      })
      .expect(200);
    const section = put.body as {
      domain: string;
      syncHourUtc: number;
      serviceAccountKey: { configured: boolean };
    };
    expect(section.domain).toBe('example.com');
    expect(section.syncHourUtc).toBe(2);
    expect(section.serviceAccountKey.configured).toBe(true);
    expectNoSecrets(put.body);

    // "Sync now" runs the advisory-locked sync against the fixture client.
    const sync = await admin.post('/settings/workspace/sync').set(XRW).expect(200);
    expect(sync.body).toEqual({
      started: true,
      result: {
        upserted: 1,
        deactivated: expect.any(Number) as number,
        flaggedAssets: expect.any(Number) as number,
      },
    });
    await viewer.post('/settings/workspace/sync').set(XRW).expect(403);
  });

  it('IdPs: disabling the last enabled provider is rejected with 409 (P8-04 AC, FR-180 #6)', async () => {
    // Establish google as the only configured+enabled provider.
    await admin
      .put('/settings/idps/google')
      .set(XRW)
      .send({
        enabled: true,
        clientId: `${RUN}-google-client`,
        hd: 'example.com',
        clientSecret: FIXTURE.oidcSecret,
      })
      .expect(200);

    // Disabling it would leave nothing → rejected.
    const rejected = await admin
      .put('/settings/idps/google')
      .set(XRW)
      .send({ enabled: false, clientId: `${RUN}-google-client`, hd: 'example.com' })
      .expect(409);
    expect((rejected.body as { type: string }).type).toBe('settings/last-idp-enabled');

    // Configure + enable microsoft, then disabling google is allowed.
    await admin
      .put('/settings/idps/microsoft')
      .set(XRW)
      .send({
        enabled: true,
        clientId: `${RUN}-ms-client`,
        tenantId: `${RUN}-tenant`,
        clientSecret: FIXTURE.oidcSecret,
      })
      .expect(200);
    const after = await admin
      .put('/settings/idps/google')
      .set(XRW)
      .send({ enabled: false, clientId: `${RUN}-google-client`, hd: 'example.com' })
      .expect(200);
    const idps = after.body as IntegrationsResponse['idps'];
    expect(idps.google.enabled).toBe(false);
    expect(idps.microsoft.enabled).toBe(true);
    expect(idps.microsoft.clientSecret.configured).toBe(true);
    expectNoSecrets(after.body);

    // A disabled provider behaves as not-configured at login (D§7.1).
    const loginRes = await request(server()).get('/auth/login/google').expect(302);
    expect(loginRes.headers.location).toBe('/login?error=idp-not-configured');
  });

  it('logging: unreachable SMB host fails "Test connection" cleanly (P8-04 AC, FR-182 #3/#6)', async () => {
    const res = await admin
      .post('/settings/logging/test')
      .set(XRW)
      .send({
        destination: 'SMB',
        retentionDays: 90,
        smb: {
          host: 'no-such-host.invalid', // reserved TLD — guaranteed unresolvable
          share: 'logs',
          basePath: 'logs',
          username: 'svc-logs',
          password: 'irrelevant-fixture-pass',
        },
      })
      .expect(200);
    const body = res.body as { ok: boolean; message: string };
    expect(body.ok).toBe(false);
    expect(body.message).toMatch(/^SMB probe failed: /);
    // Clean failure: a short reason, no stack frames or raw dumps.
    expect(body.message.length).toBeLessThan(120);
    expect(body.message).not.toMatch(/at |Error:/);
  }, 20_000);

  it('logging: destination + retention save is audited and provisioning reports its outcome (FR-182 #4/#5)', async () => {
    const put = await admin
      .put('/settings/logging')
      .set(XRW)
      .send({ destination: 'CLOUDWATCH', retentionDays: 30 })
      .expect(200);
    const body = put.body as {
      destination: string;
      retentionDays: number;
      provisioning: { ok: boolean };
    };
    expect(body.destination).toBe('CLOUDWATCH');
    expect(body.retentionDays).toBe(30);
    expect(body.provisioning.ok).toBe(true); // local: skip message, still ok

    const audit = await prisma.query(
      `SELECT after FROM audit_log WHERE action = 'settings.logging_update'
       ORDER BY occurred_at DESC LIMIT 1`,
    );
    expect(audit.rowCount).toBe(1);
    expect((audit.rows[0] as { after: { retentionDays: number } }).after.retentionDays).toBe(30);
  });

  it('logging: SMB credential save is write-only and the audit row reads "changed" (FR-182 #3, FR-181)', async () => {
    const put = await admin
      .put('/settings/logging')
      .set(XRW)
      .send({
        destination: 'SMB',
        retentionDays: 90,
        smb: {
          host: 'files.example.com',
          share: 'logs',
          basePath: 'exports',
          username: 'svc-logs',
          password: FIXTURE.oidcSecret,
        },
      })
      .expect(200);
    const body = put.body as IntegrationsResponse['logging'] & { provisioning: unknown };
    expect(body.smbPassword.configured).toBe(true);
    expect(body.smb?.host).toBe('files.example.com');
    expectNoSecrets(put.body);

    const audit = await prisma.query(
      `SELECT after FROM audit_log WHERE action = 'settings.logging_update'
       ORDER BY occurred_at DESC LIMIT 1`,
    );
    const after = (audit.rows[0] as { after: { changed?: string[] } }).after;
    expect(after.changed).toEqual(['smbPassword']);
    expect(JSON.stringify(after)).not.toContain(FIXTURE.oidcSecret);
  });
});
