import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { ServeStaticModule } from '@nestjs/serve-static';
import { join } from 'node:path';
import { AssetsModule } from './assets/assets.module';
import { AttachmentsModule } from './attachments/attachments.module';
import { ClientErrorsModule } from './client-errors/client-errors.module';
import { ConfigModule } from './config/config.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { DecommissionsModule } from './decommissions/decommissions.module';
import { AuditModule } from './audit/audit.module';
import { AuthModule } from './auth/auth.module';
import { JobsModule } from './jobs/jobs.module';
import { NotificationsModule } from './notifications/notifications.module';
import { SessionModule } from './auth/session.module';
import { ProblemDetailsFilter } from './common/errors/problem-details.filter';
import { LatencyInterceptor } from './common/observability/latency.interceptor';
import { TraceMiddleware } from './common/tracing/trace.middleware';
import { HealthModule } from './health/health.module';
import { ManufacturersModule } from './manufacturers/manufacturers.module';
import { PrismaModule } from './prisma/prisma.module';
import { ReportsModule } from './reports/reports.module';
import { WorkspaceModule } from './workspace/workspace.module';
import { SchedulesModule } from './schedules/schedules.module';
import { SecretStoreModule } from './settings/secret-store.module';
import { SettingsModule } from './settings/settings.module';
import { SetupModule } from './setup/setup.module';

@Module({
  imports: [
    // Compiled SPA (web/dist) served for all non-API routes with an
    // index.html fallback for client-side routing (D§3, P0-03 AC).
    ServeStaticModule.forRoot({
      rootPath: join(__dirname, '..', 'web', 'dist'),
      exclude: ['/api/{*path}', '/healthz', '/readyz'],
    }),
    ConfigModule,
    PrismaModule,
    SecretStoreModule,
    SessionModule,
    AuditModule,
    AuthModule,
    JobsModule,
    HealthModule,
    AssetsModule,
    AttachmentsModule,
    NotificationsModule,
    DashboardModule,
    DecommissionsModule,
    ReportsModule,
    WorkspaceModule,
    ClientErrorsModule,
    ManufacturersModule,
    SchedulesModule,
    SettingsModule,
    SetupModule,
  ],
  providers: [
    // Global error contract + request observability (P0-07, NFR-215/225/226).
    { provide: APP_FILTER, useClass: ProblemDetailsFilter },
    { provide: APP_INTERCEPTOR, useClass: LatencyInterceptor },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(TraceMiddleware).forRoutes('{*path}');
  }
}
