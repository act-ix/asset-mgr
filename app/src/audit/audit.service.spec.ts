import type { PoolClient } from 'pg';
import { auditContext } from './audit-context';
import { AuditService, changedFields, redactSecrets } from './audit.service';

describe('redactSecrets (P3-08, NFR-206)', () => {
  it('replaces secret-named keys at any depth', () => {
    expect(
      redactSecrets({
        name: 'ok',
        clientSecret: 'oops',
        nested: { api_key: 'oops', list: [{ password: 'oops', keep: 1 }] },
      }),
    ).toEqual({
      name: 'ok',
      clientSecret: '[REDACTED]',
      nested: { api_key: '[REDACTED]', list: [{ password: '[REDACTED]', keep: 1 }] },
    });
  });

  it('passes primitives and arrays through', () => {
    expect(redactSecrets('x')).toBe('x');
    expect(redactSecrets([1, 2])).toEqual([1, 2]);
    expect(redactSecrets(null)).toBeNull();
  });
});

describe('changedFields', () => {
  it('keeps only fields that differ', () => {
    expect(changedFields({ a: 1, b: 'same', c: [1] }, { a: 2, b: 'same', c: [1, 2] })).toEqual({
      before: { a: 1, c: [1] },
      after: { a: 2, c: [1, 2] },
    });
  });

  it('includes added and removed keys', () => {
    expect(changedFields({ gone: 1 }, { added: 2 })).toEqual({
      before: { gone: 1, added: undefined },
      after: { gone: undefined, added: 2 },
    });
  });

  it('returns non-object values unchanged', () => {
    expect(changedFields('a', 'b')).toEqual({ before: 'a', after: 'b' });
  });
});

describe('AuditService.record', () => {
  it('writes one parameterized INSERT with actor/IP from the ALS context and a redacted diff', async () => {
    const query = jest.fn(() => Promise.resolve({}));
    const client = { query } as unknown as PoolClient;
    const service = new AuditService();

    await auditContext.run({ actorId: 'actor-1', sourceIp: '10.0.0.9' }, () =>
      service.record(client, {
        action: 'user.preferences_update',
        entityType: 'user',
        entityId: 'user-1',
        before: { theme: 'system', apiToken: 'old' },
        after: { theme: 'dark', apiToken: 'new' },
      }),
    );

    expect(query).toHaveBeenCalledTimes(1);
    const [sql, params] = query.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql).toMatch(/INSERT INTO audit_log/);
    expect(params[0]).toBe('actor-1');
    expect(params[1]).toBe('user.preferences_update');
    expect(params[6]).toBe('10.0.0.9');
    expect(JSON.parse(params[4] as string)).toEqual({ theme: 'system', apiToken: '[REDACTED]' });
    expect(JSON.parse(params[5] as string)).toEqual({ theme: 'dark', apiToken: '[REDACTED]' });
  });

  it('tolerates a missing context (system-initiated mutations)', async () => {
    const query = jest.fn(() => Promise.resolve({}));
    const client = { query } as unknown as PoolClient;

    await new AuditService().record(client, { action: 'job.run', entityType: 'system' });
    const [, params] = query.mock.calls[0] as unknown as [string, unknown[]];
    expect(params[0]).toBeNull();
    expect(params[6]).toBeNull();
  });
});
