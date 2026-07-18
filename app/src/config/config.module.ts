import { Global, Module } from '@nestjs/common';
import { ConfigService } from './config.service';

/** Global so every module gets typed config without re-importing (P2-04). */
@Global()
@Module({
  providers: [ConfigService],
  exports: [ConfigService],
})
export class ConfigModule {}
