import { z } from 'zod';

/**
 * Notification API contracts (P6-03, FR-144, D§6.2/§10). Query params are
 * whitelisted and `.strict()` per D§6.1; the status filter drives the three
 * surfaces: bell/panel (OPEN + ACKNOWLEDGED, the default), and the App
 * Admin audit view (CLEARED — role-gated in the service).
 */

export const NOTIFICATION_STATUSES = ['OPEN', 'ACKNOWLEDGED', 'CLEARED'] as const;
export const EVENT_TYPES = ['WARRANTY_EXPIRATION', 'LIFECYCLE_COMPLETION'] as const;
export const INTERVAL_LABEL_VALUES = ['M6', 'M3', 'M2', 'M1', 'AT_EXPIRATION'] as const;

export const listNotificationsQuerySchema = z
  .object({
    status: z.enum(NOTIFICATION_STATUSES).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(50),
  })
  .strict();

export type ListNotificationsQuery = z.infer<typeof listNotificationsQuerySchema>;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const notificationSchema = z
  .object({
    id: z.uuid(),
    assetId: z.uuid(),
    assetTag: z.string().regex(/^AST-\d{6,}$/),
    model: z.string(),
    eventType: z.enum(EVENT_TYPES),
    intervalLabel: z.enum(INTERVAL_LABEL_VALUES),
    eventDate: isoDate,
    status: z.enum(NOTIFICATION_STATUSES),
    acknowledgedBy: z.object({ id: z.uuid(), displayName: z.string() }).nullable(),
    acknowledgedAt: z.string().nullable(),
    clearedAt: z.string().nullable(),
    createdAt: z.string(),
  })
  .strict();

export type NotificationDto = z.infer<typeof notificationSchema>;

export const notificationListResponseSchema = z
  .object({
    items: z.array(notificationSchema),
    total: z.number().int(),
    page: z.number().int(),
    pageSize: z.number().int(),
    /** Global OPEN count — the FR-143 bell badge (D§10). */
    openCount: z.number().int(),
  })
  .strict();

export type NotificationListResponse = z.infer<typeof notificationListResponseSchema>;

export const clearAcknowledgedResponseSchema = z.object({ cleared: z.number().int() }).strict();
export type ClearAcknowledgedResponse = z.infer<typeof clearAcknowledgedResponseSchema>;
