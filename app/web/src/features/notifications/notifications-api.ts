import { apiGet, apiPost } from '@/lib/api';

/**
 * Notification API client (P6-04, FR-144, D§10). Types mirror the backend
 * notification DTOs (app/src/notifications/notification-dtos.ts).
 */

export type NotificationStatus = 'OPEN' | 'ACKNOWLEDGED' | 'CLEARED';

export interface NotificationItem {
  id: string;
  assetId: string;
  assetTag: string;
  model: string;
  eventType: 'WARRANTY_EXPIRATION' | 'LIFECYCLE_COMPLETION';
  intervalLabel: 'M6' | 'M3' | 'M2' | 'M1' | 'AT_EXPIRATION';
  eventDate: string;
  status: NotificationStatus;
  acknowledgedBy: { id: string; displayName: string } | null;
  acknowledgedAt: string | null;
  clearedAt: string | null;
  createdAt: string;
}

export interface NotificationList {
  items: NotificationItem[];
  total: number;
  page: number;
  pageSize: number;
  openCount: number;
}

export function fetchNotifications(status?: NotificationStatus): Promise<NotificationList> {
  const query = status ? `?status=${status}&pageSize=100` : '?pageSize=100';
  return apiGet<NotificationList>(`/api/v1/notifications${query}`);
}

export function acknowledgeNotification(id: string): Promise<NotificationItem> {
  return apiPost<NotificationItem>(`/api/v1/notifications/${id}/acknowledge`, {});
}

export function clearNotification(id: string): Promise<NotificationItem> {
  return apiPost<NotificationItem>(`/api/v1/notifications/${id}/clear`, {});
}

export function clearAcknowledged(): Promise<{ cleared: number }> {
  return apiPost<{ cleared: number }>(`/api/v1/notifications/clear-acknowledged`, {});
}
