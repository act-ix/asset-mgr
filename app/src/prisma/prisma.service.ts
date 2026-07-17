import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Pool } from 'pg';

/**
 * Database access service. Wraps a pg Pool now; the Prisma 7 client
 * (generated from prisma/schema.prisma via the @prisma/adapter-pg driver
 * adapter) attaches here when the first models land in P4-01. Connection
 * is lazy so the app boots without a database and /readyz reports 503
 * until one is reachable (P0-02 AC).
 */
@Injectable()
export class PrismaService implements OnModuleDestroy {
  private readonly pool = new Pool({
    connectionString:
      process.env.DATABASE_URL ??
      'postgresql://app:app@localhost:5432/assetmgr',
    connectionTimeoutMillis: 2000,
  });

  async isReady(): Promise<boolean> {
    try {
      await this.pool.query('SELECT 1');
      return true;
    } catch {
      return false;
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}
