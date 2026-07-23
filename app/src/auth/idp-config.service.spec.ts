import type { ConfigService } from '../config/config.service';
import type { PrismaService } from '../prisma/prisma.service';
import { IdpConfigService } from './idp-config.service';
import type { SecretStore } from '../settings/secret-store';

/** Store with nothing in it — specs drive secrets via the .env fallback. */
const emptyStore: SecretStore = {
  put: () => Promise.resolve(),
  read: () => Promise.resolve(null),
  metadata: () => Promise.resolve({ configured: false, lastFour: null, updatedAt: null }),
};

jest.mock('openid-client', () => ({
  discovery: jest.fn((url: URL, clientId: string) =>
    Promise.resolve({ issuer: url.href, clientId }),
  ),
}));

const discovery = jest.requireMock<{ discovery: jest.Mock }>('openid-client').discovery;

function makePrisma(value: unknown): { prisma: PrismaService; set: (v: unknown) => void } {
  let current = value;
  const prisma = {
    query: jest.fn(() =>
      Promise.resolve(
        current === null ? { rowCount: 0, rows: [] } : { rowCount: 1, rows: [{ value: current }] },
      ),
    ),
  } as unknown as PrismaService;
  return { prisma, set: (v) => (current = v) };
}

function makeConfig(secret: () => string | undefined): ConfigService {
  return {
    isAws: false,
    secretsPrefix: undefined,
    localIdpClientSecret: () => secret(),
  } as unknown as ConfigService;
}

describe('IdpConfigService (P3-02, D§7.1 / FR-180 #6)', () => {
  beforeEach(() => discovery.mockClear());

  it('returns null when no idp_config setting exists (boot-without-IdP, setup mode)', async () => {
    const { prisma } = makePrisma(null);
    const service = new IdpConfigService(
      makeConfig(() => 'secret'),
      prisma,
      emptyStore,
    );
    expect(await service.resolve('google')).toBeNull();
  });

  it('returns null when the provider has config but no client secret yet', async () => {
    const { prisma } = makePrisma({ google: { clientId: 'cid-1' } });
    const service = new IdpConfigService(
      makeConfig(() => undefined),
      prisma,
      emptyStore,
    );
    expect(await service.resolve('google')).toBeNull();
  });

  it('resolves Google with issuer, hd, and a discovered configuration', async () => {
    const { prisma } = makePrisma({ google: { clientId: 'cid-1', hd: 'example.com' } });
    const service = new IdpConfigService(
      makeConfig(() => 'secret'),
      prisma,
      emptyStore,
    );
    const resolved = await service.resolve('google');

    expect(resolved).toMatchObject({
      idp: 'google',
      issuer: 'https://accounts.google.com',
      clientId: 'cid-1',
      hd: 'example.com',
    });
    expect(discovery).toHaveBeenCalledTimes(1);
  });

  it('builds the tenant-specific Microsoft issuer (never common)', async () => {
    const { prisma } = makePrisma({ microsoft: { clientId: 'cid-ms', tenantId: 'tenant-1' } });
    const service = new IdpConfigService(
      makeConfig(() => 'secret'),
      prisma,
      emptyStore,
    );
    const resolved = await service.resolve('microsoft');

    expect(resolved?.issuer).toBe('https://login.microsoftonline.com/tenant-1/v2.0');
  });

  it('caches discovery for an unchanged config', async () => {
    const { prisma } = makePrisma({ google: { clientId: 'cid-1' } });
    const service = new IdpConfigService(
      makeConfig(() => 'secret'),
      prisma,
      emptyStore,
    );
    await service.resolve('google');
    await service.resolve('google');
    expect(discovery).toHaveBeenCalledTimes(1);
  });

  it('AC: a config change takes effect without a restart', async () => {
    const { prisma, set } = makePrisma({ google: { clientId: 'cid-old' } });
    const service = new IdpConfigService(
      makeConfig(() => 'secret'),
      prisma,
      emptyStore,
    );

    expect((await service.resolve('google'))?.clientId).toBe('cid-old');
    set({ google: { clientId: 'cid-new' } });
    expect((await service.resolve('google'))?.clientId).toBe('cid-new');
    expect(discovery).toHaveBeenCalledTimes(2);
    expect(discovery).toHaveBeenLastCalledWith(expect.any(URL), 'cid-new', 'secret');
  });

  it('a secret change also misses the cache (rediscovery with new credentials)', async () => {
    const { prisma } = makePrisma({ google: { clientId: 'cid-1' } });
    let secret = 'secret-old';
    const service = new IdpConfigService(
      makeConfig(() => secret),
      prisma,
      emptyStore,
    );

    await service.resolve('google');
    secret = 'secret-new';
    await service.resolve('google');
    expect(discovery).toHaveBeenCalledTimes(2);
  });

  it('invalidate() forces full re-resolution', async () => {
    const { prisma } = makePrisma({ google: { clientId: 'cid-1' } });
    const service = new IdpConfigService(
      makeConfig(() => 'secret'),
      prisma,
      emptyStore,
    );
    await service.resolve('google');
    service.invalidate();
    await service.resolve('google');
    expect(discovery).toHaveBeenCalledTimes(2);
  });

  it('rejects a malformed idp_config document (treated as not configured)', async () => {
    const { prisma } = makePrisma({ google: { clientId: '' }, unexpected: true });
    const service = new IdpConfigService(
      makeConfig(() => 'secret'),
      prisma,
      emptyStore,
    );
    expect(await service.resolve('google')).toBeNull();
  });
});
