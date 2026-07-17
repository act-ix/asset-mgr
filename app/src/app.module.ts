import { Module } from '@nestjs/common';
import { ServeStaticModule } from '@nestjs/serve-static';
import { join } from 'node:path';
import { HealthModule } from './health/health.module';
import { PrismaModule } from './prisma/prisma.module';

@Module({
  imports: [
    // Compiled SPA (web/dist) served for all non-API routes with an
    // index.html fallback for client-side routing (D§3, P0-03 AC).
    ServeStaticModule.forRoot({
      rootPath: join(__dirname, '..', 'web', 'dist'),
      exclude: ['/api/{*path}', '/healthz', '/readyz'],
    }),
    PrismaModule,
    HealthModule,
  ],
})
export class AppModule {}
