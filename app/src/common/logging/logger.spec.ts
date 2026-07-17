import { Writable } from 'node:stream';
import { buildLogger } from './logger';
import { traceContext } from '../tracing/trace-context';

function captureLogger(): { lines: string[]; logger: ReturnType<typeof buildLogger> } {
  const lines: string[] = [];
  const sink = new Writable({
    write(chunk: Buffer, _enc, cb) {
      lines.push(chunk.toString());
      cb();
    },
  });
  return { lines, logger: buildLogger(sink) };
}

describe('logger (NFR-225)', () => {
  it('redacts secrets, tokens, session IDs, and buyer contact details in config, not call sites', () => {
    const { lines, logger } = captureLogger();
    logger.info({
      password: 'hunter2-not-real',
      clientSecret: 'oidc-secret-not-real',
      sessionId: 'sess-123',
      buyerEmail: 'buyer@example.com',
      nested: { accessToken: 'tok-not-real', buyerPhone: '555-0100' },
      safe: 'visible',
    });
    const line = lines.join('');
    expect(line).not.toContain('hunter2-not-real');
    expect(line).not.toContain('oidc-secret-not-real');
    expect(line).not.toContain('sess-123');
    expect(line).not.toContain('buyer@example.com');
    expect(line).not.toContain('tok-not-real');
    expect(line).not.toContain('555-0100');
    expect(line).toContain('[REDACTED]');
    expect(line).toContain('visible');
  });

  it('stamps every log line with the active traceId', () => {
    const { lines, logger } = captureLogger();
    traceContext.run({ traceId: 'trace-abc-123' }, () => {
      logger.info('inside request');
      logger.warn({ extra: 1 }, 'still inside');
    });
    const parsed = lines.map((l) => JSON.parse(l) as { traceId?: string });
    expect(parsed).toHaveLength(2);
    for (const entry of parsed) {
      expect(entry.traceId).toBe('trace-abc-123');
    }
  });
});
