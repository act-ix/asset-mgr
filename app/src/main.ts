import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { logger } from './common/logging/logger';
import { attachmentsBucketOrigin, securityHeaders } from './common/security/headers';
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
  // Behind the ALB (TLS termination): trust X-Forwarded-* so req.secure and
  // Secure cookies behave correctly (D§7.2/7.4).
  (app.getHttpAdapter().getInstance() as import('express').Express).set('trust proxy', 1);
  // API namespace per D§6; health endpoints stay at the root for ALB checks.
  app.setGlobalPrefix('api/v1', { exclude: ['healthz', 'readyz'] });
  const config = app.get(ConfigService);
  // D§14 headers (NFR-200/201): explicit CSP with the attachments bucket in
  // connect-src for direct presigned S3 PUT/GET (D§12, P5-05).
  app.use(securityHeaders(attachmentsBucketOrigin(config.attachmentsBucket, config.awsRegion)));
  const port = config.port;
  await app.listen(port);
  logger.info({ port }, 'listening');
}

void bootstrap();
