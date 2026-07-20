import type { PrismaService } from '../prisma/prisma.service';
import { SessionCleanupJob, SESSION_CLEANUP_LOCK_KEY } from './session-cleanup.job';

interface MockClient {
  query: jest.Mock;
  release: jest.Mock;
}

function makePrisma(client: MockClient): PrismaService {
  return { pool: { connect: jest.fn().mockResolvedValue(client) } } as unknown as PrismaService;
}

describe('SessionCleanupJob (P3-01, D§7.3; advisory-locked per AGENTS §5)', () => {
  it('locks, deletes expired rows, unlocks, releases', async () => {
    const client: MockClient = {
      query: jest
        .fn()
        .mockResolvedValueOnce({ rows: [{ ok: true }] }) // try_advisory_lock
        .mockResolvedValueOnce({ rowCount: 3 }) // DELETE
        .mockResolvedValueOnce({}), // unlock
      release: jest.fn(),
    };
    await new SessionCleanupJob(makePrisma(client)).run();

    expect(client.query).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining('pg_try_advisory_lock'),
      [SESSION_CLEANUP_LOCK_KEY],
    );
    expect(client.query).toHaveBeenNthCalledWith(
      2,
      expect.stringMatching(/DELETE FROM session WHERE expire < NOW\(\)/),
    );
    expect(client.query).toHaveBeenNthCalledWith(3, expect.stringContaining('pg_advisory_unlock'), [
      SESSION_CLEANUP_LOCK_KEY,
    ]);
    expect(client.release).toHaveBeenCalled();
  });

  it('skips silently when another instance holds the lock (double-run harmless)', async () => {
    const client: MockClient = {
      query: jest.fn().mockResolvedValueOnce({ rows: [{ ok: false }] }),
      release: jest.fn(),
    };
    await new SessionCleanupJob(makePrisma(client)).run();

    expect(client.query).toHaveBeenCalledTimes(1);
    expect(client.release).toHaveBeenCalled();
  });

  it('swallows and logs failures without throwing (job must not crash the app)', async () => {
    const client: MockClient = {
      query: jest.fn().mockRejectedValue(new Error('db down')),
      release: jest.fn(),
    };
    await expect(new SessionCleanupJob(makePrisma(client)).run()).resolves.toBeUndefined();
    expect(client.release).toHaveBeenCalled();
  });
});
