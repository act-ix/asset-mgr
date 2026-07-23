import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { ConfigModule } from '../config/config.module';
import { PrismaModule } from '../prisma/prisma.module';
import { WorkspaceModule } from '../workspace/workspace.module';
import { ApplicationSettingsController } from './application-settings.controller';
import { ApplicationSettingsService } from './application-settings.service';
import { ConnectionProbes } from './connection-probes';
import { IntegrationSettingsService } from './integration-settings.service';
import { IntegrationsController } from './integrations.controller';
import { LogDestinationProvisioner } from './log-destination-provisioner';

/** System Settings — integrations (P8-04, FR-180/181/182, D§13). The
 *  SECRET_STORE token comes from the global SecretStoreModule. */
@Module({
  imports: [PrismaModule, ConfigModule, AuditModule, WorkspaceModule, AuthModule],
  controllers: [IntegrationsController, ApplicationSettingsController],
  providers: [
    IntegrationSettingsService,
    ApplicationSettingsService,
    ConnectionProbes,
    LogDestinationProvisioner,
  ],
  exports: [IntegrationSettingsService, ApplicationSettingsService],
})
export class SettingsModule {}
