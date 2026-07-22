import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { apiGet } from '@/lib/api';
import type { NotificationList } from './notifications-api';

/**
 * Header bell with the OPEN-notification count (P6-04, FR-130/143, D§11.2).
 * Uses a minimal page (pageSize=1) — only `openCount` matters — under the
 * ['notifications'] key prefix, so any acknowledge/clear mutation in the
 * panel invalidates it and the badge updates without a reload (task AC).
 */
export function NotificationBell() {
  const query = useQuery({
    queryKey: ['notifications', 'bell'],
    queryFn: () => apiGet<NotificationList>('/api/v1/notifications?pageSize=1'),
    refetchInterval: 60_000,
  });
  const count = query.data?.openCount ?? 0;

  return (
    <Link
      to="/"
      aria-label={`Notifications: ${count} open`}
      data-testid="notification-bell"
      className="relative inline-flex h-9 w-9 items-center justify-center rounded-md text-text-muted hover:bg-surface-raised hover:text-text"
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        className="h-5 w-5"
      >
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M14.86 17.08a24 24 0 0 0 5.45-1.3 8.97 8.97 0 0 1-2.31-6.02V9A6 6 0 0 0 6 9v.75a8.97 8.97 0 0 1-2.31 6.02 24 24 0 0 0 5.45 1.3m5.72 0a24.25 24.25 0 0 1-5.72 0m5.72 0a3 3 0 1 1-5.72 0"
        />
      </svg>
      {count > 0 && (
        <span
          data-testid="notification-count"
          className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-semibold leading-none text-white"
        >
          {count > 99 ? '99+' : count}
        </span>
      )}
    </Link>
  );
}
