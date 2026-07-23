import { cn } from '@/lib/utils';

/**
 * D§11.5 severity rules, shared by every date badge: red = expired /
 * complete (date in the past), amber = within 90 days, green = otherwise.
 * `today` is injectable for tests; callers pass ISO `YYYY-MM-DD` strings.
 */
export type Severity = 'red' | 'amber' | 'green' | 'neutral';

const NINETY_DAYS_MS = 90 * 24 * 60 * 60 * 1000;

export function dateSeverity(date: string | null, today = isoToday()): Severity {
  if (!date) return 'neutral';
  if (date < today) return 'red';
  const distance = Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`);
  return distance <= NINETY_DAYS_MS ? 'amber' : 'green';
}

export function isoToday(): string {
  return new Date().toISOString().slice(0, 10);
}

const SEVERITY_CLASSES: Record<Severity, string> = {
  red: 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300',
  amber: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
  green: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
  // Full text token: muted-on-raised misses WCAG AA in light mode (NFR-211).
  neutral: 'bg-surface-raised text-text',
};

export function StatusBadge({
  severity,
  children,
  className,
}: {
  severity: Severity;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      data-severity={severity}
      className={cn(
        'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap',
        SEVERITY_CLASSES[severity],
        className,
      )}
    >
      {children}
    </span>
  );
}

/** Asset status chips: DECOMMISSIONED red, LOST_STOLEN amber, live neutral. */
const STATUS_SEVERITY: Record<string, Severity> = {
  DECOMMISSIONED: 'red',
  LOST_STOLEN: 'amber',
  IN_REPAIR: 'amber',
  ASSIGNED: 'green',
  IN_STOCK: 'neutral',
};

const STATUS_LABELS: Record<string, string> = {
  IN_STOCK: 'In Stock',
  ASSIGNED: 'Assigned',
  IN_REPAIR: 'In Repair',
  LOST_STOLEN: 'Lost/Stolen',
  DECOMMISSIONED: 'Decommissioned',
};

export function AssetStatusBadge({ status }: { status: string }) {
  return (
    <StatusBadge severity={STATUS_SEVERITY[status] ?? 'neutral'}>
      {STATUS_LABELS[status] ?? status}
    </StatusBadge>
  );
}
