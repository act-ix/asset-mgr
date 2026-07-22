import type { AuditService } from '../audit/audit.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { S3Service } from '../s3/s3.service';
import { SCAN_SWEEP_LOCK_KEY, ScanSweepJob, statusFromVerdict } from './scan-sweep.job';

interface MockClient {
  query: jest.Mock;
  release: jest.Mock;
}

function makePrisma(client: MockClient): PrismaService {
  return { pool: { connect: jest.fn().mockResolvedValue(client) } } as unknown as PrismaService;
}

function makeAudit(): AuditService & { record: jest.Mock } {
  return { record: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService & {
    record: jest.Mock;
  };
}

function makeS3(verdicts: Record<string, string | null>): S3Service {
  return {
    getScanVerdict: jest.fn((key: string) => Promise.resolve(verdicts[key] ?? null)),
  } as unknown as S3Service;
}

describe('statusFromVerdict (P5-02 tag contract)', () => {
  it('maps the three verdict tags and treats anything else as still pending', () => {
    expect(statusFromVerdict('clean')).toBe('CLEAN');
    expect(statusFromVerdict('infected')).toBe('INFECTED');
    expect(statusFromVerdict('failed')).toBe('FAILED');
    expect(statusFromVerdict(null)).toBeNull();
    expect(statusFromVerdict('garbage')).toBeNull();
  });
});

describe('ScanSweepJob (P5-03, D§12 step 4; advisory-locked per AGENTS §5)', () => {
  it('locks, resolves tagged rows, audits, unlocks (PENDING→INFECTED within one sweep)', async () => {
    const client: MockClient = {
      query: jest
        .fn()
        .mockResolvedValueOnce({ rows: [{ ok: true }] }) // try_advisory_lock
        .mockResolvedValueOnce({
          rowCount: 2,
          rows: [
            { id: 'a1', s3_key: 'attachments/x/eicar' },
            { id: 'a2', s3_key: 'attachments/x/pending' },
          ],
        }) // SELECT pending
        .mockResolvedValueOnce({ rowCount: 1 }) // UPDATE a1
        .mockResolvedValueOnce({}), // unlock
      release: jest.fn(),
    };
    const audit = makeAudit();
    const job = new ScanSweepJob(
      makePrisma(client),
      makeS3({ 'attachments/x/eicar': 'infected' }), // a2 untagged → stays
      audit,
    );
    await job.run();

    expect(client.query).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining('pg_try_advisory_lock'),
      [SCAN_SWEEP_LOCK_KEY],
    );
    expect(client.query).toHaveBeenNthCalledWith(
      3,
      expect.stringMatching(/UPDATE attachments SET scan_status/),
      ['INFECTED', 'a1'],
    );
    // Guarded update: only still-PENDING rows flip (idempotent re-run).
    const updateSql = (client.query.mock.calls as [string, unknown[]][])[2][0];
    expect(updateSql).toContain("scan_status = 'PENDING'");
    expect(audit.record).toHaveBeenCalledWith(
      client,
      expect.objectContaining({ action: 'attachment.scan_status', entityId: 'a1' }),
    );
    expect(client.query).toHaveBeenLastCalledWith(expect.stringContaining('pg_advisory_unlock'), [
      SCAN_SWEEP_LOCK_KEY,
    ]);
    expect(client.release).toHaveBeenCalled();
  });

  it('skips when another instance holds the lock (double run harmless)', async () => {
    const client: MockClient = {
      query: jest.fn().mockResolvedValueOnce({ rows: [{ ok: false }] }),
      release: jest.fn(),
    };
    await new ScanSweepJob(makePrisma(client), makeS3({}), makeAudit()).run();
    expect(client.query).toHaveBeenCalledTimes(1);
    expect(client.release).toHaveBeenCalled();
  });

  it('tolerates a failing verdict lookup and keeps sweeping', async () => {
    const client: MockClient = {
      query: jest
        .fn()
        .mockResolvedValueOnce({ rows: [{ ok: true }] })
        .mockResolvedValueOnce({
          rowCount: 2,
          rows: [
            { id: 'bad', s3_key: 'attachments/x/bad' },
            { id: 'good', s3_key: 'attachments/x/good' },
          ],
        })
        .mockResolvedValueOnce({ rowCount: 1 }) // UPDATE good
        .mockResolvedValueOnce({}), // unlock
      release: jest.fn(),
    };
    const s3 = {
      getScanVerdict: jest.fn((key: string) =>
        key.endsWith('bad') ? Promise.reject(new Error('s3 down')) : Promise.resolve('clean'),
      ),
    } as unknown as S3Service;

    await new ScanSweepJob(makePrisma(client), s3, makeAudit()).run();
    expect(client.query).toHaveBeenNthCalledWith(3, expect.any(String), ['CLEAN', 'good']);
    expect(client.release).toHaveBeenCalled();
  });

  it('swallows top-level failures without throwing (job must not crash the app)', async () => {
    const client: MockClient = {
      query: jest.fn().mockRejectedValue(new Error('db down')),
      release: jest.fn(),
    };
    await expect(
      new ScanSweepJob(makePrisma(client), makeS3({}), makeAudit()).run(),
    ).resolves.toBeUndefined();
    expect(client.release).toHaveBeenCalled();
  });
});
