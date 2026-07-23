/**
 * P8-08 AC (NFR-227, FR-182, D§18) — log rotation/export job against a
 * storage fixture:
 *  - a fixture day is exported exactly once across two runs (name-based
 *    idempotence: the second run sees the file and skips)
 *  - a missed day is caught up on the next run (walk-back from yesterday
 *    to the last fully exported day)
 *  - a forced destination failure surfaces in the Logging settings section
 *    (lastError + preserved lastSuccessAt) and increments the alarm metric
 *  - exported files are valid gzip NDJSON; empty days still produce the
 *    (empty) marker file the walk-back terminates on
 *  - CloudWatch/no destination is a clean no-op; the advisory lock and
 *    catch-up bound (retention window) hold
 *
 * The CloudWatch source and S3/SMB destinations are exercised to their
 * client boundary (live smoke once credentials are provided — stakeholder
 * decision 2026-07-22); the job logic, status persistence, and Logging
 * section surfacing are real.
 */
jest.mock('openid-client', () => ({}));

import { Controller, INestApplication, Module, Param, Post, Req } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import type { Request } from 'express';
import { gunzipSync } from 'node:zlib';
import request from 'supertest';
import { AuditInterceptor } from '../../src/audit/audit.interceptor';
import { AuthModule } from '../../src/auth/auth.module';
import { CsrfGuard } from '../../src/auth/csrf.guard';
import { Public } from '../../src/auth/roles.decorator';
import { RolesGuard } from '../../src/auth/roles.guard';
import { SessionGuard } from '../../src/auth/session.guard';
import { SessionModule } from '../../src/auth/session.module';
import { ProblemDetailsFilter } from '../../src/common/errors/problem-details.filter';
import * as emf from '../../src/common/observability/emf';
import { ConfigModule } from '../../src/config/config.module';
import { ConfigService } from '../../src/config/config.service';
import { JobsModule } from '../../src/jobs/jobs.module';
import type { ExportDestination, LogEventSource } from '../../src/jobs/log-export-destinations';
import { exportPath, LogExportJob } from '../../src/jobs/log-export.job';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SettingsModule } from '../../src/settings/settings.module';

const RUN = `p808-${Date.now()}`;

/** In-memory storage fixture: counts writes per path to prove exactly-once. */
class FixtureDestination implements ExportDestination {
  files = new Map<string, Buffer>();
  writeCounts = new Map<string, number>();
  failNextWrite = false;

  exists(relPath: string): Promise<boolean> {
    return Promise.resolve(this.files.has(relPath));
  }

  write(relPath: string, body: Buffer): Promise<void> {
    if (this.failNextWrite) {
      this.failNextWrite = false;
      return Promise.reject(new Error('fixture destination write refused'));
    }
    this.files.set(relPath, body);
    this.writeCounts.set(relPath, (this.writeCounts.get(relPath) ?? 0) + 1);
    return Promise.resolve();
  }
}

/** Fixture source: NDJSON lines keyed by `<kind>:<day>`; empty otherwise. */
class FixtureSource implements LogEventSource {
  days = new Map<string, string[]>();

  readDay(kind: 'application' | 'audit', dayIso: string): Promise<string[]> {
    return Promise.resolve(this.days.get(`${kind}:${dayIso}`) ?? []);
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
       VALUES ($1, 'P8-08 Probe', 'google', $2, $3)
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
  imports: [ConfigModule, PrismaModule, SessionModule, AuthModule, SettingsModule, JobsModule],
  controllers: [LoginProbeController],
  providers: [
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_GUARD, useClass: SessionGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_FILTER, useClass: ProblemDetailsFilter },
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
  ],
})
class LogExportTestModule {}

type SupertestTarget = Parameters<typeof request>[0];
const XRW = { 'X-Requested-With': 'XMLHttpRequest' };
const SETTINGS_KEYS = ['logging_config', 'log_export_status'];

// Fixed reference time: runs are deterministic regardless of wall clock.
const NOW = new Date('2026-07-21T00:30:00.000Z');
const day = (back: number, from = NOW): string =>
  new Date(from.getTime() - back * 86_400_000).toISOString().slice(0, 10);

describe('Log rotation/export job (P8-08, NFR-227)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let job: LogExportJob;
  let env: string;
  let saved: Map<string, unknown>;

  const server = (): SupertestTarget => app.getHttpServer() as SupertestTarget;

  const setLoggingConfig = async (value: unknown): Promise<void> => {
    await prisma.query(
      `INSERT INTO app_settings (key, value, updated_at) VALUES ('logging_config', $1::jsonb, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [JSON.stringify(value)],
    );
  };

  const exportStatus = async (): Promise<{
    lastSuccessAt: string | null;
    lastError: string | null;
  } | null> => {
    const res = await prisma.query(
      `SELECT value FROM app_settings WHERE key = 'log_export_status'`,
    );
    return res.rowCount
      ? (res.rows[0] as { value: { lastSuccessAt: string | null; lastError: string | null } }).value
      : null;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [LogExportTestModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    job = app.get(LogExportJob);
    env = app.get(ConfigService).environmentName;

    saved = new Map();
    for (const key of SETTINGS_KEYS) {
      const res = await prisma.query(`SELECT value FROM app_settings WHERE key = $1`, [key]);
      saved.set(key, res.rowCount ? (res.rows[0] as { value: unknown }).value : undefined);
    }
    // Small retention keeps the first-run walk-back bounded and observable.
    await setLoggingConfig({ destination: 'S3', retentionDays: 5 });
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
    await prisma.query(`DELETE FROM users WHERE idp_subject LIKE $1`, [`${RUN}%`]);
    await app.close();
  });

  it('exports the fixture day exactly once across two runs (NFR-227 #3)', async () => {
    const destination = new FixtureDestination();
    const source = new FixtureSource();
    const appLine = JSON.stringify({ level: 30, msg: 'app event', run: RUN });
    const auditLine = JSON.stringify({ action: 'asset.update', run: RUN });
    source.days.set(`application:${day(1)}`, [appLine, `${appLine}2`]);
    source.days.set(`audit:${day(1)}`, [auditLine]);

    const first = await job.runOnce({ now: NOW, source, destination });
    expect(first).not.toBeNull();
    expect(first!.failed).toBe(false);
    // Walk-back covers the full retention window on a fresh destination:
    // 5 days × 2 groups.
    expect(first!.exported).toHaveLength(10);

    const second = await job.runOnce({ now: NOW, source, destination });
    expect(second!.exported).toHaveLength(0);

    const appPath = exportPath(env, 'application', day(1));
    expect(destination.writeCounts.get(appPath)).toBe(1);
    expect(destination.writeCounts.get(exportPath(env, 'audit', day(1)))).toBe(1);

    // Files are valid gzip NDJSON with the day's events.
    const unzipped = gunzipSync(destination.files.get(appPath)!).toString('utf8');
    expect(unzipped).toBe(`${appLine}\n${appLine}2\n`);
    // An empty day still writes the marker file (walk-back terminator).
    const emptyPath = exportPath(env, 'application', day(2));
    expect(gunzipSync(destination.files.get(emptyPath)!).toString('utf8')).toBe('');

    const status = await exportStatus();
    expect(status?.lastSuccessAt).toBeTruthy();
    expect(status?.lastError).toBeNull();
  });

  it('catches up a missed day on the next run (NFR-227 #3)', async () => {
    const destination = new FixtureDestination();
    const source = new FixtureSource();
    await job.runOnce({ now: NOW, source, destination });

    // The job does not run for two days (deploy gap); next run at NOW+2d
    // must export the two missing days and stop at the exported boundary.
    const later = new Date(NOW.getTime() + 2 * 86_400_000);
    const missedLine = JSON.stringify({ level: 40, msg: 'missed day event', run: RUN });
    source.days.set(`application:${day(1, later)}`, [missedLine]);
    const catchUp = await job.runOnce({ now: later, source, destination });

    expect(catchUp!.exported.sort()).toEqual(
      [
        exportPath(env, 'application', day(1, later)),
        exportPath(env, 'audit', day(1, later)),
        exportPath(env, 'application', day(2, later)),
        exportPath(env, 'audit', day(2, later)),
      ].sort(),
    );
    // The boundary day (already exported) was skipped, not rewritten.
    expect(destination.writeCounts.get(exportPath(env, 'application', day(3, later)))).toBe(1);
    const missedPath = exportPath(env, 'application', day(1, later));
    expect(gunzipSync(destination.files.get(missedPath)!).toString('utf8')).toBe(`${missedLine}\n`);
  });

  it('a forced failure surfaces in the Logging section and increments the alarm metric (NFR-227 #4)', async () => {
    const destination = new FixtureDestination();
    const source = new FixtureSource();
    await job.runOnce({ now: NOW, source, destination });
    const before = await exportStatus();
    expect(before?.lastSuccessAt).toBeTruthy();

    const metricSpy = jest.spyOn(emf, 'emitJobMetric').mockImplementation(() => undefined);
    try {
      destination.failNextWrite = true;
      const later = new Date(NOW.getTime() + 86_400_000);
      const failed = await job.runOnce({ now: later, source, destination });
      expect(failed!.failed).toBe(true);
      expect(metricSpy).toHaveBeenCalledWith('LogExportFailed');

      // Surfaced in the FR-182 Logging section with the preserved last
      // successful export time.
      const admin = request.agent(server());
      await admin.post('/probe/login/APP_ADMIN').set(XRW).expect(201);
      const res = await admin.get('/settings/integrations').expect(200);
      const lastExport = (
        res.body as {
          logging: { lastExport: { lastSuccessAt: string | null; lastError: string | null } };
        }
      ).logging.lastExport;
      expect(lastExport.lastError).toBe('fixture destination write refused');
      expect(lastExport.lastSuccessAt).toBe(before!.lastSuccessAt);

      // The next successful run clears the error and advances the marker.
      const recovered = await job.runOnce({ now: later, source, destination });
      expect(recovered!.failed).toBe(false);
      const after = await exportStatus();
      expect(after?.lastError).toBeNull();
      expect(after?.lastSuccessAt).not.toBe(before!.lastSuccessAt);
    } finally {
      metricSpy.mockRestore();
    }
  });

  it('is a clean no-op when no external destination is configured (NFR-227 #1)', async () => {
    await setLoggingConfig({ destination: 'CLOUDWATCH', retentionDays: 90 });
    try {
      expect(await job.runOnce({ now: NOW })).toBeNull();
    } finally {
      await setLoggingConfig({ destination: 'S3', retentionDays: 5 });
    }
  });

  it('skips when another instance holds the advisory lock (AGENTS §5)', async () => {
    const holder = await prisma.pool.connect();
    try {
      await holder.query('SELECT pg_advisory_lock($1)', [730_105]);
      expect(await job.runOnce({ now: NOW, destination: new FixtureDestination() })).toBeNull();
    } finally {
      await holder.query('SELECT pg_advisory_unlock($1)', [730_105]);
      holder.release();
    }
  });
});
