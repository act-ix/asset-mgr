import { NotificationsPanel } from '@/features/notifications/notifications-panel';

/**
 * Landing page (FR-130). The notification panel (P6-04) is live; summary
 * cards and the four visualizations arrive with Phase 7 (P7-02).
 */
export function DashboardPage() {
  return (
    <section>
      <h1 className="text-2xl font-semibold">Dashboard</h1>
      <p className="mt-2 text-sm text-text-muted">Summary cards and charts arrive with Phase 7.</p>
      <div className="mt-6 rounded-lg border border-border-token bg-surface p-4">
        <NotificationsPanel />
      </div>
    </section>
  );
}
