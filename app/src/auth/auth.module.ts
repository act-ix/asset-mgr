import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { UsersModule } from '../users/users.module';
import { AuthController } from './auth.controller';
import { IdpConfigService } from './idp-config.service';
import { CsrfGuard } from './csrf.guard';
import { defaultOidcLib, OidcService, OIDC_LIB } from './oidc.service';
import { SessionGuard } from './session.guard';

/** OIDC authentication (P3-02/03, D§7.1). Session wiring lives in SessionModule;
 *  SessionGuard enforces sign-in + timeouts on every non-@Public route (P3-04). */
@Module({
  imports: [UsersModule],
  controllers: [AuthController],
  providers: [
    IdpConfigService,
    OidcService,
    { provide: OIDC_LIB, useValue: defaultOidcLib },
    // Order matters: CSRF rejects forged mutations before any session work.
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_GUARD, useClass: SessionGuard },
  ],
  exports: [IdpConfigService],
})
export class AuthModule {}
