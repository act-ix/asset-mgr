import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  // API namespace per D§6; health endpoints stay at the root for ALB checks.
  app.setGlobalPrefix('api/v1', { exclude: ['healthz', 'readyz'] });
  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port);
}

void bootstrap();
