import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { AuditModule } from '../audit/audit.module';
import { ConfigModule } from '../config/config.module';
import { EmailModule } from '../email/email.module';
import { S3Module } from '../s3/s3.module';
import { NotificationGenerationJob } from './notification-generation.job';
import { ScanSweepJob } from './scan-sweep.job';
import { SessionCleanupJob } from './session-cleanup.job';

/** Scheduled jobs (advisory-locked, idempotent — AGENTS §5). */
@Module({
  imports: [ScheduleModule.forRoot(), S3Module, AuditModule, ConfigModule, EmailModule],
  providers: [SessionCleanupJob, ScanSweepJob, NotificationGenerationJob],
  exports: [ScanSweepJob, NotificationGenerationJob],
})
export class JobsModule {}
