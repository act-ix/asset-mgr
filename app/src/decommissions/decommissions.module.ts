import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { PrismaModule } from '../prisma/prisma.module';
import { DecommissionsController } from './decommissions.controller';
import { DecommissionsService } from './decommissions.service';

/** Decommission workflow module (P8-01, FR-150–156). */
@Module({
  imports: [PrismaModule, AuditModule],
  controllers: [DecommissionsController],
  providers: [DecommissionsService],
  exports: [DecommissionsService],
})
export class DecommissionsModule {}
