import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadEnv } from './config.service';

describe('loadEnv (P2-04, D§13)', () => {
  const noEnvFile = join(tmpdir(), 'does-not-exist.env');

  it('applies local defaults when nothing is set', () => {
    const env = loadEnv({}, noEnvFile);
    expect(env.PORT).toBe(3000);
    expect(env.NODE_ENV).toBe('development');
    expect(env.DATABASE_URL).toContain('localhost');
    expect(env.SECRETS_PREFIX).toBeUndefined();
  });

  it('accepts the AWS-shaped environment (non-secret values only)', () => {
    const env = loadEnv(
      {
        NODE_ENV: 'production',
        PORT: '3000',
        DATABASE_URL: 'postgresql://app_runtime:pw@db.internal:5432/assetmgr',
        SESSION_SECRET: 's'.repeat(32), // resolved by the boot entrypoint (P3-01)
        SECRETS_PREFIX: 'asset-mgr/dev',
        AWS_REGION: 'us-east-1',
      },
      noEnvFile,
    );
    expect(env.SECRETS_PREFIX).toBe('asset-mgr/dev');
    expect(env.PORT).toBe(3000);
  });

  it('refuses to boot in production without an explicit SESSION_SECRET (D§7.2)', () => {
    expect(() => loadEnv({ NODE_ENV: 'production' }, noEnvFile)).toThrow(/SESSION_SECRET/);
  });

  it('rejects invalid values naming the field but never the value', () => {
    expect(() => loadEnv({ PORT: 'not-a-port' }, noEnvFile)).toThrow(
      /invalid runtime configuration: PORT$/,
    );
    expect(() => loadEnv({ PORT: 'not-a-port' }, noEnvFile)).not.toThrow(/not-a-port/);
  });

  describe('.env fallback (local dev only)', () => {
    let dir: string;

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'cfg-'));
    });

    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
      delete process.env.CONFIG_SPEC_PROBE_PORT;
    });

    it('loads .env in development without overriding real env vars', () => {
      const file = join(dir, '.env');
      writeFileSync(file, 'PORT=4444\nDATABASE_URL=postgresql://file@localhost:5432/file\n');
      const env = loadEnv({ DATABASE_URL: 'postgresql://real@localhost:5432/real' }, file);
      expect(env.PORT).toBe(4444); // from the file
      expect(env.DATABASE_URL).toContain('real'); // real env wins
    });

    it('treats empty-string env values as unset (copied .env.example shape)', () => {
      const env = loadEnv({ PORT: '', DATABASE_URL: '' }, noEnvFile);
      expect(env.PORT).toBe(3000);
      expect(env.DATABASE_URL).toContain('localhost');
    });

    it('never reads .env when NODE_ENV=production', () => {
      const file = join(dir, '.env');
      writeFileSync(file, 'PORT=5555\n');
      const env = loadEnv({ NODE_ENV: 'production', SESSION_SECRET: 's'.repeat(32) }, file);
      expect(env.PORT).toBe(3000);
    });
  });
});
