import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { PrismaModule } from '../prisma/prisma.module';
import {
  ManufacturerSettingsController,
  ManufacturersController,
} from './manufacturers.controller';
import { ManufacturersService } from './manufacturers.service';

/** Manufacturer list: dropdown source + System Settings management (P4-02, FR-102). */
@Module({
  imports: [PrismaModule, AuditModule],
  controllers: [ManufacturersController, ManufacturerSettingsController],
  providers: [ManufacturersService],
  exports: [ManufacturersService],
})
export class ManufacturersModule {}
