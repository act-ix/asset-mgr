import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { logger } from './common/logging/logger';
import { ConfigService } from './config/config.service';

// Process-level capture (NFR-225): unhandled rejections and uncaught
// exceptions are logged at fatal with stacks before the process decides
// its fate; request-scoped exceptions are handled by ProblemDetailsFilter.
process.on('unhandledRejection', (reason) => {
  logger.fatal(
    { err: reason instanceof Error ? reason : new Error(String(reason)) },
    'unhandled rejection',
  );
});
process.on('uncaughtException', (err) => {
  logger.fatal({ err }, 'uncaught exception');
  process.exit(1);
});

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  // API namespace per D§6; health endpoints stay at the root for ALB checks.
  app.setGlobalPrefix('api/v1', { exclude: ['healthz', 'readyz'] });
  const port = app.get(ConfigService).port;
  await app.listen(port);
  logger.info({ port }, 'listening');
}

void bootstrap();
