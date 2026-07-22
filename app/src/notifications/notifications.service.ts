import { HttpStatus, Injectable } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { AuditService } from '../audit/audit.service';
import { AppProblem, PROBLEM_TYPES } from '../common/errors/problem';
import { PrismaService } from '../prisma/prisma.service';
import type {
  ClearAcknowledgedResponse,
  ListNotificationsQuery,
  NotificationDto,
  NotificationListResponse,
} from './notification-dtos';

interface NotificationRow {
  id: string;
  asset_id: string;
  asset_tag_seq: string;
  model: string;
  event_type: string;
  interval_label: string;
  event_date: string;
  status: string;
  acknowledged_by: string | null;
  acknowledged_by_name: string | null;
  acknowledged_at: Date | null;
  cleared_at: Date | null;
  created_at: Date;
}

function toDto(row: NotificationRow): NotificationDto {
  return {
    id: row.id,
    assetId: row.asset_id,
    assetTag: `AST-${String(row.asset_tag_seq).padStart(6, '0')}`,
    model: row.model,
    eventType: row.event_type as NotificationDto['eventType'],
    intervalLabel: row.interval_label as NotificationDto['intervalLabel'],
    eventDate: row.event_date,
    status: row.status as NotificationDto['status'],
    acknowledgedBy:
      row.acknowledged_by === null
        ? null
        : { id: row.acknowledged_by, displayName: row.acknowledged_by_name ?? '' },
    acknowledgedAt: row.acknowledged_at?.toISOString() ?? null,
    clearedAt: row.cleared_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
  };
}

const SELECT = `
  SELECT n.id, n.asset_id, a.asset_tag_seq, a.model,
         n.event_type, n.interval_label, n.event_date::text,
         n.status, n.acknowledged_by, u.display_name AS acknowledged_by_name,
         n.acknowledged_at, n.cleared_at, n.created_at
    FROM notifications n
    JOIN assets a ON a.id = n.asset_id
    LEFT JOIN users u ON u.id = n.acknowledged_by`;

/**
 * Notification state machine (P6-03, FR-144, D§10): OPEN → ACKNOWLEDGED →
 * CLEARED, with clear also allowed directly from OPEN. Transitions are
 * guarded in the UPDATE's WHERE clause (concurrency-safe: two racing
 * acknowledges cannot both succeed) and the losing request gets a 409.
 * Acknowledge records actor + timestamp; audit rows ride the same
 * transaction (NFR-206).
 */
@Injectable()
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(query: ListNotificationsQuery, role: string): Promise<NotificationListResponse> {
    // Cleared rows are the App Admin audit view (FR-144) — other roles may
    // not query them even though plain viewing is open to everyone.
    if (query.status === 'CLEARED' && role !== 'APP_ADMIN') {
      throw new AppProblem(
        PROBLEM_TYPES.FORBIDDEN,
        'Cleared notifications are App Admin only',
        HttpStatus.FORBIDDEN,
        'The audit view of cleared notifications requires the App Admin role (FR-144).',
      );
    }
    const where =
      query.status !== undefined ? `WHERE n.status = $3` : `WHERE n.status <> 'CLEARED'`;
    const params: unknown[] = [query.pageSize, (query.page - 1) * query.pageSize];
    if (query.status !== undefined) params.push(query.status);

    const [rows, counts] = await Promise.all([
      this.prisma.query(
        `${SELECT} ${where}
         ORDER BY n.event_date, n.created_at, n.id
         LIMIT $1 OFFSET $2`,
        params,
      ),
      this.prisma.query(
        `SELECT
           count(*) FILTER (${
             query.status !== undefined ? `WHERE status = $1` : `WHERE status <> 'CLEARED'`
           })::int AS total,
           count(*) FILTER (WHERE status = 'OPEN')::int AS open_count
         FROM notifications`,
        query.status !== undefined ? [query.status] : [],
      ),
    ]);
    const c = counts.rows[0] as { total: number; open_count: number };
    return {
      items: (rows.rows as NotificationRow[]).map(toDto),
      total: c.total,
      page: query.page,
      pageSize: query.pageSize,
      openCount: c.open_count,
    };
  }

  async acknowledge(id: string): Promise<NotificationDto> {
    const actorId = this.requireActor();
    return this.prisma.transaction(async (client) => {
      const updated = await client.query(
        `UPDATE notifications
            SET status = 'ACKNOWLEDGED', acknowledged_by = $2, acknowledged_at = now()
          WHERE id = $1 AND status = 'OPEN'`,
        [id, actorId],
      );
      if (updated.rowCount === 0) {
        throw await this.transitionProblem(client, id, 'acknowledge');
      }
      await this.audit.record(client, {
        action: 'notification.acknowledge',
        entityType: 'notification',
        entityId: id,
        before: { status: 'OPEN' },
        after: { status: 'ACKNOWLEDGED' },
      });
      const row = await client.query(`${SELECT} WHERE n.id = $1`, [id]);
      return toDto(row.rows[0] as NotificationRow);
    });
  }

  async clear(id: string): Promise<NotificationDto> {
    this.requireActor();
    return this.prisma.transaction(async (client) => {
      const updated = await client.query(
        `UPDATE notifications SET status = 'CLEARED', cleared_at = now()
          WHERE id = $1 AND status IN ('OPEN', 'ACKNOWLEDGED')`,
        [id],
      );
      if (updated.rowCount === 0) {
        throw await this.transitionProblem(client, id, 'clear');
      }
      await this.audit.record(client, {
        action: 'notification.clear',
        entityType: 'notification',
        entityId: id,
        after: { status: 'CLEARED' },
      });
      const row = await client.query(`${SELECT} WHERE n.id = $1`, [id]);
      return toDto(row.rows[0] as NotificationRow);
    });
  }

  /** Bulk "clear all acknowledged" (FR-144) — set-based and idempotent. */
  async clearAcknowledged(): Promise<ClearAcknowledgedResponse> {
    this.requireActor();
    return this.prisma.transaction(async (client) => {
      const updated = await client.query(
        `UPDATE notifications SET status = 'CLEARED', cleared_at = now()
          WHERE status = 'ACKNOWLEDGED'
          RETURNING id`,
      );
      const count = updated.rowCount ?? 0;
      if (count > 0) {
        await this.audit.record(client, {
          action: 'notification.clear_acknowledged',
          entityType: 'notification',
          after: { cleared: count, ids: (updated.rows as { id: string }[]).map((r) => r.id) },
        });
      }
      return { cleared: count };
    });
  }

  private requireActor(): string {
    const actorId = this.audit.currentActorId();
    if (!actorId) {
      throw new AppProblem(PROBLEM_TYPES.UNAUTHORIZED, 'Not signed in', HttpStatus.UNAUTHORIZED);
    }
    return actorId;
  }

  /** 404 for unknown ids, 409 with the current state for bad transitions. */
  private async transitionProblem(
    client: PoolClient,
    id: string,
    action: string,
  ): Promise<AppProblem> {
    const existing = await client.query(`SELECT status FROM notifications WHERE id = $1`, [id]);
    if (existing.rows.length === 0) {
      return new AppProblem(
        PROBLEM_TYPES.NOT_FOUND,
        'Notification not found',
        HttpStatus.NOT_FOUND,
      );
    }
    const status = (existing.rows[0] as { status: string }).status;
    return new AppProblem(
      PROBLEM_TYPES.NOTIFICATION_INVALID_TRANSITION,
      `Cannot ${action} this notification`,
      HttpStatus.CONFLICT,
      `The notification is ${status}; ${action} is not a valid transition (FR-144, D§10).`,
    );
  }
}
