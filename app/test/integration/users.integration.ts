/**
 * P3-02 integration (FR-161): user upsert semantics against real Postgres.
 * Tables come from the Prisma migrations applied in global-setup.
 */
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { Module } from '@nestjs/common';
import { AuditModule } from '../../src/audit/audit.module';
import { ConfigModule } from '../../src/config/config.module';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { UsersService } from '../../src/users/users.service';

@Module({ imports: [ConfigModule, PrismaModule, AuditModule], providers: [UsersService] })
class UsersTestModule {}

describe('UsersService.upsertFromIdp (P3-02, FR-161 / D§5.1)', () => {
  let app: INestApplication;
  let users: UsersService;
  let prisma: PrismaService;
  const sub = `it-sub-${Date.now()}`;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [UsersTestModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    users = app.get(UsersService);
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await prisma.query('DELETE FROM users WHERE idp_subject LIKE $1', ['it-sub-%']);
    await app.close();
  });

  it('AC: first sign-in creates the user with VIEW_ONLY and active=true', async () => {
    const user = await users.upsertFromIdp('google', sub, `${sub}@example.com`, 'IT User');
    expect(user.role).toBe('VIEW_ONLY');
    expect(user.active).toBe(true);
    expect(user.id).toMatch(/^[0-9a-f-]{36}$/); // uuidv7() default fired
  });

  it('repeat sign-in matches on (idp, idp_subject) and preserves the role', async () => {
    await prisma.query(`UPDATE users SET role = 'APP_ADMIN' WHERE idp_subject = $1`, [sub]);
    const again = await users.upsertFromIdp('google', sub, `${sub}-new@example.com`, 'Renamed');

    expect(again.role).toBe('APP_ADMIN'); // elevation survives re-login
    expect(again.email).toBe(`${sub}-new@example.com`); // profile refreshed
    const count = await prisma.query(
      'SELECT count(*)::int AS n FROM users WHERE idp_subject = $1',
      [sub],
    );
    expect((count.rows[0] as { n: number }).n).toBe(1);
  });

  it('the same subject under a different idp is a different user', async () => {
    const other = await users.upsertFromIdp('microsoft', sub, `${sub}-ms@example.com`, 'MS User');
    expect(other.role).toBe('VIEW_ONLY');
  });

  it('deactivated accounts surface active=false and do not advance last_login_at', async () => {
    await prisma.query('UPDATE users SET active = false WHERE idp_subject = $1 AND idp = $2', [
      sub,
      'google',
    ]);
    const before = await prisma.query(
      'SELECT last_login_at FROM users WHERE idp_subject = $1 AND idp = $2',
      [sub, 'google'],
    );
    const rejected = await users.upsertFromIdp('google', sub, `${sub}@example.com`, 'IT User');
    const after = await prisma.query(
      'SELECT last_login_at FROM users WHERE idp_subject = $1 AND idp = $2',
      [sub, 'google'],
    );

    expect(rejected.active).toBe(false);
    expect((after.rows[0] as { last_login_at: Date }).last_login_at).toEqual(
      (before.rows[0] as { last_login_at: Date }).last_login_at,
    );
  });

  it('email is case-insensitively unique (CITEXT)', async () => {
    // Collide with the microsoft row's live email from the earlier test.
    await expect(
      users.upsertFromIdp('google', `${sub}-dup`, `${sub.toUpperCase()}-MS@EXAMPLE.COM`, 'Dup'),
    ).rejects.toThrow(/duplicate key|unique/i);
  });
});
