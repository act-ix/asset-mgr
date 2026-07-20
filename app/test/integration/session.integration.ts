/**
 * P3-01 integration: session store roundtrip against real Postgres
 * (docker-compose db). Verifies the D§7.2 cookie contract end-to-end and the
 * "session survives restart" AC at the store level: a session created by one
 * app instance is honored by a second instance after the first shuts down
 * (same secret + same table = same behavior as an ECS task replacement).
 */
import { Controller, Get, INestApplication, Module, Post, Req } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Request } from 'express';
import request from 'supertest';
import { ConfigModule } from '../../src/config/config.module';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SessionModule } from '../../src/auth/session.module';

@Controller('probe')
class ProbeController {
  @Post('login')
  login(@Req() req: Request): { sid: string } {
    req.session.userId = 'user-1';
    req.session.role = 'VIEW_ONLY';
    req.session.loginAt = Date.now();
    req.session.lastActivityAt = Date.now();
    return { sid: req.session.id };
  }

  @Get('whoami')
  whoami(@Req() req: Request): { userId: string | null } {
    return { userId: req.session.userId ?? null };
  }
}

@Module({
  imports: [ConfigModule, PrismaModule, SessionModule],
  controllers: [ProbeController],
})
class ProbeAppModule {}

type SupertestTarget = Parameters<typeof request>[0];
const server = (a: INestApplication): SupertestTarget => a.getHttpServer() as SupertestTarget;

async function bootApp(): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [ProbeAppModule] }).compile();
  const app = moduleRef.createNestApplication();
  await app.init();
  return app;
}

describe('session infrastructure (P3-01, D§7.2 / NFR-201)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    app = await bootApp();
    prisma = app.get(PrismaService);
    // Suite owns its schema slice: the migration normally runs at container
    // boot (P2-03); create the table here for a bare local database.
    await prisma.query(`CREATE TABLE IF NOT EXISTS "session" (
      "sid" varchar NOT NULL, "sess" json NOT NULL, "expire" timestamp(6) NOT NULL,
      CONSTRAINT "session_pkey" PRIMARY KEY ("sid"))`);
    await prisma.query('CREATE INDEX IF NOT EXISTS "IDX_session_expire" ON "session" ("expire")');
  });

  afterAll(async () => {
    await app.close();
  });

  it('sets the opaque sid cookie with HttpOnly, SameSite=Lax, Path=/, host-only', async () => {
    const res = await request(server(app)).post('/probe/login').expect(201);
    const cookie = (res.headers['set-cookie'] as unknown as string[])[0];

    expect(cookie).toMatch(/^sid=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Path=\//i);
    expect(cookie).not.toMatch(/Domain=/i); // host-only (NFR-201)
    // Opaque sid — no user data in the cookie value.
    expect(cookie).not.toMatch(/user-1/);
  });

  it('does not create a session row for anonymous requests', async () => {
    const before = await prisma.query('SELECT count(*)::int AS n FROM session');
    const res = await request(server(app)).get('/probe/whoami').expect(200);
    const after = await prisma.query('SELECT count(*)::int AS n FROM session');

    expect(res.headers['set-cookie']).toBeUndefined();
    expect((after.rows[0] as { n: number }).n).toBe((before.rows[0] as { n: number }).n);
  });

  it('persists the payload server-side and resolves it on later requests', async () => {
    const agent = request.agent(server(app));
    await agent.post('/probe/login').expect(201);
    const who = await agent.get('/probe/whoami').expect(200);
    expect(who.body).toEqual({ userId: 'user-1' });

    const row = await prisma.query('SELECT sess FROM session ORDER BY expire DESC LIMIT 1');
    expect((row.rows[0] as { sess: { userId: string } }).sess.userId).toBe('user-1');
  });

  it('survives an app restart: a second instance honors the existing cookie (task-restart AC)', async () => {
    const agent = request.agent(server(app));
    const login = await agent.post('/probe/login').expect(201);
    const cookie = (login.headers['set-cookie'] as unknown as string[])[0].split(';')[0];

    await app.close();
    app = await bootApp();
    prisma = app.get(PrismaService);

    const who = await request(server(app)).get('/probe/whoami').set('Cookie', cookie).expect(200);
    expect(who.body).toEqual({ userId: 'user-1' });
  });

  it('expired rows are purged by the cleanup SQL (daily job, D§7.3)', async () => {
    await prisma.query(
      `INSERT INTO session (sid, sess, expire) VALUES ('expired-probe', '{}', NOW() - interval '1 day')`,
    );
    await prisma.query('DELETE FROM session WHERE expire < NOW()');
    const gone = await prisma.query(`SELECT 1 FROM session WHERE sid = 'expired-probe'`);
    expect(gone.rowCount).toBe(0);
  });
});
