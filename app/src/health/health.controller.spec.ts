import { ServiceUnavailableException } from '@nestjs/common';
import { HealthController } from './health.controller';
import { PrismaService } from '../prisma/prisma.service';

describe('HealthController', () => {
  const controllerWith = (ready: boolean): HealthController =>
    new HealthController({
      isReady: jest.fn().mockResolvedValue(ready),
    } as unknown as PrismaService);

  it('healthz reports ok without touching dependencies', () => {
    expect(controllerWith(false).healthz()).toEqual({ status: 'ok' });
  });

  it('readyz returns ready when the database answers', async () => {
    await expect(controllerWith(true).readyz()).resolves.toEqual({ status: 'ready' });
  });

  it('readyz throws 503 when the database is unreachable (P0-02 AC)', async () => {
    await expect(controllerWith(false).readyz()).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});
