/**
 * P3-09 integration (FR-176/177): GET /me and PATCH /me/preferences behind
 * the full production guard stack (CSRF → session → roles) against real
 * Postgres. AC: a preference set in one browser is returned after login in
 * another (two separate agents, same account).
 */
import { Controller, INestApplication, Module, Post, Req } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import type { Request } from 'express';
import request from 'supertest';
import type TestAgent from 'supertest/lib/agent';
import { CsrfGuard } from '../../src/auth/csrf.guard';
import { Public } from '../../src/auth/roles.decorator';
import { RolesGuard } from '../../src/auth/roles.guard';
import { SessionGuard } from '../../src/auth/session.guard';
import { SessionModule } from '../../src/auth/session.module';
import { ProblemDetailsFilter } from '../../src/common/errors/problem-details.filter';
import { ConfigModule } from '../../src/config/config.module';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { UsersModule } from '../../src/users/users.module';
import { UsersService } from '../../src/users/users.service';

const SUB = `me-sub-${Date.now()}`;

/** Stand-in for the OIDC callback: upsert + session establishment. */
@Controller('probe')
class LoginProbeController {
  constructor(private readonly users: UsersService) {}

  @Public()
  @Post('login')
  async login(@Req() req: Request): Promise<{ ok: true }> {
    const user = await this.users.upsertFromIdp('google', SUB, `${SUB}@example.com`, 'Me User');
    req.session.userId = user.id;
    req.session.role = user.role;
    req.session.loginAt = Date.now();
    req.session.lastActivityAt = Date.now();
    return { ok: true };
  }
}

@Module({
  imports: [ConfigModule, PrismaModule, SessionModule, UsersModule],
  controllers: [LoginProbeController],
  providers: [
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_GUARD, useClass: SessionGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_FILTER, useClass: ProblemDetailsFilter },
  ],
})
class MeTestModule {}

type SupertestTarget = Parameters<typeof request>[0];
const XRW = { 'X-Requested-With': 'XMLHttpRequest' };

describe('GET /me + PATCH /me/preferences (P3-09, FR-176/177)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const server = (): SupertestTarget => app.getHttpServer() as SupertestTarget;
  const login = async (): Promise<TestAgent> => {
    const agent = request.agent(server());
    await agent.post('/probe/login').set(XRW).expect(201);
    return agent;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [MeTestModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await prisma.query('DELETE FROM users WHERE idp_subject = $1', [SUB]);
    await app.close();
  });

  it('GET /me requires a session', async () => {
    const res = await request(server()).get('/me').expect(401);
    expect(res.body).toMatchObject({ type: 'auth/unauthorized' });
  });

  it('GET /me returns the signed-in user with default preferences', async () => {
    const agent = await login();
    const res = await agent.get('/me').expect(200);
    expect(res.body).toMatchObject({
      email: `${SUB}@example.com`,
      displayName: 'Me User',
      role: 'VIEW_ONLY',
      preferences: { theme: 'system', emailNotifications: true },
    });
  });

  it('PATCH /me/preferences rejects unknown fields (strict zod)', async () => {
    const agent = await login();
    const res = await agent
      .patch('/me/preferences')
      .set(XRW)
      .send({ theme: 'dark', nefarious: true })
      .expect(400);
    expect(res.body).toMatchObject({ type: 'request/validation-failed' });
  });

  it('PATCH /me/preferences without the CSRF header is 403 (D§7.4)', async () => {
    const agent = await login();
    await agent.patch('/me/preferences').send({ theme: 'dark' }).expect(403);
  });

  it('AC: a preference set in one browser is returned after login in another', async () => {
    const browserA = await login();
    await browserA.patch('/me/preferences').set(XRW).send({ theme: 'dark' }).expect(200);

    const browserB = await login(); // separate agent = separate cookie jar
    const res = await browserB.get('/me').expect(200);
    expect((res.body as { preferences: { theme: string } }).preferences).toMatchObject({
      theme: 'dark',
      emailNotifications: true, // untouched keys survive the merge
    });
  });
});
