import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { AuditModule } from '../audit/audit.module';
import { ConfigModule } from '../config/config.module';
import { EmailModule } from '../email/email.module';
import { S3Module } from '../s3/s3.module';
import { SecretStoreModule } from '../settings/secret-store.module';
import { LogExportJob } from './log-export.job';
import { NotificationGenerationJob } from './notification-generation.job';
import { ScanSweepJob } from './scan-sweep.job';
import { SessionCleanupJob } from './session-cleanup.job';

/** Scheduled jobs (advisory-locked, idempotent — AGENTS §5). */
@Module({
  imports: [
    ScheduleModule.forRoot(),
    S3Module,
    AuditModule,
    ConfigModule,
    EmailModule,
    SecretStoreModule,
  ],
  providers: [SessionCleanupJob, ScanSweepJob, NotificationGenerationJob, LogExportJob],
  exports: [ScanSweepJob, NotificationGenerationJob, LogExportJob],
})
export class JobsModule {}
