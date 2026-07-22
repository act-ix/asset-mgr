import { useMemo, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import type { ColumnDef, RowSelectionState } from '@tanstack/react-table';
import { DataTable, TablePagination, type SortState } from '@/components/data-table';
import { AssetStatusBadge, StatusBadge, dateSeverity } from '@/components/status-badge';
import { ApiError } from '@/lib/api';
import { messageForProblem } from '@/lib/error-catalog';
import { useSessionUser } from '@/features/auth/session-provider';
import { bulkSchedule, fetchAssets, fetchManufacturers, fetchSchedules } from './assets-api';
import {
  parseListParams,
  serializeListParams,
  SORTABLE_COLUMNS,
  toApiQuery,
  type AssetListParams,
} from './list-params';
import {
  ASSET_CATEGORIES,
  ASSET_STATUSES,
  type AssetListItem,
  type BulkScheduleResult,
} from './types';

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

const selectClass =
  'rounded-md border border-border-token bg-surface px-2 py-1.5 text-sm text-text';

/**
 * Asset list (P4-06, FR-135/137, D§11.4/11.5): server-driven DataTable with
 * whitelisted filters/sorts serialized to URL params, D§11.5 badges, and
 * row multi-select + bulk schedule actions for HR/App Admins (FR-112 #2).
 */
export function AssetListPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const params = useMemo(() => parseListParams(searchParams), [searchParams]);
  const [selection, setSelection] = useState<RowSelectionState>({});
  // Result outlives the bar (which unmounts when the selection clears).
  const [bulkResult, setBulkResult] = useState<BulkScheduleResult | null>(null);
  const user = useSessionUser();
  const canBulk = user?.role === 'HR_ADMIN' || user?.role === 'APP_ADMIN';

  const assets = useQuery({
    queryKey: ['assets', toApiQuery(params)],
    queryFn: () => fetchAssets(toApiQuery(params)),
    placeholderData: keepPreviousData,
  });
  const manufacturers = useQuery({ queryKey: ['manufacturers'], queryFn: fetchManufacturers });

  const update = (patch: Partial<AssetListParams>): void => {
    // Any filter/sort change returns to page 1; paging changes keep filters.
    const next = { ...params, page: 1, ...patch };
    setSearchParams(serializeListParams(next), { replace: false });
  };

  const sort: SortState = {
    column: params.sort.split(':')[0],
    direction: params.sort.split(':')[1] as 'asc' | 'desc',
  };

  const columns = useMemo<ColumnDef<AssetListItem, unknown>[]>(() => {
    const base: ColumnDef<AssetListItem, unknown>[] = [
      {
        id: 'assetTag',
        header: 'Tag',
        cell: ({ row }) => (
          <Link
            to={`/assets/${row.original.id}`}
            className="font-medium text-primary hover:underline"
          >
            {row.original.assetTag}
          </Link>
        ),
      },
      {
        id: 'model',
        header: 'Model',
        cell: ({ row }) => (
          <div>
            <div>{row.original.model}</div>
            <div className="text-xs text-text-muted">
              {row.original.manufacturerOther ?? row.original.manufacturer.name} ·{' '}
              {row.original.serialNumber}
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
        id: 'assignedTo',
        header: 'Assigned to',
        cell: ({ row }) =>
          row.original.assignedTo ? (
            row.original.assignedTo.fullName
          ) : (
            <span className="text-text-muted">—</span>
          ),
      },
      {
        id: 'purchaseDate',
        header: 'Purchased',
        cell: ({ row }) => row.original.purchaseDate ?? <span className="text-text-muted">—</span>,
      },
      {
        id: 'warranty',
        header: 'Warranty',
        cell: ({ row }) => {
          const { warrantyType, warrantyEndDate } = row.original;
          if (!warrantyType || warrantyType === 'NONE') {
            return <StatusBadge severity="neutral">None</StatusBadge>;
          }
          const severity = dateSeverity(warrantyEndDate);
          return (
            <StatusBadge severity={severity}>
              {severity === 'red' ? 'Expired' : (warrantyEndDate ?? warrantyType)}
            </StatusBadge>
          );
        },
      },
      {
        id: 'lifecycle',
        header: 'Lifecycle end',
        cell: ({ row }) => {
          const date = row.original.lifecycleEndDate;
          if (!date) return <span className="text-text-muted">—</span>;
          const severity = dateSeverity(date);
          return (
            <StatusBadge severity={severity}>{severity === 'red' ? 'Complete' : date}</StatusBadge>
          );
        },
      },
    ];
    if (!canBulk) return base;
    return [
      {
        id: 'select',
        header: () => <span className="sr-only">Select</span>,
        cell: ({ row }) => (
          <input
            type="checkbox"
            aria-label={`Select ${row.original.assetTag}`}
            checked={row.getIsSelected()}
            onChange={row.getToggleSelectedHandler()}
          />
        ),
      },
      ...base,
    ];
  }, [canBulk]);

  const selectedIds = Object.keys(selection).filter((id) => selection[id]);

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold text-text">Assets</h1>
        {canBulk && (
          <Link
            to="/assets/new"
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-white dark:text-slate-900"
          >
            Add asset
          </Link>
        )}
      </div>

      <FilterBar
        params={params}
        manufacturers={manufacturers.data ?? []}
        onChange={update}
        onReset={() => setSearchParams(new URLSearchParams(), { replace: false })}
      />

      {canBulk && selectedIds.length > 0 && (
        <BulkActionsBar
          selectedIds={selectedIds}
          onResult={(result) => {
            setBulkResult(result);
            setSelection({});
          }}
        />
      )}

      {bulkResult && (
        <p role="status" className="text-sm text-text-muted">
          {bulkResult.applied} asset{bulkResult.applied === 1 ? '' : 's'} updated
          {bulkResult.skippedDecommissioned > 0 &&
            `; ${bulkResult.skippedDecommissioned} decommissioned asset${
              bulkResult.skippedDecommissioned === 1 ? '' : 's'
            } skipped`}
          .
        </p>
      )}

      {assets.isError ? (
        <p
          role="alert"
          className="rounded-md border border-red-300 bg-red-50 p-4 text-sm text-red-800"
        >
          {assets.error instanceof ApiError
            ? messageForProblem(assets.error.problem)
            : 'Failed to load assets.'}
        </p>
      ) : (
        <>
          <DataTable
            columns={columns}
            data={assets.data?.items ?? []}
            getRowId={(row) => row.id}
            sort={sort}
            onSortChange={(next) => update({ sort: `${next.column}:${next.direction}` })}
            sortableColumns={SORTABLE_COLUMNS}
            rowSelection={canBulk ? selection : undefined}
            onRowSelectionChange={canBulk ? setSelection : undefined}
            emptyMessage="No assets match the current filters."
            isLoading={assets.isLoading}
          />
          <TablePagination
            page={assets.data?.page ?? params.page}
            pageSize={assets.data?.pageSize ?? params.pageSize}
            totalItems={assets.data?.totalItems ?? 0}
            onPageChange={(page) => setSearchParams(serializeListParams({ ...params, page }))}
          />
        </>
      )}
    </section>
  );
}

function FilterBar({
  params,
  manufacturers,
  onChange,
  onReset,
}: {
  params: AssetListParams;
  manufacturers: { id: string; name: string }[];
  onChange: (patch: Partial<AssetListParams>) => void;
  onReset: () => void;
}) {
  const hasFilters =
    params.category ??
    params.status ??
    params.manufacturerId ??
    params.search ??
    params.purchasedAfter ??
    params.purchasedBefore;
  return (
    <div className="flex flex-wrap items-end gap-3 rounded-lg border border-border-token bg-surface p-3">
      <label className="flex flex-col gap-1 text-xs text-text-muted">
        Search
        <input
          type="search"
          defaultValue={params.search ?? ''}
          placeholder="Serial, model, tag…"
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              onChange({ search: e.currentTarget.value.trim() || undefined });
            }
          }}
          className={selectClass}
        />
      </label>
      <label className="flex flex-col gap-1 text-xs text-text-muted">
        Category
        <select
          value={params.category ?? ''}
          onChange={(e) => onChange({ category: (e.target.value || undefined) as never })}
          className={selectClass}
        >
          <option value="">All</option>
          {ASSET_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {CATEGORY_LABELS[c]}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-xs text-text-muted">
        Status
        <select
          value={params.status ?? ''}
          onChange={(e) => onChange({ status: (e.target.value || undefined) as never })}
          className={selectClass}
        >
          <option value="">All</option>
          {ASSET_STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABELS[s]}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-xs text-text-muted">
        Manufacturer
        <select
          value={params.manufacturerId ?? ''}
          onChange={(e) => onChange({ manufacturerId: e.target.value || undefined })}
          className={selectClass}
        >
          <option value="">All</option>
          {manufacturers.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-xs text-text-muted">
        Purchased after
        <input
          type="date"
          value={params.purchasedAfter ?? ''}
          onChange={(e) => onChange({ purchasedAfter: e.target.value || undefined })}
          className={selectClass}
        />
      </label>
      <label className="flex flex-col gap-1 text-xs text-text-muted">
        Purchased before
        <input
          type="date"
          value={params.purchasedBefore ?? ''}
          onChange={(e) => onChange({ purchasedBefore: e.target.value || undefined })}
          className={selectClass}
        />
      </label>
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

/**
 * Bulk schedule actions (FR-112 #2, D§11.4): apply/clear over the selected
 * rows, surfacing applied vs skipped-decommissioned counts from the API.
 */
function BulkActionsBar({
  selectedIds,
  onResult,
}: {
  selectedIds: string[];
  onResult: (result: BulkScheduleResult) => void;
}) {
  const [scheduleId, setScheduleId] = useState('');
  const queryClient = useQueryClient();
  const schedules = useQuery({ queryKey: ['schedules'], queryFn: fetchSchedules });

  const mutation = useMutation({
    mutationFn: (id: string | null) => bulkSchedule(selectedIds, id),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['assets'] });
      void queryClient.invalidateQueries({ queryKey: ['schedules'] });
      onResult(res);
    },
  });

  const active = (schedules.data ?? []).filter((s) => !s.archived);

  return (
    <div className="space-y-2">
      <div
        role="toolbar"
        aria-label="Bulk actions"
        className="flex flex-wrap items-center gap-3 rounded-lg border border-primary/40 bg-surface-raised p-3 text-sm text-text"
      >
        <span className="font-medium">{selectedIds.length} selected</span>
        <select
          aria-label="Depreciation schedule"
          value={scheduleId}
          onChange={(e) => setScheduleId(e.target.value)}
          className={selectClass}
        >
          <option value="">Choose schedule…</option>
          {active.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} ({s.usefulLifeMonths} mo)
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={!scheduleId || mutation.isPending}
          onClick={() => mutation.mutate(scheduleId)}
          className="rounded-md bg-primary px-3 py-1.5 font-medium text-white disabled:opacity-40 dark:text-slate-900"
        >
          Apply schedule
        </button>
        <button
          type="button"
          disabled={mutation.isPending}
          onClick={() => mutation.mutate(null)}
          className="rounded-md border border-border-token px-3 py-1.5 hover:bg-surface disabled:opacity-40"
        >
          Clear schedule
        </button>
      </div>
      {mutation.isError && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {mutation.error instanceof ApiError
            ? messageForProblem(mutation.error.problem)
            : 'Bulk update failed.'}
        </p>
      )}
    </div>
  );
}
