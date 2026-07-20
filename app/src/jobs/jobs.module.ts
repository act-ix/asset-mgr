import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { SessionCleanupJob } from './session-cleanup.job';

/** Scheduled jobs (advisory-locked, idempotent — AGENTS §5). */
@Module({
  imports: [ScheduleModule.forRoot()],
  providers: [SessionCleanupJob],
})
export class JobsModule {}
