import { Controller, Get } from '@nestjs/common';
import { ALL_ROLES, Roles } from '../auth/roles.decorator';
import { DashboardCharts, DashboardSummary } from './dashboard-dtos';
import { DashboardService } from './dashboard.service';

/**
 * Dashboard aggregate endpoints (P7-01, FR-130/131, D§6.2). Read-only and
 * open to every role — the FR-165 matrix gives View Only full dashboard
 * visibility; only the notification action controls differ by role, and
 * those are enforced by the notifications API, not here.
 */
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get('summary')
  @Roles(...ALL_ROLES)
  async summary(): Promise<DashboardSummary> {
    return this.dashboard.summary();
  }

  @Get('charts')
  @Roles(...ALL_ROLES)
  async charts(): Promise<DashboardCharts> {
    return this.dashboard.charts();
  }
}
