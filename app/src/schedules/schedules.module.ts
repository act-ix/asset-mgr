import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { PrismaModule } from '../prisma/prisma.module';
import {
  BulkScheduleController,
  CategorySchedulesController,
  SchedulesController,
} from './schedules.controller';
import { SchedulesService } from './schedules.service';

/** Depreciation schedules: CRUD, category assignment, bulk apply (P4-09, FR-112). */
@Module({
  imports: [PrismaModule, AuditModule],
  controllers: [SchedulesController, CategorySchedulesController, BulkScheduleController],
  providers: [SchedulesService],
  exports: [SchedulesService],
})
export class SchedulesModule {}
