import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { UsersModule } from '../users/users.module';
import { SecretStoreModule } from '../settings/secret-store.module';
import { AuthController } from './auth.controller';
import { IdpConfigService } from './idp-config.service';
import { DiscoveryModule } from '@nestjs/core';
import { CsrfGuard } from './csrf.guard';
import { defaultOidcLib, OidcService, OIDC_LIB } from './oidc.service';
import { RolesGuard } from './roles.guard';
import { RouteAuthzAssertion } from './route-authz.assertion';
import { SessionGuard } from './session.guard';

/** OIDC authentication (P3-02/03, D§7.1). Session wiring lives in SessionModule;
 *  SessionGuard enforces sign-in + timeouts on every non-@Public route (P3-04). */
@Module({
  imports: [UsersModule, DiscoveryModule, SecretStoreModule],
  controllers: [AuthController],
  providers: [
    IdpConfigService,
    OidcService,
    RouteAuthzAssertion, // FR-166: undecorated routes fail startup
    { provide: OIDC_LIB, useValue: defaultOidcLib },
    // Order matters: CSRF rejects forged mutations before any session work,
    // then authentication/timeouts, then role authorization.
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_GUARD, useClass: SessionGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
  exports: [IdpConfigService],
})
export class AuthModule {}
