import { Controller, Get, HttpCode, HttpStatus, Param, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { ALL_ROLES, Roles } from '../auth/roles.decorator';
import { ZodValidationPipe } from '../common/validation/zod-validation.pipe';
import {
  ClearAcknowledgedResponse,
  ListNotificationsQuery,
  listNotificationsQuerySchema,
  NotificationDto,
  NotificationListResponse,
} from './notification-dtos';
import { NotificationsService } from './notifications.service';

/**
 * Notification API (P6-03, FR-144, D§6.2/§10). Viewing is open to every
 * role (the FR-165 matrix gives View Only read access); acknowledge/clear/
 * bulk-clear are HR/App Admin. The CLEARED status filter is additionally
 * App Admin-only inside the service (audit view).
 */
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @Roles(...ALL_ROLES)
  async list(
    @Query(new ZodValidationPipe(listNotificationsQuerySchema)) query: ListNotificationsQuery,
    @Req() req: Request,
  ): Promise<NotificationListResponse> {
    return this.notifications.list(query, req.session.role ?? '');
  }

  @Post(':id/acknowledge')
  @HttpCode(HttpStatus.OK)
  @Roles('HR_ADMIN', 'APP_ADMIN')
  async acknowledge(
    @Param('id', new ZodValidationPipe(z.uuid())) id: string,
  ): Promise<NotificationDto> {
    return this.notifications.acknowledge(id);
  }

  @Post(':id/clear')
  @HttpCode(HttpStatus.OK)
  @Roles('HR_ADMIN', 'APP_ADMIN')
  async clear(@Param('id', new ZodValidationPipe(z.uuid())) id: string): Promise<NotificationDto> {
    return this.notifications.clear(id);
  }

  @Post('clear-acknowledged')
  @HttpCode(HttpStatus.OK)
  @Roles('HR_ADMIN', 'APP_ADMIN')
  async clearAcknowledged(): Promise<ClearAcknowledgedResponse> {
    return this.notifications.clearAcknowledged();
  }
}
