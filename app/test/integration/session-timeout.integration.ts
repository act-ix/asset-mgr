/**
 * P3-04 integration (NFR-202, D§7.3): idle and absolute timeout enforcement
 * with clock manipulation — the session row's timestamps are rewound in
 * Postgres, exactly as elapsed wall-clock time would leave them.
 * AC: request at 59 min extends the window; request at 61 min returns 401.
 */
import { Controller, Get, INestApplication, Module, Post, Req } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import type { Request } from 'express';
import request from 'supertest';
import type TestAgent from 'supertest/lib/agent';
import { Public } from '../../src/auth/roles.decorator';
import { SessionGuard } from '../../src/auth/session.guard';
import { SessionModule } from '../../src/auth/session.module';
import { ProblemDetailsFilter } from '../../src/common/errors/problem-details.filter';
import { ConfigModule } from '../../src/config/config.module';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';

@Controller('probe')
class ProbeController {
  @Public()
  @Post('login')
  login(@Req() req: Request): { sid: string } {
    const session = req.session;
    session.userId = 'timeout-user';
    session.role = 'VIEW_ONLY';
    session.loginAt = Date.now();
    session.lastActivityAt = Date.now();
    return { sid: session.id };
  }

  @Get('protected')
  protectedRoute(): { ok: boolean } {
    return { ok: true };
  }
}

@Module({
  imports: [ConfigModule, PrismaModule, SessionModule],
  controllers: [ProbeController],
  providers: [
    { provide: APP_GUARD, useClass: SessionGuard },
    { provide: APP_FILTER, useClass: ProblemDetailsFilter },
  ],
})
class TimeoutTestModule {}

type SupertestTarget = Parameters<typeof request>[0];

describe('SessionGuard timeouts (P3-04, NFR-202 / D§7.3)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agent: TestAgent;
  let sid = '';

  const server = (): SupertestTarget => app.getHttpServer() as SupertestTarget;

  /** Rewind the stored session timestamps by the given minutes. */
  async function rewind(minutes: { idle?: number; login?: number }): Promise<void> {
    const now = Date.now();
    const patch: Record<string, number> = {};
    if (minutes.idle !== undefined) patch.lastActivityAt = now - minutes.idle * 60_000;
    if (minutes.login !== undefined) patch.loginAt = now - minutes.login * 60_000;
    await prisma.query(
      `UPDATE session SET sess = (sess::jsonb || $1::jsonb)::json WHERE sid = $2`,
      [JSON.stringify(patch), sid],
    );
  }

  async function freshLogin(): Promise<void> {
    agent = request.agent(server());
    const res = await agent.post('/probe/login').expect(201);
    sid = (res.body as { sid: string }).sid;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [TimeoutTestModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await prisma.query(`DELETE FROM session WHERE sess::jsonb ->> 'userId' = 'timeout-user'`);
    await app.close();
  });

  it('rejects anonymous requests to protected routes with 401 problem-details', async () => {
    const res = await request(server()).get('/probe/protected').expect(401);
    expect(res.body).toMatchObject({ type: 'auth/unauthorized', status: 401 });
  });

  it('AC: a request at 59 minutes idle succeeds and extends the rolling window', async () => {
    await freshLogin();
    await rewind({ idle: 59 });
    await agent.get('/probe/protected').expect(200);

    const row = await prisma.query(
      `SELECT sess::jsonb ->> 'lastActivityAt' AS la FROM session WHERE sid = $1`,
      [sid],
    );
    const lastActivity = Number((row.rows[0] as { la: string }).la);
    expect(Date.now() - lastActivity).toBeLessThan(5_000); // refreshed to ~now
  });

  it('AC: a request at 61 minutes idle returns 401 and destroys the session', async () => {
    await freshLogin();
    await rewind({ idle: 61 });
    const res = await agent.get('/probe/protected').expect(401);
    expect(res.body).toMatchObject({ type: 'auth/unauthorized' });

    const row = await prisma.query('SELECT 1 FROM session WHERE sid = $1', [sid]);
    expect(row.rowCount).toBe(0); // destroyed server-side
    await agent.get('/probe/protected').expect(401); // cookie now useless
  });

  it('absolute timeout: active session older than 12 h returns 401 despite recent activity', async () => {
    await freshLogin();
    await rewind({ login: 12 * 60 + 1, idle: 1 });
    await agent.get('/probe/protected').expect(401);
    const row = await prisma.query('SELECT 1 FROM session WHERE sid = $1', [sid]);
    expect(row.rowCount).toBe(0);
  });

  it('a session just inside the absolute limit still works', async () => {
    await freshLogin();
    await rewind({ login: 11 * 60 + 59, idle: 1 });
    await agent.get('/probe/protected').expect(200);
  });
});
