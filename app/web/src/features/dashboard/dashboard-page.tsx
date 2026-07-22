import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { NotificationsPanel } from '@/features/notifications/notifications-panel';
import {
  fetchDashboardCharts,
  fetchDashboardSummary,
  type AssetCategory,
  type AssetStatus,
  type DashboardCharts,
  type DashboardSummary,
} from './dashboard-api';

const CATEGORY_LABELS: Record<AssetCategory, string> = {
  SMARTPHONE: 'Smartphones',
  TABLET: 'Tablets',
  LAPTOP: 'Laptops',
  DESKTOP: 'Desktops',
};

const STATUS_LABELS: Record<AssetStatus, string> = {
  IN_STOCK: 'In Stock',
  ASSIGNED: 'Assigned',
  IN_REPAIR: 'In Repair',
  LOST_STOLEN: 'Lost / Stolen',
  DECOMMISSIONED: 'Decommissioned',
};

/** Stable per-category hues, legible on both palettes (D§11.3). */
const CATEGORY_COLORS: Record<AssetCategory, string> = {
  SMARTPHONE: '#10b981',
  TABLET: '#f59e0b',
  LAPTOP: '#3b82f6',
  DESKTOP: '#8b5cf6',
};

const AGE_BUCKET_LABELS: Record<string, string> = {
  '0-6': '0–6 mo',
  '6-12': '6–12 mo',
  '12-24': '1–2 yr',
  '24-36': '2–3 yr',
  '36+': '3+ yr',
};

/** Format a 2-dp decimal string as USD — string manipulation only, no
 *  float arithmetic (AGENTS §4). */
function formatMoney(value: string): string {
  const negative = value.startsWith('-');
  const [int, frac = '00'] = (negative ? value.slice(1) : value).split('.');
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${negative ? '−' : ''}$${grouped}.${frac}`;
}

/**
 * Landing page (P7-02, FR-130/131/132): summary cards, four Recharts
 * visualizations, notification panel (P6-04), inactive-assignee warning
 * (FR-171). Category cards and status chips deep-link to the pre-filtered
 * asset list (FR-132) — filter values in the URL, per D§11.4.
 */
export function DashboardPage() {
  const summary = useQuery({ queryKey: ['dashboard', 'summary'], queryFn: fetchDashboardSummary });
  const charts = useQuery({ queryKey: ['dashboard', 'charts'], queryFn: fetchDashboardCharts });

  return (
    <section>
      <h1 className="text-2xl font-semibold">Dashboard</h1>

      {summary.isError ? (
        <p role="alert" className="mt-4 text-sm text-red-600 dark:text-red-400">
          The dashboard failed to load. Refresh to try again.
        </p>
      ) : (
        <>
          {summary.data && <SummaryCards summary={summary.data} />}
          {summary.data && summary.data.inactiveAssignees.count > 0 && (
            <InactiveAssigneeWarning summary={summary.data} />
          )}
          {summary.data && <StatusChips summary={summary.data} />}
        </>
      )}

      {charts.data && <ChartGrid charts={charts.data} />}

      <div className="mt-6 rounded-lg border border-border-token bg-surface p-4">
        <NotificationsPanel />
      </div>
    </section>
  );
}

function SummaryCards({ summary }: { summary: DashboardSummary }) {
  return (
    <div data-testid="summary-cards">
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        <TotalCard label="Total assets" value={String(summary.totals.assetCount)} />
        <TotalCard
          label="Current value (depreciated)"
          value={formatMoney(summary.totals.currentValue)}
        />
        <TotalCard
          label="Original purchase value"
          value={formatMoney(summary.totals.originalValue)}
        />
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {summary.byCategory.map((c) => (
          <Link
            key={c.category}
            to={`/assets?category=${c.category}`}
            data-testid={`category-card-${c.category}`}
            className="rounded-lg border border-border-token bg-surface p-4 transition-colors hover:border-primary hover:bg-surface-raised"
          >
            <p className="flex items-center gap-2 text-sm text-text-muted">
              <span
                aria-hidden="true"
                className="h-2.5 w-2.5 rounded-full"
                style={{ backgroundColor: CATEGORY_COLORS[c.category] }}
              />
              {CATEGORY_LABELS[c.category]}
            </p>
            <p className="mt-1 text-xl font-semibold">{c.count}</p>
            <p className="text-xs text-text-muted">
              {formatMoney(c.currentValue)} current · {formatMoney(c.originalValue)} original
            </p>
          </Link>
        ))}
      </div>
    </div>
  );
}

function TotalCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border-token bg-surface p-4">
      <p className="text-sm text-text-muted">{label}</p>
      <p className="mt-1 text-2xl font-semibold">{value}</p>
    </div>
  );
}

/** FR-171: assets still assigned to employees the Workspace sync marked
 *  inactive. Reassignment is a human decision — this only surfaces it. */
function InactiveAssigneeWarning({ summary }: { summary: DashboardSummary }) {
  const { count, assets } = summary.inactiveAssignees;
  return (
    <div
      role="status"
      data-testid="inactive-assignee-warning"
      className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200"
    >
      <p className="font-medium">
        {count} asset{count === 1 ? '' : 's'} assigned to inactive employees
      </p>
      <ul className="mt-1 space-y-0.5">
        {assets.slice(0, 5).map((a) => (
          <li key={a.id}>
            <Link to={`/assets/${a.id}`} className="font-medium hover:underline">
              {a.assetTag}
            </Link>{' '}
            ({a.model}) — {a.assigneeName}
          </li>
        ))}
        {assets.length > 5 && <li>…and {assets.length - 5} more</li>}
      </ul>
    </div>
  );
}

function StatusChips({ summary }: { summary: DashboardSummary }) {
  return (
    <div className="mt-3 flex flex-wrap gap-2" data-testid="status-chips">
      {summary.byStatus
        .filter((s) => s.count > 0)
        .map((s) => (
          <Link
            key={s.status}
            to={`/assets?status=${s.status}`}
            data-testid={`status-chip-${s.status}`}
            className="rounded-full border border-border-token bg-surface px-3 py-1 text-xs hover:bg-surface-raised"
          >
            <span className="font-semibold">{s.count}</span>{' '}
            <span className="text-text-muted">{STATUS_LABELS[s.status]}</span>
          </Link>
        ))}
    </div>
  );
}

/** Plot-edge conversion only: Recharts needs numbers; all arithmetic
 *  happened in SQL (P7-01). */
const plot = (v: string): number => Number(v);

function ChartGrid({ charts }: { charts: DashboardCharts }) {
  const valueSeries = charts.valueOverTime.map((p) => ({
    month: p.month,
    Original: plot(p.originalValue),
    Depreciated: plot(p.currentValue),
  }));
  const donut = charts.byCategory
    .filter((c) => c.count > 0)
    .map((c) => ({
      name: CATEGORY_LABELS[c.category],
      category: c.category,
      value: c.count,
    }));
  const ages = charts.ageHistogram.map((b) => ({
    bucket: AGE_BUCKET_LABELS[b.bucket] ?? b.bucket,
    Assets: b.count,
  }));
  const expirations = charts.expirations.map((e) => ({
    month: e.month,
    Warranty: e.warrantyExpirations,
    Lifecycle: e.lifecycleCompletions,
  }));

  return (
    <div className="mt-6 grid gap-4 lg:grid-cols-2">
      <ChartCard title="Asset value over time" testId="chart-value-over-time">
        <LineChart data={valueSeries}>
          <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" />
          <XAxis dataKey="month" stroke="var(--text-muted)" fontSize={11} />
          <YAxis stroke="var(--text-muted)" fontSize={11} />
          <Tooltip contentStyle={tooltipStyle} formatter={tooltipMoney} />
          <Legend />
          <Line type="monotone" dataKey="Original" stroke="var(--text-muted)" dot={false} />
          <Line type="monotone" dataKey="Depreciated" stroke="var(--primary)" dot={false} />
        </LineChart>
      </ChartCard>

      <ChartCard title="Assets by category" testId="chart-by-category">
        <PieChart>
          <Pie
            data={donut}
            dataKey="value"
            nameKey="name"
            innerRadius="55%"
            outerRadius="80%"
            paddingAngle={2}
          >
            {donut.map((d) => (
              <Cell key={d.category} fill={CATEGORY_COLORS[d.category]} stroke="var(--surface)" />
            ))}
          </Pie>
          <Tooltip contentStyle={tooltipStyle} />
          <Legend />
        </PieChart>
      </ChartCard>

      <ChartCard title="Age distribution" testId="chart-age-histogram">
        <BarChart data={ages}>
          <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" />
          <XAxis dataKey="bucket" stroke="var(--text-muted)" fontSize={11} />
          <YAxis allowDecimals={false} stroke="var(--text-muted)" fontSize={11} />
          <Tooltip contentStyle={tooltipStyle} />
          <Bar dataKey="Assets" fill="var(--primary)" radius={[3, 3, 0, 0]} />
        </BarChart>
      </ChartCard>

      <ChartCard title="Upcoming expirations (6 months)" testId="chart-expirations">
        <BarChart data={expirations}>
          <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" />
          <XAxis dataKey="month" stroke="var(--text-muted)" fontSize={11} />
          <YAxis allowDecimals={false} stroke="var(--text-muted)" fontSize={11} />
          <Tooltip contentStyle={tooltipStyle} />
          <Legend />
          <Bar dataKey="Warranty" stackId="x" fill="#f59e0b" />
          <Bar dataKey="Lifecycle" stackId="x" fill="#ef4444" radius={[3, 3, 0, 0]} />
        </BarChart>
      </ChartCard>
    </div>
  );
}

const tooltipStyle: React.CSSProperties = {
  backgroundColor: 'var(--surface)',
  border: '1px solid var(--border)',
  borderRadius: '0.5rem',
  color: 'var(--text)',
  fontSize: '0.75rem',
};

/** Tooltip money display for the value chart (plot numbers back to USD). */
function tooltipMoney(value: unknown): string {
  const n = typeof value === 'number' ? value : Number(value);
  return n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
}

function ChartCard({
  title,
  testId,
  children,
}: {
  title: string;
  testId: string;
  children: React.ReactElement;
}) {
  return (
    <div className="rounded-lg border border-border-token bg-surface p-4" data-testid={testId}>
      <h2 className="text-sm font-semibold">{title}</h2>
      <div className="mt-2 h-64">
        <ResponsiveContainer width="100%" height="100%">
          {children}
        </ResponsiveContainer>
      </div>
    </div>
  );
}
