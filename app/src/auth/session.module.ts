import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import session from 'express-session';
import { ConfigService } from '../config/config.service';
import { PrismaService } from '../prisma/prisma.service';
import { buildSessionOptions } from './session.config';
import './session.types';

/** Wires the express-session middleware onto every route (P3-01, D§7.2).
 *  Routes only get a session row once they write to req.session. */
@Module({})
export class SessionModule implements NestModule {
  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply(session(buildSessionOptions(this.config, this.prisma.pool)))
      .forRoutes('{*path}');
  }
}
