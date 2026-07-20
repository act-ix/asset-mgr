import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Pool, PoolClient, QueryResult } from 'pg';
import { logger } from '../common/logging/logger';
import { ConfigService } from '../config/config.service';

const SLOW_QUERY_MS = 500; // NFR-226: warn on queries over 500 ms

/**
 * Database access service. Wraps a pg Pool now; the Prisma 7 client
 * (generated from prisma/schema.prisma via the @prisma/adapter-pg driver
 * adapter) attaches here when the first models land in P4-01. Connection
 * is lazy so the app boots without a database and /readyz reports 503
 * until one is reachable (P0-02 AC).
 */
@Injectable()
export class PrismaService implements OnModuleDestroy {
  /** Shared pool — also consumed by the session store (P3-01) and jobs that
   *  need a pinned connection (advisory locks). */
  readonly pool: Pool;

  constructor(config: ConfigService) {
    this.pool = new Pool({
      connectionString: config.databaseUrl,
      connectionTimeoutMillis: 2000,
    });
  }

  /** All SQL goes through here so slow queries are warn-logged (NFR-226).
   *  Values are always parameterized — never interpolated (NFR-200). */
  async query(text: string, values: unknown[] = []): Promise<QueryResult> {
    const started = process.hrtime.bigint();
    try {
      return await this.pool.query(text, values);
    } finally {
      const ms = Number(process.hrtime.bigint() - started) / 1e6;
      if (ms > SLOW_QUERY_MS) {
        logger.warn({ query: text, ms: Math.round(ms * 100) / 100 }, 'slow_query');
      }
    }
  }

  /** Run `fn` inside one transaction on a pinned client. Mutations that
   *  write audit rows use this so the row commits/rolls back with the
   *  change it describes (NFR-206, D§4.2). */
  async transaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async isReady(): Promise<boolean> {
    try {
      await this.query('SELECT 1');
      return true;
    } catch {
      return false;
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}
