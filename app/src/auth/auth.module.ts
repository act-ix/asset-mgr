import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module';
import { AuthController } from './auth.controller';
import { IdpConfigService } from './idp-config.service';
import { defaultOidcLib, OidcService, OIDC_LIB } from './oidc.service';

/** OIDC authentication (P3-02/03, D§7.1). Session wiring lives in SessionModule. */
@Module({
  imports: [UsersModule],
  controllers: [AuthController],
  providers: [IdpConfigService, OidcService, { provide: OIDC_LIB, useValue: defaultOidcLib }],
  exports: [IdpConfigService],
})
export class AuthModule {}
