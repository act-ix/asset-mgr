import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { useSessionUser } from '@/features/auth/session-provider';
import { ApiError } from '@/lib/api';
import { messageForProblem } from '@/lib/error-catalog';
import { cn } from '@/lib/utils';
import {
  acknowledgeNotification,
  clearAcknowledged,
  clearNotification,
  fetchNotifications,
  type NotificationItem,
  type NotificationList,
} from './notifications-api';

const EVENT_LABELS: Record<NotificationItem['eventType'], string> = {
  WARRANTY_EXPIRATION: 'Warranty expiration',
  LIFECYCLE_COMPLETION: 'Lifecycle completion',
};

const INTERVAL_PHRASES: Record<NotificationItem['intervalLabel'], string> = {
  M6: '6 months out',
  M3: '3 months out',
  M2: '2 months out',
  M1: '1 month out',
  AT_EXPIRATION: 'due now',
};

/**
 * Landing-page notification panel (P6-04, FR-130/143/144, D§10/§11.2):
 * OPEN + ACKNOWLEDGED rows with acknowledge/clear/bulk-clear for HR/App
 * Admins (View Only reads only — FR-165). Mutations update the cache
 * optimistically and roll back on error; every mutation invalidates the
 * ['notifications'] prefix so the header bell count updates without a
 * reload (task AC). App Admins get a "Cleared" audit tab (FR-144).
 */
export function NotificationsPanel() {
  const user = useSessionUser();
  const canAct = user?.role === 'HR_ADMIN' || user?.role === 'APP_ADMIN';
  const isAppAdmin = user?.role === 'APP_ADMIN';
  const [tab, setTab] = useState<'active' | 'cleared'>('active');
  const [actionError, setActionError] = useState<string | null>(null);
  const queryClient = useQueryClient();

  const activeQuery = useQuery({
    queryKey: ['notifications', 'panel'],
    queryFn: () => fetchNotifications(),
  });
  const clearedQuery = useQuery({
    queryKey: ['notifications', 'cleared'],
    queryFn: () => fetchNotifications('CLEARED'),
    enabled: isAppAdmin && tab === 'cleared',
  });

  /** Optimistically rewrite the panel cache, returning a rollback fn. */
  const optimistic = (update: (list: NotificationList) => NotificationList): (() => void) => {
    const key = ['notifications', 'panel'];
    const previous = queryClient.getQueryData<NotificationList>(key);
    if (previous) queryClient.setQueryData(key, update(previous));
    return () => {
      if (previous) queryClient.setQueryData(key, previous);
    };
  };

  const settle = (): void => {
    void queryClient.invalidateQueries({ queryKey: ['notifications'] });
  };
  const fail = (err: unknown, rollback: () => void): void => {
    rollback();
    setActionError(
      err instanceof ApiError ? messageForProblem(err.problem) : 'Something went wrong.',
    );
  };

  const acknowledge = useMutation({
    mutationFn: acknowledgeNotification,
    onMutate: (id: string) => {
      setActionError(null);
      return optimistic((list) => ({
        ...list,
        openCount: Math.max(0, list.openCount - 1),
        items: list.items.map((n) => (n.id === id ? { ...n, status: 'ACKNOWLEDGED' as const } : n)),
      }));
    },
    onError: (err, _id, rollback) => fail(err, rollback ?? (() => undefined)),
    onSettled: settle,
  });

  const clear = useMutation({
    mutationFn: clearNotification,
    onMutate: (id: string) => {
      setActionError(null);
      const wasOpen =
        queryClient
          .getQueryData<NotificationList>(['notifications', 'panel'])
          ?.items.find((n) => n.id === id)?.status === 'OPEN';
      return optimistic((list) => ({
        ...list,
        openCount: wasOpen ? Math.max(0, list.openCount - 1) : list.openCount,
        items: list.items.filter((n) => n.id !== id),
      }));
    },
    onError: (err, _id, rollback) => fail(err, rollback ?? (() => undefined)),
    onSettled: settle,
  });

  const bulkClear = useMutation({
    mutationFn: clearAcknowledged,
    onMutate: () => {
      setActionError(null);
      return optimistic((list) => ({
        ...list,
        items: list.items.filter((n) => n.status !== 'ACKNOWLEDGED'),
      }));
    },
    onError: (err, _v, rollback) => fail(err, rollback ?? (() => undefined)),
    onSettled: settle,
  });

  const list = tab === 'cleared' ? clearedQuery : activeQuery;
  const items = list.data?.items ?? [];
  const acknowledgedCount =
    activeQuery.data?.items.filter((n) => n.status === 'ACKNOWLEDGED').length ?? 0;

  return (
    <section aria-labelledby="notifications-heading" data-testid="notifications-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="notifications-heading" className="text-lg font-semibold">
          Notifications
        </h2>
        <div className="flex items-center gap-2">
          {isAppAdmin && (
            <div
              role="tablist"
              aria-label="Notification views"
              className="flex rounded-md border border-border-token text-xs"
            >
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'active'}
                onClick={() => setTab('active')}
                className={cn(
                  'rounded-l-md px-2.5 py-1',
                  tab === 'active' ? 'bg-surface-raised font-medium' : 'text-text-muted',
                )}
              >
                Active
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'cleared'}
                onClick={() => setTab('cleared')}
                className={cn(
                  'rounded-r-md px-2.5 py-1',
                  tab === 'cleared' ? 'bg-surface-raised font-medium' : 'text-text-muted',
                )}
              >
                Cleared (audit)
              </button>
            </div>
          )}
          {canAct && tab === 'active' && acknowledgedCount > 0 && (
            <button
              type="button"
              onClick={() => bulkClear.mutate()}
              disabled={bulkClear.isPending}
              className="rounded-md border border-border-token px-2.5 py-1 text-xs font-medium hover:bg-surface-raised disabled:opacity-50"
            >
              Clear all acknowledged ({acknowledgedCount})
            </button>
          )}
        </div>
      </div>

      {actionError && (
        <p role="alert" className="mt-2 text-sm text-red-600 dark:text-red-400">
          {actionError}
        </p>
      )}

      {list.isLoading ? (
        <p className="mt-3 text-sm text-text-muted">Loading notifications…</p>
      ) : items.length === 0 ? (
        <p className="mt-3 text-sm text-text-muted" data-testid="notifications-empty">
          {tab === 'cleared' ? 'No cleared notifications.' : 'No open notifications — all clear.'}
        </p>
      ) : (
        <ul className="mt-3 divide-y divide-border-token" data-testid="notifications-list">
          {items.map((n) => (
            <li key={n.id} className="flex flex-wrap items-center gap-3 py-2.5">
              <span
                aria-hidden="true"
                className={cn(
                  'h-2 w-2 shrink-0 rounded-full',
                  n.status === 'OPEN'
                    ? 'bg-amber-500'
                    : n.status === 'ACKNOWLEDGED'
                      ? 'bg-sky-500'
                      : 'bg-slate-400',
                )}
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm">
                  <Link to={`/assets/${n.assetId}`} className="font-medium hover:underline">
                    {n.assetTag}
                  </Link>{' '}
                  <span className="text-text-muted">({n.model})</span> — {EVENT_LABELS[n.eventType]}{' '}
                  on {n.eventDate}{' '}
                  <span className="text-text-muted">({INTERVAL_PHRASES[n.intervalLabel]})</span>
                </p>
                {n.status === 'ACKNOWLEDGED' && n.acknowledgedBy && (
                  <p className="text-xs text-text-muted">
                    Acknowledged by {n.acknowledgedBy.displayName}
                    {n.acknowledgedAt ? ` · ${new Date(n.acknowledgedAt).toLocaleString()}` : ''}
                  </p>
                )}
                {n.status === 'CLEARED' && n.clearedAt && (
                  <p className="text-xs text-text-muted">
                    Cleared {new Date(n.clearedAt).toLocaleString()}
                    {n.acknowledgedBy ? ` · acknowledged by ${n.acknowledgedBy.displayName}` : ''}
                  </p>
                )}
              </div>
              {canAct && n.status === 'OPEN' && (
                <button
                  type="button"
                  onClick={() => acknowledge.mutate(n.id)}
                  className="rounded-md border border-border-token px-2.5 py-1 text-xs font-medium hover:bg-surface-raised"
                >
                  Acknowledge
                </button>
              )}
              {canAct && n.status !== 'CLEARED' && (
                <button
                  type="button"
                  onClick={() => clear.mutate(n.id)}
                  className="rounded-md border border-border-token px-2.5 py-1 text-xs font-medium text-text-muted hover:bg-surface-raised hover:text-text"
                >
                  Clear
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
