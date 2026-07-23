import { Module } from '@nestjs/common';
import { ConfigModule } from '../config/config.module';
import { PrismaModule } from '../prisma/prisma.module';
import { SecretStoreModule } from '../settings/secret-store.module';
import { DIRECTORY_CLIENT, GoogleDirectoryClient } from './directory-client';
import { EmployeesController } from './employees.controller';
import { WorkspaceSyncService } from './workspace-sync.service';

/**
 * Google Workspace sync + employees typeahead (P8-03, FR-170–172, D§9).
 * Tests override DIRECTORY_CLIENT with an in-memory fixture client.
 */
@Module({
  imports: [PrismaModule, ConfigModule, SecretStoreModule],
  controllers: [EmployeesController],
  providers: [WorkspaceSyncService, { provide: DIRECTORY_CLIENT, useClass: GoogleDirectoryClient }],
  exports: [WorkspaceSyncService],
})
export class WorkspaceModule {}
