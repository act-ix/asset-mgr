// Prisma 7 CLI config (P2-03). The CLI (migrate deploy at container boot)
// connects with whatever DATABASE_URL the entrypoint provides — the
// app_migrate role in AWS, the compose user locally. The runtime client
// never reads this file; it uses @prisma/adapter-pg with its own URL.
import { defineConfig, env } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  datasource: {
    url: env('DATABASE_URL'),
  },
});
