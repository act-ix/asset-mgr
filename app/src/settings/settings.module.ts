import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { ConfigModule } from '../config/config.module';
import { PrismaModule } from '../prisma/prisma.module';
import { WorkspaceModule } from '../workspace/workspace.module';
import { ConnectionProbes } from './connection-probes';
import { IntegrationSettingsService } from './integration-settings.service';
import { IntegrationsController } from './integrations.controller';
import { LogDestinationProvisioner } from './log-destination-provisioner';

/** System Settings — integrations (P8-04, FR-180/181/182, D§13). The
 *  SECRET_STORE token comes from the global SecretStoreModule. */
@Module({
  imports: [PrismaModule, ConfigModule, AuditModule, WorkspaceModule, AuthModule],
  controllers: [IntegrationsController],
  providers: [IntegrationSettingsService, ConnectionProbes, LogDestinationProvisioner],
  exports: [IntegrationSettingsService],
})
export class SettingsModule {}
