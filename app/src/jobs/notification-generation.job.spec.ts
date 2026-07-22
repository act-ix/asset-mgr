import {
  DEFAULT_INTERVALS,
  INTERVAL_LABELS,
  NOTIFICATION_JOB_LOCK_KEY,
  NotificationGenerationJob,
  intervalsFromSetting,
} from './notification-generation.job';
import type { ConfigService } from '../config/config.service';
import type { EmailService } from '../email/email.service';
import type { PrismaService } from '../prisma/prisma.service';

describe('intervalsFromSetting (FR-142/FR-180 #5)', () => {
  it('defaults to 6/3/2/1/0 when the setting is absent', () => {
    expect(intervalsFromSetting(undefined)).toEqual(DEFAULT_INTERVALS);
    expect(intervalsFromSetting(null)).toEqual(DEFAULT_INTERVALS);
  });

  it('accepts a configured subset of the D§5.1 vocabulary', () => {
    expect(intervalsFromSetting([3, 1, 0])).toEqual([3, 1, 0]);
  });

  it('drops offsets outside the label vocabulary (CHECK constraint)', () => {
    expect(intervalsFromSetting([6, 4, 'x', 0])).toEqual([6, 0]);
  });

  it('falls back to defaults when nothing valid remains', () => {
    expect(intervalsFromSetting([9, 12])).toEqual(DEFAULT_INTERVALS);
  });

  it('maps every default offset to a label', () => {
    for (const m of DEFAULT_INTERVALS) expect(INTERVAL_LABELS.get(m)).toBeDefined();
  });
});

describe('NotificationGenerationJob locking (AGENTS §5)', () => {
  const emailStub = { enabled: false, send: jest.fn() } as unknown as EmailService;
  const configStub = { appOrigin: 'http://localhost:3000' } as unknown as ConfigService;

  function clientWith(lockOk: boolean): {
    query: jest.Mock;
    release: jest.Mock;
  } {
    return {
      query: jest
        .fn()
        .mockResolvedValueOnce({ rows: [{ ok: lockOk }] }) // try_advisory_lock
        .mockResolvedValueOnce({ rows: [] }) // settings read
        .mockResolvedValueOnce({ rows: [] }) // insert
        .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // unsent digest rows
        .mockResolvedValueOnce({}), // unlock
      release: jest.fn(),
    };
  }

  it('skips the run when another instance holds the lock', async () => {
    const client = clientWith(false);
    const prisma = { pool: { connect: () => Promise.resolve(client) } } as unknown as PrismaService;
    const job = new NotificationGenerationJob(prisma, emailStub, configStub);

    const inserted = await job.runAsOf('2026-07-22');
    expect(inserted).toBeNull(); // skipped-run signal for runAsOfBlocking
    expect(client.query).toHaveBeenCalledTimes(1);
    expect(client.query.mock.calls[0]).toEqual([
      'SELECT pg_try_advisory_lock($1) AS ok',
      [NOTIFICATION_JOB_LOCK_KEY],
    ]);
    expect(client.release).toHaveBeenCalled();
  });

  it('always unlocks, even on the happy path', async () => {
    const client = clientWith(true);
    const prisma = { pool: { connect: () => Promise.resolve(client) } } as unknown as PrismaService;
    const job = new NotificationGenerationJob(prisma, emailStub, configStub);

    await job.runAsOf('2026-07-22');
    const lastCall = client.query.mock.calls.at(-1) as [string, unknown[]];
    expect(lastCall[0]).toBe('SELECT pg_advisory_unlock($1)');
    expect(client.release).toHaveBeenCalled();
  });
});
