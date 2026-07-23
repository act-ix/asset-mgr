import type { ReactElement, ReactNode } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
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
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { StatusBadge, AssetStatusBadge, dateSeverity } from '@/components/status-badge';
import { formatMoney } from '@/lib/format';
import { ASSET_CATEGORIES, ASSET_STATUSES } from '@/features/assets/types';
import type { FilterFieldDef, ReportParamsConfig } from './report-params';
import type {
  AgeReport,
  AssignmentReport,
  AssignmentReportRow,
  DecommissionReport,
  DecommissionReportRow,
  DepreciationReport,
  DepreciationReportRow,
  InventoryReport,
  InventoryReportRow,
  LifecycleReport,
  LifecycleReportRow,
  ReportKey,
  ValueReport,
  WarrantyReport,
} from './reports-api';

/**
 * Per-report configuration (P7-04, FR-135/136, D§11.4): every report shares
 * the DataTable shell and contributes its own columns, whitelisted filters
 * (mirroring the server's `.strict()` schemas), sort whitelist, one Recharts
 * visualization (FR-136), and optional totals/extra sections.
 */
export interface ReportDef {
  key: ReportKey;
  title: string;
  description: string;
  chartTitle: string;
  params: ReportParamsConfig;
  rows: (data: unknown) => unknown[];
  rowId: (row: unknown) => string;
  columns: ColumnDef<unknown, unknown>[];
  /** One chart element, rendered inside a ResponsiveContainer. */
  chart: (data: unknown) => ReactElement;
  /** Totals / secondary tables rendered below the main table. */
  extra?: (data: unknown) => ReactNode;
}

interface TypedReportDef<TData, TRow> {
  key: ReportKey;
  title: string;
  description: string;
  chartTitle: string;
  params: ReportParamsConfig;
  rows: (data: TData) => TRow[];
  rowId: (row: TRow) => string;
  columns: ColumnDef<TRow, unknown>[];
  chart: (data: TData) => ReactElement;
  extra?: (data: TData) => ReactNode;
}

/** The page fetches with the def's own key, so the cast is sound. */
function defineReport<TData, TRow>(def: TypedReportDef<TData, TRow>): ReportDef {
  return def as unknown as ReportDef;
}

const CATEGORY_LABELS: Record<string, string> = {
  SMARTPHONE: 'Smartphone',
  TABLET: 'Tablet',
  LAPTOP: 'Laptop',
  DESKTOP: 'Desktop',
};

const STATUS_LABELS: Record<string, string> = {
  IN_STOCK: 'In Stock',
  ASSIGNED: 'Assigned',
  IN_REPAIR: 'In Repair',
  LOST_STOLEN: 'Lost/Stolen',
  DECOMMISSIONED: 'Decommissioned',
};

/** Stable per-category hues, legible on both palettes (D§11.3). */
const CATEGORY_COLORS: Record<string, string> = {
  SMARTPHONE: '#10b981',
  TABLET: '#f59e0b',
  LAPTOP: '#3b82f6',
  DESKTOP: '#8b5cf6',
};

const DECOMMISSION_TYPE_LABELS: Record<string, string> = {
  SOLD: 'Sold',
  DISPOSED: 'Disposed',
  WRITTEN_OFF: 'Written off',
};

const DECOMMISSION_COLORS: Record<string, string> = {
  SOLD: '#10b981',
  DISPOSED: '#f59e0b',
  WRITTEN_OFF: '#ef4444',
};

// --- shared cells / filters --------------------------------------------------

const dash = <span className="text-text-muted">—</span>;

const moneyCell = (value: string | null | undefined): ReactNode =>
  value == null ? dash : <span className="tabular-nums">{formatMoney(value)}</span>;

const categoryFilter: FilterFieldDef = {
  key: 'category',
  label: 'Category',
  kind: 'select',
  options: ASSET_CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABELS[c] })),
};

const manufacturerFilter: FilterFieldDef = {
  key: 'manufacturerId',
  label: 'Manufacturer',
  kind: 'manufacturer',
};

const purchasedAfterFilter: FilterFieldDef = {
  key: 'purchasedAfter',
  label: 'Purchased after',
  kind: 'date',
};

const purchasedBeforeFilter: FilterFieldDef = {
  key: 'purchasedBefore',
  label: 'Purchased before',
  kind: 'date',
};

const assetFilters: FilterFieldDef[] = [
  categoryFilter,
  manufacturerFilter,
  purchasedAfterFilter,
  purchasedBeforeFilter,
];

const axisProps = { stroke: 'var(--text-muted)', fontSize: 11 } as const;
const gridProps = { stroke: 'var(--border)', strokeDasharray: '3 3' } as const;
const tooltipStyle: React.CSSProperties = {
  backgroundColor: 'var(--surface)',
  border: '1px solid var(--border)',
  borderRadius: '0.5rem',
  color: 'var(--text)',
  fontSize: '0.75rem',
};

function tooltipMoney(value: unknown): string {
  const n = typeof value === 'number' ? value : Number(value);
  return n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
}

/** Plot-edge conversion only: all arithmetic happened in SQL (P7-03). */
const plot = (v: string): number => Number(v);

function TotalsTable({
  headers,
  rows,
  testId,
}: {
  headers: string[];
  rows: (string | number)[][];
  testId: string;
}) {
  return (
    <div
      className="overflow-x-auto rounded-lg border border-border-token bg-surface"
      data-testid={testId}
    >
      <table className="w-full text-left text-sm">
        {/* Full text token: muted-on-raised misses WCAG AA in light (NFR-211). */}
        <thead className="border-b border-border-token bg-surface-raised text-xs uppercase tracking-wide text-text">
          <tr>
            {headers.map((h) => (
              <th key={h} scope="col" className="px-3 py-2 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border-token text-text">
          {rows.map((row, i) => (
            <tr key={i} className={i === rows.length - 1 ? 'font-semibold' : undefined}>
              {row.map((cell, j) => (
                <td key={j} className="px-3 py-2 tabular-nums">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// --- 1. Inventory (FR-135 #1) ------------------------------------------------

const inventoryDef = defineReport<InventoryReport, InventoryReportRow>({
  key: 'inventory',
  title: 'Inventory report',
  description: 'All assets with full detail and current status — includes decommissioned assets.',
  chartTitle: 'Assets by status',
  params: {
    filters: [
      categoryFilter,
      {
        key: 'status',
        label: 'Status',
        kind: 'select',
        options: ASSET_STATUSES.map((s) => ({ value: s, label: STATUS_LABELS[s] })),
      },
      manufacturerFilter,
      purchasedAfterFilter,
      purchasedBeforeFilter,
    ],
    sortable: ['assetTag', 'category', 'model', 'status', 'purchaseDate', 'price'],
    defaultSort: 'assetTag:asc',
  },
  rows: (data) => data.rows,
  rowId: (row) => row.id,
  columns: [
    { id: 'assetTag', header: 'Tag', cell: ({ row }) => row.original.assetTag },
    {
      id: 'model',
      header: 'Model',
      cell: ({ row }) => (
        <div>
          <div>{row.original.model}</div>
          <div className="text-xs text-text-muted">
            {row.original.manufacturer} · {row.original.serialNumber}
          </div>
        </div>
      ),
    },
    {
      id: 'category',
      header: 'Category',
      cell: ({ row }) => CATEGORY_LABELS[row.original.category],
    },
    {
      id: 'status',
      header: 'Status',
      cell: ({ row }) => <AssetStatusBadge status={row.original.status} />,
    },
    {
      id: 'assignee',
      header: 'Assigned to',
      cell: ({ row }) => row.original.assigneeName ?? dash,
    },
    {
      id: 'purchaseDate',
      header: 'Purchased',
      cell: ({ row }) => row.original.purchaseDate ?? dash,
    },
    { id: 'price', header: 'Price', cell: ({ row }) => moneyCell(row.original.price) },
    {
      id: 'currentValue',
      header: 'Current value',
      cell: ({ row }) => moneyCell(row.original.currentValue),
    },
    {
      id: 'warrantyEnd',
      header: 'Warranty end',
      cell: ({ row }) => row.original.warrantyEnd ?? dash,
    },
  ],
  chart: (data) => {
    const byStatus = ASSET_STATUSES.map((status) => ({
      status: STATUS_LABELS[status],
      Assets: data.rows.filter((r) => r.status === status).length,
    })).filter((s) => s.Assets > 0);
    return (
      <BarChart data={byStatus}>
        <CartesianGrid {...gridProps} />
        <XAxis dataKey="status" {...axisProps} />
        <YAxis allowDecimals={false} {...axisProps} />
        <Tooltip contentStyle={tooltipStyle} />
        <Bar dataKey="Assets" fill="var(--primary)" radius={[3, 3, 0, 0]} />
      </BarChart>
    );
  },
});

// --- 2. Value (FR-135 #2) ------------------------------------------------------

const valueDef = defineReport<ValueReport, ValueReport['rows'][number]>({
  key: 'value',
  title: 'Asset value report',
  description:
    'Original and current depreciated value per asset, with category subtotals and a grand total. Decommissioned assets are excluded.',
  chartTitle: 'Value by category',
  params: {
    filters: assetFilters,
    sortable: ['assetTag', 'category', 'price', 'currentValue'],
    defaultSort: 'assetTag:asc',
  },
  rows: (data) => data.rows,
  rowId: (row) => row.id,
  columns: [
    { id: 'assetTag', header: 'Tag', cell: ({ row }) => row.original.assetTag },
    { id: 'model', header: 'Model', cell: ({ row }) => row.original.model },
    {
      id: 'category',
      header: 'Category',
      cell: ({ row }) => CATEGORY_LABELS[row.original.category],
    },
    {
      id: 'purchaseDate',
      header: 'Purchased',
      cell: ({ row }) => row.original.purchaseDate ?? dash,
    },
    { id: 'price', header: 'Original value', cell: ({ row }) => moneyCell(row.original.price) },
    {
      id: 'currentValue',
      header: 'Current value',
      cell: ({ row }) => moneyCell(row.original.currentValue),
    },
  ],
  chart: (data) => {
    const series = data.categoryTotals.map((t) => ({
      category: CATEGORY_LABELS[t.category],
      Original: plot(t.originalValue),
      Current: plot(t.currentValue),
    }));
    return (
      <BarChart data={series}>
        <CartesianGrid {...gridProps} />
        <XAxis dataKey="category" {...axisProps} />
        <YAxis {...axisProps} />
        <Tooltip contentStyle={tooltipStyle} formatter={tooltipMoney} />
        <Legend />
        <Bar dataKey="Original" fill="var(--text-muted)" radius={[3, 3, 0, 0]} />
        <Bar dataKey="Current" fill="var(--primary)" radius={[3, 3, 0, 0]} />
      </BarChart>
    );
  },
  extra: (data) => (
    <TotalsTable
      testId="value-totals"
      headers={['Category', 'Assets', 'Original value', 'Current value']}
      rows={[
        ...data.categoryTotals.map((t) => [
          CATEGORY_LABELS[t.category],
          t.count,
          formatMoney(t.originalValue),
          formatMoney(t.currentValue),
        ]),
        [
          'Grand total',
          data.grandTotal.count,
          formatMoney(data.grandTotal.originalValue),
          formatMoney(data.grandTotal.currentValue),
        ],
      ]}
    />
  ),
});

// --- 3. Average age (FR-135 #3) --------------------------------------------------

const ageDef = defineReport<AgeReport, AgeReport['rows'][number]>({
  key: 'age',
  title: 'Asset age report',
  description: 'Average asset age per category and overall. Decommissioned assets are excluded.',
  chartTitle: 'Average age by category',
  params: { filters: [], sortable: [], defaultSort: '' },
  rows: (data) => data.rows,
  rowId: (row) => row.category,
  columns: [
    {
      id: 'category',
      header: 'Category',
      cell: ({ row }) => CATEGORY_LABELS[row.original.category],
    },
    { id: 'count', header: 'Assets', cell: ({ row }) => row.original.count },
    {
      id: 'averageAgeMonths',
      header: 'Average age (months)',
      cell: ({ row }) => <span className="tabular-nums">{row.original.averageAgeMonths}</span>,
    },
  ],
  chart: (data) => {
    const series = data.rows.map((r) => ({
      category: CATEGORY_LABELS[r.category],
      raw: r.category,
      'Average age (months)': Number(r.averageAgeMonths),
    }));
    return (
      <BarChart data={series}>
        <CartesianGrid {...gridProps} />
        <XAxis dataKey="category" {...axisProps} />
        <YAxis {...axisProps} />
        <Tooltip contentStyle={tooltipStyle} />
        <Bar dataKey="Average age (months)" radius={[3, 3, 0, 0]}>
          {series.map((s) => (
            <Cell key={s.raw} fill={CATEGORY_COLORS[s.raw]} />
          ))}
        </Bar>
      </BarChart>
    );
  },
  extra: (data) => (
    <p className="text-sm text-text-muted" data-testid="age-overall">
      Overall: <span className="font-medium text-text">{data.overall.count}</span> assets, average
      age <span className="font-medium text-text">{data.overall.averageAgeMonths}</span> months.
    </p>
  ),
});

// --- 4. Depreciation schedule (FR-135 #4, AC-14) -----------------------------------

const depreciationDef = defineReport<DepreciationReport, DepreciationReportRow>({
  key: 'depreciation',
  title: 'Depreciation schedule report',
  description:
    'Current and projected values at +3/6/12/18/24/36 months per asset, using each asset’s effective schedule (asset override → category → global). Decommissioned assets are excluded.',
  chartTitle: 'Projected total value',
  params: {
    filters: assetFilters,
    sortable: ['assetTag', 'category', 'scheduleName', 'price'],
    defaultSort: 'assetTag:asc',
  },
  rows: (data) => data.rows,
  rowId: (row) => row.id,
  columns: [
    { id: 'assetTag', header: 'Tag', cell: ({ row }) => row.original.assetTag },
    {
      id: 'category',
      header: 'Category',
      cell: ({ row }) => CATEGORY_LABELS[row.original.category],
    },
    {
      id: 'scheduleName',
      header: 'Schedule',
      cell: ({ row }) => (
        <div>
          <div>{row.original.scheduleName}</div>
          <div className="text-xs text-text-muted">
            {row.original.scheduleSource.toLowerCase()} · {row.original.lifeMonths} mo · residual{' '}
            {formatMoney(row.original.residualValue)}
          </div>
        </div>
      ),
    },
    { id: 'price', header: 'Original', cell: ({ row }) => moneyCell(row.original.price) },
    { id: 'currentValue', header: 'Now', cell: ({ row }) => moneyCell(row.original.currentValue) },
    { id: 'h3', header: '+3 mo', cell: ({ row }) => moneyCell(row.original.projected.h3) },
    { id: 'h6', header: '+6 mo', cell: ({ row }) => moneyCell(row.original.projected.h6) },
    { id: 'h12', header: '+12 mo', cell: ({ row }) => moneyCell(row.original.projected.h12) },
    { id: 'h18', header: '+18 mo', cell: ({ row }) => moneyCell(row.original.projected.h18) },
    { id: 'h24', header: '+24 mo', cell: ({ row }) => moneyCell(row.original.projected.h24) },
    { id: 'h36', header: '+36 mo', cell: ({ row }) => moneyCell(row.original.projected.h36) },
  ],
  chart: (data) => {
    const g = data.grandTotal;
    const series = [
      { horizon: 'Now', Total: plot(g.currentValue) },
      { horizon: '+3 mo', Total: plot(g.projected.h3) },
      { horizon: '+6 mo', Total: plot(g.projected.h6) },
      { horizon: '+12 mo', Total: plot(g.projected.h12) },
      { horizon: '+18 mo', Total: plot(g.projected.h18) },
      { horizon: '+24 mo', Total: plot(g.projected.h24) },
      { horizon: '+36 mo', Total: plot(g.projected.h36) },
    ];
    return (
      <LineChart data={series}>
        <CartesianGrid {...gridProps} />
        <XAxis dataKey="horizon" {...axisProps} />
        <YAxis {...axisProps} />
        <Tooltip contentStyle={tooltipStyle} formatter={tooltipMoney} />
        <Line type="monotone" dataKey="Total" stroke="var(--primary)" />
      </LineChart>
    );
  },
  extra: (data) => (
    <TotalsTable
      testId="depreciation-totals"
      headers={[
        'Category',
        'Assets',
        'Now',
        '+3 mo',
        '+6 mo',
        '+12 mo',
        '+18 mo',
        '+24 mo',
        '+36 mo',
      ]}
      rows={[
        ...data.categoryTotals.map((t) => [
          CATEGORY_LABELS[t.category],
          t.count,
          formatMoney(t.currentValue),
          formatMoney(t.projected.h3),
          formatMoney(t.projected.h6),
          formatMoney(t.projected.h12),
          formatMoney(t.projected.h18),
          formatMoney(t.projected.h24),
          formatMoney(t.projected.h36),
        ]),
        [
          'Grand total',
          data.grandTotal.count,
          formatMoney(data.grandTotal.currentValue),
          formatMoney(data.grandTotal.projected.h3),
          formatMoney(data.grandTotal.projected.h6),
          formatMoney(data.grandTotal.projected.h12),
          formatMoney(data.grandTotal.projected.h18),
          formatMoney(data.grandTotal.projected.h24),
          formatMoney(data.grandTotal.projected.h36),
        ],
      ]}
    />
  ),
});

// --- 5. Warranty status (FR-135 #5) -------------------------------------------------

const WARRANTY_BUCKET_LABELS: Record<string, string> = {
  EXPIRED: 'Expired',
  D30: '≤ 30 days',
  D60: '31–60 days',
  D90: '61–90 days',
  D180: '91–180 days',
  LATER: '> 180 days',
};

const warrantyDef = defineReport<WarrantyReport, WarrantyReport['rows'][number]>({
  key: 'warranty',
  title: 'Warranty status report',
  description:
    'Assets grouped by time to warranty expiration; assets without a warranty are listed separately. Decommissioned assets are excluded.',
  chartTitle: 'Warranty expiration buckets',
  params: {
    filters: assetFilters,
    sortable: ['assetTag', 'category', 'warrantyEnd'],
    defaultSort: 'warrantyEnd:asc',
  },
  rows: (data) => data.rows,
  rowId: (row) => row.id,
  columns: [
    { id: 'assetTag', header: 'Tag', cell: ({ row }) => row.original.assetTag },
    { id: 'model', header: 'Model', cell: ({ row }) => row.original.model },
    {
      id: 'category',
      header: 'Category',
      cell: ({ row }) => CATEGORY_LABELS[row.original.category],
    },
    { id: 'warrantyType', header: 'Warranty', cell: ({ row }) => row.original.warrantyType },
    {
      id: 'warrantyEnd',
      header: 'Expires',
      cell: ({ row }) => {
        const severity = dateSeverity(row.original.warrantyEnd);
        return (
          <StatusBadge severity={severity}>
            {severity === 'red' ? 'Expired' : row.original.warrantyEnd}
          </StatusBadge>
        );
      },
    },
    {
      id: 'bucket',
      header: 'Window',
      cell: ({ row }) => WARRANTY_BUCKET_LABELS[row.original.bucket],
    },
  ],
  chart: (data) => {
    const buckets = Object.keys(WARRANTY_BUCKET_LABELS).map((bucket) => ({
      bucket: WARRANTY_BUCKET_LABELS[bucket],
      Assets: data.rows.filter((r) => r.bucket === bucket).length,
    }));
    buckets.push({ bucket: 'No warranty', Assets: data.noWarranty.length });
    return (
      <BarChart data={buckets}>
        <CartesianGrid {...gridProps} />
        <XAxis dataKey="bucket" {...axisProps} />
        <YAxis allowDecimals={false} {...axisProps} />
        <Tooltip contentStyle={tooltipStyle} />
        <Bar dataKey="Assets" fill="var(--primary)" radius={[3, 3, 0, 0]} />
      </BarChart>
    );
  },
  extra: (data) =>
    data.noWarranty.length > 0 ? (
      <div data-testid="no-warranty-section">
        <h2 className="mb-2 text-sm font-semibold">No warranty ({data.noWarranty.length})</h2>
        <TotalsTable
          testId="no-warranty-table"
          headers={['Tag', 'Category', 'Model']}
          rows={data.noWarranty.map((a) => [a.assetTag, CATEGORY_LABELS[a.category], a.model])}
        />
      </div>
    ) : null,
});

// --- 6. Lifecycle (FR-135 #6) ----------------------------------------------------------

const lifecycleDef = defineReport<LifecycleReport, LifecycleReportRow>({
  key: 'lifecycle',
  title: 'Lifecycle report',
  description:
    'Assets past or approaching lifecycle completion (window adjustable). Decommissioned assets are excluded.',
  chartTitle: 'Past vs. approaching',
  params: {
    filters: [
      ...assetFilters,
      { key: 'withinDays', label: 'Within (days)', kind: 'number', min: 1, max: 365 },
    ],
    sortable: ['assetTag', 'category', 'lifecycleEnd'],
    defaultSort: 'lifecycleEnd:asc',
  },
  rows: (data) => data.rows,
  rowId: (row) => row.id,
  columns: [
    { id: 'assetTag', header: 'Tag', cell: ({ row }) => row.original.assetTag },
    { id: 'model', header: 'Model', cell: ({ row }) => row.original.model },
    {
      id: 'category',
      header: 'Category',
      cell: ({ row }) => CATEGORY_LABELS[row.original.category],
    },
    { id: 'purchaseDate', header: 'Purchased', cell: ({ row }) => row.original.purchaseDate },
    {
      id: 'lifecycleEnd',
      header: 'Lifecycle end',
      cell: ({ row }) => (
        <StatusBadge severity={row.original.past ? 'red' : 'amber'}>
          {row.original.past ? 'Complete' : row.original.lifecycleEnd}
        </StatusBadge>
      ),
    },
    {
      id: 'monthsRemaining',
      header: 'Months remaining',
      cell: ({ row }) => (
        <span className="tabular-nums">
          {row.original.past
            ? `${-row.original.monthsRemaining} past`
            : row.original.monthsRemaining}
        </span>
      ),
    },
  ],
  chart: (data) => {
    const series = [
      {
        group: 'Past completion',
        Assets: data.rows.filter((r) => r.past).length,
        color: '#ef4444',
      },
      { group: 'Approaching', Assets: data.rows.filter((r) => !r.past).length, color: '#f59e0b' },
    ];
    return (
      <BarChart data={series}>
        <CartesianGrid {...gridProps} />
        <XAxis dataKey="group" {...axisProps} />
        <YAxis allowDecimals={false} {...axisProps} />
        <Tooltip contentStyle={tooltipStyle} />
        <Bar dataKey="Assets" radius={[3, 3, 0, 0]}>
          {series.map((s) => (
            <Cell key={s.group} fill={s.color} />
          ))}
        </Bar>
      </BarChart>
    );
  },
});

// --- 7. Assignment (FR-135 #7) -----------------------------------------------------------

const assignmentDef = defineReport<AssignmentReport, AssignmentReportRow>({
  key: 'assignment',
  title: 'Assignment report',
  description: 'Currently assigned assets grouped by employee.',
  chartTitle: 'Assigned assets by category',
  params: {
    filters: assetFilters,
    sortable: ['assigneeName', 'assetTag', 'category'],
    defaultSort: 'assigneeName:asc',
  },
  rows: (data) => data.rows,
  rowId: (row) => row.id,
  columns: [
    {
      id: 'assigneeName',
      header: 'Employee',
      cell: ({ row }) => (
        <div>
          <div>{row.original.assigneeName}</div>
          <div className="text-xs text-text-muted">{row.original.assigneeEmail}</div>
        </div>
      ),
    },
    { id: 'assetTag', header: 'Tag', cell: ({ row }) => row.original.assetTag },
    { id: 'model', header: 'Model', cell: ({ row }) => row.original.model },
    {
      id: 'category',
      header: 'Category',
      cell: ({ row }) => CATEGORY_LABELS[row.original.category],
    },
    {
      id: 'status',
      header: 'Status',
      cell: ({ row }) => <AssetStatusBadge status={row.original.status} />,
    },
  ],
  chart: (data) => {
    const series = ASSET_CATEGORIES.map((category) => ({
      category: CATEGORY_LABELS[category],
      raw: category,
      Assets: data.rows.filter((r) => r.category === category).length,
    })).filter((s) => s.Assets > 0);
    return (
      <BarChart data={series}>
        <CartesianGrid {...gridProps} />
        <XAxis dataKey="category" {...axisProps} />
        <YAxis allowDecimals={false} {...axisProps} />
        <Tooltip contentStyle={tooltipStyle} />
        <Bar dataKey="Assets" radius={[3, 3, 0, 0]}>
          {series.map((s) => (
            <Cell key={s.raw} fill={CATEGORY_COLORS[s.raw]} />
          ))}
        </Bar>
      </BarChart>
    );
  },
});

// --- 8. Decommission (FR-135 #8, FR-155/156, NFR-207) -----------------------------------

const decommissionDef = defineReport<DecommissionReport, DecommissionReportRow>({
  key: 'decommission',
  title: 'Decommission report',
  description:
    'Sold, disposed, and written-off assets with frozen book values and gain/loss figures.',
  chartTitle: 'Decommissions by type',
  params: {
    filters: [
      categoryFilter,
      {
        key: 'decommissionType',
        label: 'Type',
        kind: 'select',
        options: Object.entries(DECOMMISSION_TYPE_LABELS).map(([value, label]) => ({
          value,
          label,
        })),
      },
      { key: 'decommissionedAfter', label: 'Decommissioned after', kind: 'date' },
      { key: 'decommissionedBefore', label: 'Decommissioned before', kind: 'date' },
    ],
    sortable: ['assetTag', 'decommissionDate', 'decommissionType'],
    defaultSort: 'decommissionDate:desc',
  },
  rows: (data) => data.rows,
  rowId: (row) => row.id,
  columns: [
    { id: 'assetTag', header: 'Tag', cell: ({ row }) => row.original.assetTag },
    { id: 'model', header: 'Model', cell: ({ row }) => row.original.model },
    {
      id: 'decommissionType',
      header: 'Type',
      cell: ({ row }) => DECOMMISSION_TYPE_LABELS[row.original.decommissionType],
    },
    { id: 'decommissionDate', header: 'Date', cell: ({ row }) => row.original.decommissionDate },
    {
      id: 'bookValue',
      header: 'Book value (frozen)',
      cell: ({ row }) => moneyCell(row.original.bookValueAtDecommission),
    },
    { id: 'salePrice', header: 'Sale price', cell: ({ row }) => moneyCell(row.original.salePrice) },
    {
      id: 'gainLoss',
      header: 'Gain / loss',
      cell: ({ row }) => {
        const v = row.original.gainLoss;
        if (v == null) return dash;
        return (
          <span
            className={`tabular-nums ${v.startsWith('-') ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'}`}
          >
            {formatMoney(v)}
          </span>
        );
      },
    },
    {
      id: 'disposalCost',
      header: 'Disposal cost',
      cell: ({ row }) => moneyCell(row.original.disposalCost),
    },
    {
      id: 'totalLoss',
      header: 'Total loss',
      cell: ({ row }) => moneyCell(row.original.totalLoss ?? row.original.writeoffLoss),
    },
    {
      id: 'buyer',
      header: 'Buyer',
      cell: ({ row }) => row.original.buyerName ?? dash,
    },
  ],
  chart: (data) => {
    const donut = Object.keys(DECOMMISSION_TYPE_LABELS)
      .map((type) => ({
        name: DECOMMISSION_TYPE_LABELS[type],
        type,
        value: data.rows.filter((r) => r.decommissionType === type).length,
      }))
      .filter((d) => d.value > 0);
    return (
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
            <Cell key={d.type} fill={DECOMMISSION_COLORS[d.type]} stroke="var(--surface)" />
          ))}
        </Pie>
        <Tooltip contentStyle={tooltipStyle} />
        <Legend />
      </PieChart>
    );
  },
});

export const REPORT_DEFS: Record<ReportKey, ReportDef> = {
  inventory: inventoryDef,
  value: valueDef,
  age: ageDef,
  depreciation: depreciationDef,
  warranty: warrantyDef,
  lifecycle: lifecycleDef,
  assignment: assignmentDef,
  decommission: decommissionDef,
};
