/**
 * Container entrypoint (P2-03, D§15.3 / D§8): database role bootstrap →
 * `prisma migrate deploy` → server start. Any failure exits non-zero, so the
 * task never passes its health check and the ECS deployment circuit breaker
 * rolls back to the previous task revision (the AC: a failing migration
 * leaves the previous version serving traffic).
 *
 * Role separation (D§8): migrations run as `app_migrate` (DDL, owns all
 * objects); the server runs as `app_runtime` (DML only — no DDL, and the
 * P4-01 audit_log migration revokes UPDATE/DELETE on audit_log from it,
 * NFR-206). Role passwords live in the `${SECRETS_PREFIX}/db-roles` secret:
 * generated here on first boot (verify-or-create, D§13a idempotency rule)
 * and written via the task role's PutSecretValue — never logged, never in
 * Terraform. The RDS-managed master credential (DB_CREDENTIALS_JSON,
 * injected by ECS) is used only for this bootstrap, never by the server.
 *
 * Local mode (docker compose / dev): DB_CREDENTIALS_JSON is absent —
 * migrations and the server both use DATABASE_URL as-is (the compose
 * Postgres user owns the database; role separation is an AWS concern).
 */
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import { logger } from './common/logging/logger';

// RDS global CA bundle baked into the image (Dockerfile) — database TLS is
// fully verified, not just encrypted (NFR-221).
const RDS_CA_PATH = join(process.cwd(), 'rds-ca.pem');

interface DbRolePasswords {
  migrate_password: string;
  app_password: string;
}

const MIGRATE_ROLE = 'app_migrate';
const RUNTIME_ROLE = 'app_runtime';

/**
 * TLS params differ by consumer: node-postgres understands
 * `sslmode=verify-full` and reads the CA bundle from `sslrootcert`. The
 * Prisma schema engine only accepts prefer/disable/require and spells
 * verification `sslaccept=strict`; it ignores `sslrootcert` entirely and
 * its `sslcert` loads only the FIRST certificate of a multi-cert file, so
 * neither param can carry the 100+-cert RDS global bundle. The engine's CA
 * source is instead the OpenSSL trust store, overridable via SSL_CERT_FILE
 * — which migrateDeploy points at the baked bundle (verified: wrong-CA and
 * wrong-hostname handshakes are rejected under sslaccept=strict).
 */
function buildUrl(user: string, password: string, ssl?: 'pg' | 'prisma'): string {
  const host = process.env.DB_HOST!;
  const port = process.env.DB_PORT ?? '5432';
  const name = process.env.DB_NAME!;
  const auth = `${encodeURIComponent(user)}:${encodeURIComponent(password)}`;
  const ca = encodeURIComponent(RDS_CA_PATH);
  const params =
    ssl === 'pg'
      ? `?sslmode=verify-full&sslrootcert=${ca}`
      : ssl === 'prisma'
        ? `?sslmode=require&sslaccept=strict`
        : '';
  return `postgresql://${auth}@${host}:${port}/${name}${params}`;
}

/**
 * Verify-or-create a JSON secret under the app prefix (D§13a idempotency
 * rule): return the existing value when every expected key is present;
 * otherwise mint via `generate` and store it. Values are never logged.
 */
async function ensureJsonSecret<T extends Record<string, string>>(
  name: string,
  keys: readonly (keyof T)[],
  generate: () => T,
): Promise<T> {
  const { SecretsManagerClient, GetSecretValueCommand, PutSecretValueCommand } =
    await import('@aws-sdk/client-secrets-manager');
  const sm = new SecretsManagerClient({});
  const secretId = `${process.env.SECRETS_PREFIX!}/${name}`;

  try {
    const current = await sm.send(new GetSecretValueCommand({ SecretId: secretId }));
    if (current.SecretString) {
      const parsed = JSON.parse(current.SecretString) as Partial<T>;
      if (keys.every((k) => typeof parsed[k] === 'string' && parsed[k])) {
        return parsed as T;
      }
    }
  } catch (err) {
    // Empty shell secrets (P1-06) have no version yet — that is the
    // first-boot path, not an error.
    if ((err as { name?: string }).name !== 'ResourceNotFoundException') throw err;
  }

  const generated = generate();
  await sm.send(
    new PutSecretValueCommand({ SecretId: secretId, SecretString: JSON.stringify(generated) }),
  );
  logger.info({ secretId }, 'secret initialized (first boot)');
  return generated;
}

/** Read the db-roles secret; generate and store passwords on first boot. */
function ensureRolePasswords(): Promise<DbRolePasswords> {
  return ensureJsonSecret<Record<keyof DbRolePasswords, string>>(
    'db-roles',
    ['migrate_password', 'app_password'],
    () => ({
      migrate_password: randomBytes(24).toString('base64url'),
      app_password: randomBytes(24).toString('base64url'),
    }),
  );
}

/**
 * Session-cookie signing secret (P3-01, D§7.2): resolved from Secrets
 * Manager before the app loads. Minted on first boot with the same
 * verify-or-create semantics the setup wizard uses (FR-183); the wizard /
 * System Settings can rotate it later.
 */
async function ensureSessionSecret(): Promise<string> {
  const { value } = await ensureJsonSecret<{ value: string }>('session-secret', ['value'], () => ({
    value: randomBytes(48).toString('base64url'),
  }));
  return value;
}

/** Verify-or-create the migrate/runtime roles and their grant scaffolding.
 *  Idempotent: safe under concurrent old/new task boots during a deploy. */
async function bootstrapRoles(passwords: DbRolePasswords): Promise<void> {
  const master = JSON.parse(process.env.DB_CREDENTIALS_JSON!) as {
    username: string;
    password: string;
  };
  const client = new Client({
    connectionString: buildUrl(master.username, master.password),
    // Verified TLS against the baked RDS CA bundle (rds.force_ssl=1, NFR-221).
    ssl: { ca: readFileSync(RDS_CA_PATH, 'utf8') },
    connectionTimeoutMillis: 10_000,
  });
  await client.connect();
  try {
    const ensureRole = async (role: string, password: string): Promise<void> => {
      // Identifiers are compile-time constants; only the password needs
      // quoting (CREATE/ALTER ROLE cannot take bind parameters).
      const pw = client.escapeLiteral(password);
      await client.query(`
        DO $$ BEGIN
          CREATE ROLE ${role} LOGIN PASSWORD ${pw};
        EXCEPTION WHEN duplicate_object THEN
          ALTER ROLE ${role} LOGIN PASSWORD ${pw};
        END $$;`);
    };
    await ensureRole(MIGRATE_ROLE, passwords.migrate_password);
    await ensureRole(RUNTIME_ROLE, passwords.app_password);

    const db = client.escapeIdentifier(process.env.DB_NAME!);
    // Trusted extensions need CREATE on the database, which app_migrate does
    // not have — install them here on the master connection (idempotent).
    await client.query('CREATE EXTENSION IF NOT EXISTS citext');
    await client.query(`GRANT CONNECT ON DATABASE ${db} TO ${MIGRATE_ROLE}, ${RUNTIME_ROLE}`);
    await client.query(`GRANT USAGE, CREATE ON SCHEMA public TO ${MIGRATE_ROLE}`);
    await client.query(`GRANT USAGE ON SCHEMA public TO ${RUNTIME_ROLE}`);
    // Membership lets the master session set default privileges FOR the
    // migrate role; future tables/sequences it creates become usable by the
    // runtime role without per-migration GRANTs. DELETE is granted broadly
    // (sessions cleanup etc.); the audit_log migration (P4-01) revokes
    // UPDATE/DELETE on audit_log specifically (NFR-206).
    await client.query(`GRANT ${MIGRATE_ROLE} TO CURRENT_USER`);
    await client.query(`
      ALTER DEFAULT PRIVILEGES FOR ROLE ${MIGRATE_ROLE} IN SCHEMA public
        GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${RUNTIME_ROLE}`);
    await client.query(`
      ALTER DEFAULT PRIVILEGES FOR ROLE ${MIGRATE_ROLE} IN SCHEMA public
        GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO ${RUNTIME_ROLE}`);
  } finally {
    await client.end();
  }
}

/** Run `prisma migrate deploy`; a non-zero exit aborts the boot. */
function migrateDeploy(databaseUrl: string): Promise<void> {
  const migrationsDir = join(process.cwd(), 'prisma', 'migrations');
  const hasMigrations =
    existsSync(migrationsDir) && readdirSync(migrationsDir).some((entry) => !entry.startsWith('.'));
  if (!hasMigrations) {
    logger.info('no migrations present yet (pre-P4-01) — skipping migrate deploy');
    return Promise.resolve();
  }

  return new Promise((resolve, reject) => {
    // Distroless has no shell: spawn the CLI entry with the running node.
    const cli = join(process.cwd(), 'node_modules', 'prisma', 'build', 'index.js');
    const child = spawn(process.execPath, [cli, 'migrate', 'deploy'], {
      stdio: 'inherit',
      // SSL_CERT_FILE makes OpenSSL (inside the schema engine) trust the
      // full baked RDS bundle; see buildUrl for why the URL params can't.
      // Guarded for local dev runs where the bundle is not on disk.
      env: {
        ...process.env,
        DATABASE_URL: databaseUrl,
        ...(existsSync(RDS_CA_PATH) ? { SSL_CERT_FILE: RDS_CA_PATH } : {}),
      },
    });
    child.on('error', reject);
    child.on('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`prisma migrate deploy exited with ${code}`)),
    );
  });
}

async function start(): Promise<void> {
  if (process.env.DB_CREDENTIALS_JSON) {
    // AWS mode: bootstrap roles, migrate as app_migrate, serve as app_runtime.
    const passwords = await ensureRolePasswords();
    await bootstrapRoles(passwords);
    await migrateDeploy(buildUrl(MIGRATE_ROLE, passwords.migrate_password, 'prisma'));
    process.env.DATABASE_URL = buildUrl(RUNTIME_ROLE, passwords.app_password, 'pg');
    process.env.SESSION_SECRET = await ensureSessionSecret();
    logger.info('boot sequence complete (roles verified, migrations applied)');
  } else {
    // Local mode: single compose user owns the database.
    await migrateDeploy(process.env.DATABASE_URL ?? 'postgresql://app:app@localhost:5432/assetmgr');
  }
  await import('./main');
}

start().catch((err: unknown) => {
  // Fail the task start — ECS circuit breaker rolls back (D§15.3).
  logger.fatal({ err: err instanceof Error ? err : new Error(String(err)) }, 'boot failed');
  process.exit(1);
});
