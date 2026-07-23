import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '../config/config.module';
import { ConfigService } from '../config/config.service';
import { AwsSecretStore, LocalSecretStore, SECRET_STORE } from './secret-store';

/**
 * Global secret-store binding (P8-04, NFR-204): Secrets Manager when running
 * in AWS (SECRETS_PREFIX present on the task definition), in-process memory
 * store locally. Global because auth (OIDC client secrets), workspace sync
 * (SA key), and settings (AI keys, DB password, logging credentials) all
 * consume it.
 */
@Global()
@Module({
  imports: [ConfigModule],
  providers: [
    {
      provide: SECRET_STORE,
      inject: [ConfigService],
      useFactory: (config: ConfigService): AwsSecretStore | LocalSecretStore =>
        config.isAws ? new AwsSecretStore(config) : new LocalSecretStore(),
    },
  ],
  exports: [SECRET_STORE],
})
export class SecretStoreModule {}
