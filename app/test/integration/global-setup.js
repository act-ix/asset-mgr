/**
 * Integration-suite bootstrap: apply Prisma migrations to the local compose
 * database before any suite runs — the same `migrate deploy` path the
 * container entrypoint uses (P2-03), so the suite also proves migrations
 * apply cleanly to an already-migrated database.
 */
const { execSync } = require('node:child_process');
const { join } = require('node:path');

module.exports = () => {
  execSync('npx prisma migrate deploy', {
    cwd: join(__dirname, '..', '..'),
    stdio: 'inherit',
    env: {
      ...process.env,
      DATABASE_URL: process.env.DATABASE_URL ?? 'postgresql://app:app@localhost:5432/assetmgr',
    },
  });
};
