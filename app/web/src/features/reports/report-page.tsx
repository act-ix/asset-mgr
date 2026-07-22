import { useMemo } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useParams, useSearchParams } from 'react-router';
import { ResponsiveContainer } from 'recharts';
import { DataTable, type SortState } from '@/components/data-table';
import { ApiError } from '@/lib/api';
import { messageForProblem } from '@/lib/error-catalog';
import { fetchManufacturers } from '@/features/assets/assets-api';
import { REPORT_DEFS, type ReportDef } from './report-defs';
import {
  parseReportParams,
  serializeReportParams,
  toReportApiQuery,
  type FilterFieldDef,
  type ReportParams,
} from './report-params';
import { csvExportUrl, fetchReport, REPORT_KEYS, type ReportKey } from './reports-api';

const selectClass =
  'rounded-md border border-border-token bg-surface px-2 py-1.5 text-sm text-text';

/**
 * Shared report page (P7-04, FR-135/136/137, D§11.4): one route per report
 * key; every report renders the same shell — filter bar, one chart
 * (FR-136), DataTable, CSV export button — with filter/sort state in URL
 * query params so it survives navigation (FR-137) and is shareable.
 */
export function ReportPage() {
  const { reportKey } = useParams();
  if (!reportKey || !(REPORT_KEYS as readonly string[]).includes(reportKey)) {
    return (
      <section>
        <h1 className="text-2xl font-semibold">Report not found</h1>
        <p className="mt-2 text-sm text-text-muted">
          <Link to="/reports" className="text-primary hover:underline">
            Back to reports
          </Link>
        </p>
      </section>
    );
  }
  return <ReportView def={REPORT_DEFS[reportKey as ReportKey]} />;
}

function ReportView({ def }: { def: ReportDef }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const params = useMemo(() => parseReportParams(def.params, searchParams), [def, searchParams]);
  const apiQuery = toReportApiQuery(def.params, params);

  const report = useQuery({
    queryKey: ['reports', def.key, apiQuery],
    queryFn: () => fetchReport<unknown>(def.key, apiQuery),
    placeholderData: keepPreviousData,
  });

  const update = (patch: Partial<ReportParams>): void => {
    const next: ReportParams = {
      filters: { ...params.filters, ...patch.filters },
      sort: patch.sort ?? params.sort,
    };
    // Dropped filters arrive as empty strings; strip them from the URL.
    for (const key of Object.keys(next.filters)) {
      if (!next.filters[key]) delete next.filters[key];
    }
    setSearchParams(serializeReportParams(def.params, next), { replace: false });
  };

  const sort: SortState | undefined = params.sort
    ? {
        column: params.sort.split(':')[0],
        direction: params.sort.split(':')[1] as 'asc' | 'desc',
      }
    : undefined;

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs text-text-muted">
            <Link to="/reports" className="hover:underline">
              Reports
            </Link>
          </p>
          <h1 className="text-2xl font-semibold text-text">{def.title}</h1>
          <p className="mt-1 max-w-2xl text-sm text-text-muted">{def.description}</p>
        </div>
        <a
          href={csvExportUrl(def.key, apiQuery)}
          download
          data-testid="export-csv"
          className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-white dark:text-slate-900"
        >
          Export CSV
        </a>
      </div>

      {def.params.filters.length > 0 && (
        <ReportFilterBar
          fields={def.params.filters}
          values={params.filters}
          onChange={(key, value) => update({ filters: { [key]: value } })}
          onReset={() => setSearchParams(new URLSearchParams(), { replace: false })}
        />
      )}

      {report.isError ? (
        <p
          role="alert"
          className="rounded-md border border-red-300 bg-red-50 p-4 text-sm text-red-800"
        >
          {report.error instanceof ApiError
            ? messageForProblem(report.error.problem)
            : 'Failed to load the report.'}
        </p>
      ) : (
        <>
          {report.data != null && (
            <div
              className="rounded-lg border border-border-token bg-surface p-4"
              data-testid="report-chart"
            >
              <h2 className="text-sm font-semibold">{def.chartTitle}</h2>
              <div className="mt-2 h-64">
                <ResponsiveContainer width="100%" height="100%">
                  {def.chart(report.data)}
                </ResponsiveContainer>
              </div>
            </div>
          )}
          <DataTable
            columns={def.columns}
            data={report.data != null ? def.rows(report.data) : []}
            getRowId={def.rowId}
            sort={sort}
            onSortChange={(next) => update({ sort: `${next.column}:${next.direction}` })}
            sortableColumns={def.params.sortable}
            emptyMessage="No rows match the current filters."
            isLoading={report.isLoading}
          />
          {report.data != null && def.extra?.(report.data)}
        </>
      )}
    </section>
  );
}

function ReportFilterBar({
  fields,
  values,
  onChange,
  onReset,
}: {
  fields: FilterFieldDef[];
  values: Record<string, string>;
  onChange: (key: string, value: string) => void;
  onReset: () => void;
}) {
  const needsManufacturers = fields.some((f) => f.kind === 'manufacturer');
  const manufacturers = useQuery({
    queryKey: ['manufacturers'],
    queryFn: fetchManufacturers,
    enabled: needsManufacturers,
  });
  const hasFilters = Object.values(values).some(Boolean);

  return (
    <div className="flex flex-wrap items-end gap-3 rounded-lg border border-border-token bg-surface p-3">
      {fields.map((field) => (
        <label key={field.key} className="flex flex-col gap-1 text-xs text-text-muted">
          {field.label}
          {field.kind === 'select' ? (
            <select
              value={values[field.key] ?? ''}
              onChange={(e) => onChange(field.key, e.target.value)}
              className={selectClass}
            >
              <option value="">All</option>
              {field.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          ) : field.kind === 'manufacturer' ? (
            <select
              value={values[field.key] ?? ''}
              onChange={(e) => onChange(field.key, e.target.value)}
              className={selectClass}
            >
              <option value="">All</option>
              {(manufacturers.data ?? []).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          ) : field.kind === 'date' ? (
            <input
              type="date"
              value={values[field.key] ?? ''}
              onChange={(e) => onChange(field.key, e.target.value)}
              className={selectClass}
            />
          ) : (
            <input
              type="number"
              min={field.min}
              max={field.max}
              value={values[field.key] ?? ''}
              onChange={(e) => onChange(field.key, e.target.value)}
              className={selectClass}
            />
          )}
        </label>
      ))}
      {hasFilters && (
        <button
          type="button"
          onClick={onReset}
          className="rounded-md px-3 py-1.5 text-sm text-text-muted hover:text-text"
        >
          Clear filters
        </button>
      )}
    </div>
  );
}
