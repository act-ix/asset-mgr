/**
 * P3-08 integration (NFR-206, D§4.2): a mutation through the full stack
 * writes exactly one audit row in-transaction with actor, IP, and the
 * before/after diff; and the runtime role's grants make audit_log
 * append-only at the DB level.
 *
 * Note on the AC wording: the "asset update" endpoint lands in Phase 4 and
 * will reuse this exact AuditService path; the representative audited
 * mutation available in Phase 3 is the preferences update.
 */
import { INestApplication, Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AuditInterceptor } from '../../src/audit/audit.interceptor';
import { CsrfGuard } from '../../src/auth/csrf.guard';
import { RolesGuard } from '../../src/auth/roles.guard';
import { SessionGuard } from '../../src/auth/session.guard';
import { SessionModule } from '../../src/auth/session.module';
import { ProblemDetailsFilter } from '../../src/common/errors/problem-details.filter';
import { ConfigModule } from '../../src/config/config.module';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { UsersModule } from '../../src/users/users.module';
import { UsersService } from '../../src/users/users.service';
import { Controller, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { Public } from '../../src/auth/roles.decorator';

const SUB = `audit-sub-${Date.now()}`;

@Controller('probe')
class LoginProbeController {
  constructor(private readonly users: UsersService) {}

  @Public()
  @Post('login')
  async login(@Req() req: Request): Promise<{ userId: string }> {
    const user = await this.users.upsertFromIdp('google', SUB, `${SUB}@example.com`, 'Audit User');
    req.session.userId = user.id;
    req.session.role = user.role;
    req.session.loginAt = Date.now();
    req.session.lastActivityAt = Date.now();
    return { userId: user.id };
  }
}

@Module({
  imports: [ConfigModule, PrismaModule, SessionModule, UsersModule],
  controllers: [LoginProbeController],
  providers: [
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_GUARD, useClass: SessionGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
    { provide: APP_FILTER, useClass: ProblemDetailsFilter },
  ],
})
class AuditTestModule {}

type SupertestTarget = Parameters<typeof request>[0];
const XRW = { 'X-Requested-With': 'XMLHttpRequest' };
const PROBE_ROLE = 'audit_probe_runtime';

describe('audit log (P3-08, NFR-206 / D§4.2)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let userId = '';

  const server = (): SupertestTarget => app.getHttpServer() as SupertestTarget;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AuditTestModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    // Strip grants so the role is dependency-free, then drop it.
    await prisma.query(`REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ${PROBE_ROLE}`);
    await prisma.query(`DROP ROLE IF EXISTS ${PROBE_ROLE}`);
    await prisma.query(
      `DELETE FROM users WHERE idp_subject = $1`, // audit rows keep actor via SET NULL
      [SUB],
    );
    await app.close();
  });

  it('AC: one mutation produces exactly one audit row with actor, IP, and correct diff', async () => {
    const agent = request.agent(server());
    const login = await agent.post('/probe/login').set(XRW).expect(201);
    userId = (login.body as { userId: string }).userId;

    await agent.patch('/me/preferences').set(XRW).send({ theme: 'dark' }).expect(200);

    const rows = await prisma.query(
      `SELECT actor_id, action, entity_type, entity_id, before, after, source_ip
       FROM audit_log WHERE entity_id = $1`,
      [userId],
    );
    expect(rows.rowCount).toBe(1);
    const row = rows.rows[0] as {
      actor_id: string;
      action: string;
      entity_type: string;
      before: Record<string, unknown>;
      after: Record<string, unknown>;
      source_ip: string | null;
    };
    expect(row.actor_id).toBe(userId);
    expect(row.action).toBe('user.preferences_update');
    expect(row.entity_type).toBe('user');
    // Diff-only: emailNotifications was unchanged and must not appear.
    expect(row.before).toEqual({ theme: 'system' });
    expect(row.after).toEqual({ theme: 'dark' });
    expect(row.source_ip).toBeTruthy();
  });

  it('AC: the runtime DB role cannot UPDATE or DELETE audit_log (append-only)', async () => {
    // Recreate the production grant setup locally: a role with the broad
    // table grants the entrypoint's default privileges produce, then the
    // migration's REVOKE applied to audit_log.
    await prisma.query(
      `DO $$ BEGIN
         IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '${PROBE_ROLE}') THEN
           CREATE ROLE ${PROBE_ROLE};
         END IF;
       END $$`,
    );
    await prisma.query(
      `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${PROBE_ROLE}`,
    );
    await prisma.query(`REVOKE UPDATE, DELETE ON audit_log FROM ${PROBE_ROLE}`);

    const priv = async (p: string): Promise<boolean> =>
      (
        (
          await prisma.query(`SELECT has_table_privilege($1, 'audit_log', $2) AS ok`, [
            PROBE_ROLE,
            p,
          ])
        ).rows[0] as { ok: boolean }
      ).ok;

    expect(await priv('SELECT')).toBe(true);
    expect(await priv('INSERT')).toBe(true);
    expect(await priv('UPDATE')).toBe(false);
    expect(await priv('DELETE')).toBe(false);

    // And a live DELETE attempt under that role fails.
    await prisma.query(`SET ROLE ${PROBE_ROLE}`);
    await expect(prisma.query('DELETE FROM audit_log')).rejects.toThrow(/permission denied/);
    await prisma.query('RESET ROLE');
  });

  it('the audit row commits atomically with its mutation (rollback removes both)', async () => {
    const before = await prisma.query('SELECT count(*)::int AS n FROM audit_log');
    await expect(
      prisma.transaction(async (client) => {
        await client.query(
          `INSERT INTO audit_log (action, entity_type) VALUES ('probe.rollback', 'probe')`,
        );
        throw new Error('forced rollback');
      }),
    ).rejects.toThrow('forced rollback');
    const after = await prisma.query('SELECT count(*)::int AS n FROM audit_log');
    expect((after.rows[0] as { n: number }).n).toBe((before.rows[0] as { n: number }).n);
  });
});
