import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { AuditModule } from '../audit/audit.module';
import { ConfigModule } from '../config/config.module';
import { PrismaModule } from '../prisma/prisma.module';
import { SecretStoreModule } from '../settings/secret-store.module';
import { SettingsModule } from '../settings/settings.module';
import { SetupController } from './setup.controller';
import { defaultStsClient, SetupCredentialStore, STS_CLIENT } from './setup-credentials';
import { SetupModeGuard } from './setup-mode.guard';
import { SetupProvisioners, defaultMigrationRunner, MIGRATION_RUNNER } from './setup-provisioners';
import { SetupStateService } from './setup-state.service';
import { SetupTokenService } from './setup-token.service';
import { SetupService } from './setup.service';

/**
 * First-run setup workflow (P8-09, FR-183, D§13a). The throttler backs the
 * token gate's 5 attempts/min limit; SetupModeGuard runs after the auth
 * guards (AuthModule registers first in AppModule) and refuses non-exempt
 * API routes while setup mode is active.
 */
@Module({
  imports: [
    ConfigModule,
    PrismaModule,
    AuditModule,
    SecretStoreModule,
    SettingsModule,
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 5 }]),
  ],
  controllers: [SetupController],
  providers: [
    SetupService,
    SetupStateService,
    SetupTokenService,
    SetupProvisioners,
    SetupCredentialStore,
    { provide: STS_CLIENT, useValue: defaultStsClient },
    { provide: MIGRATION_RUNNER, useValue: defaultMigrationRunner },
    { provide: APP_GUARD, useClass: SetupModeGuard },
  ],
  exports: [SetupService, SetupTokenService, SetupStateService],
})
export class SetupModule {}
