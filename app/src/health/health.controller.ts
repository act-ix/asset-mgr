import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Controller()
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  /** Liveness: process is up. Never touches dependencies. */
  @Get('healthz')
  healthz(): { status: string } {
    return { status: 'ok' };
  }

  /** Readiness: 200 only when the database answers; 503 otherwise (P0-02 AC). */
  @Get('readyz')
  async readyz(): Promise<{ status: string }> {
    if (await this.prisma.isReady()) {
      return { status: 'ready' };
    }
    throw new ServiceUnavailableException({
      status: 'unavailable',
      reason: 'database unreachable',
    });
  }
}
