import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import { AssetStatusBadge, StatusBadge, dateSeverity } from '@/components/status-badge';
import { ApiError } from '@/lib/api';
import { messageForProblem } from '@/lib/error-catalog';
import { useSessionUser } from '@/features/auth/session-provider';
import { DecommissionRecordCard } from '@/features/decommission/decommission-record-card';
import { fetchAssetDetail, fetchSchedules, searchEmployees, updateAsset } from './assets-api';
import { AttachmentsPanel } from './attachments-panel';
import { SPEC_FIELDS } from './spec-fields';
import type { AssetDetail } from './types';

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
};

const SOURCE_LABELS: Record<AssetDetail['computed']['schedule']['source'], string> = {
  ASSET: 'asset override',
  CATEGORY: 'category default',
  GLOBAL: 'global default',
};

/** "14 months (1 yr 2 mo)" — humanized computed age (FR-111). */
export function formatAge(months: number): string {
  const plural = months === 1 ? 'month' : 'months';
  if (months < 12) return `${months} ${plural}`;
  const years = Math.floor(months / 12);
  const rest = months % 12;
  const inner = rest === 0 ? `${years} yr` : `${years} yr ${rest} mo`;
  return `${months} ${plural} (${inner})`;
}

const selectClass =
  'rounded-md border border-border-token bg-surface px-2 py-1.5 text-sm text-text';

/**
 * Asset detail (P4-08, FR-101/111/112): full record view with the computed
 * depreciation block (age, lifecycle date, current value), effective
 * schedule name + source with an override control for HR/App Admins
 * (FR-112 #3), status transitions, and audit-visible timestamps. The
 * assignment typeahead is stubbed until the employees API lands (P8-03).
 */
export function AssetDetailPage() {
  const { id } = useParams<{ id: string }>();
  const user = useSessionUser();
  const canEdit = user?.role === 'HR_ADMIN' || user?.role === 'APP_ADMIN';

  const asset = useQuery({
    queryKey: ['asset', id],
    queryFn: () => fetchAssetDetail(id!),
    enabled: Boolean(id),
  });

  if (asset.isLoading) {
    return <p className="p-4 text-sm text-text-muted">Loading asset…</p>;
  }
  if (asset.isError || !asset.data) {
    return (
      <p
        role="alert"
        className="rounded-md border border-red-300 bg-red-50 p-4 text-sm text-red-800"
      >
        {asset.error instanceof ApiError
          ? messageForProblem(asset.error.problem)
          : 'Failed to load the asset.'}
      </p>
    );
  }

  const a = asset.data;
  const decommissioned = a.status === 'DECOMMISSIONED';
  const mutable = canEdit && !decommissioned;

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="grow">
          <h1 className="text-2xl font-semibold text-text">{a.assetTag}</h1>
          <p className="text-sm text-text-muted">
            {a.manufacturerOther ?? a.manufacturer.name} {a.model}
          </p>
        </div>
        <AssetStatusBadge status={a.status} />
        {mutable && (
          <>
            <Link
              to={`/assets/${a.id}/decommission`}
              className="rounded-md border border-border-token px-4 py-2 text-sm font-medium text-text hover:bg-surface-raised"
            >
              {a.status === 'LOST_STOLEN' ? 'Write off…' : 'Decommission…'}
            </Link>
            <Link
              to={`/assets/${a.id}/edit`}
              className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-white dark:text-slate-900"
            >
              Edit
            </Link>
          </>
        )}
      </div>

      {decommissioned && (
        <div className="lg:col-span-2">
          <Card title="Decommission record">
            <DecommissionRecordCard assetId={a.id} />
          </Card>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Details">
          <Dl
            rows={[
              ['Category', CATEGORY_LABELS[a.category]],
              ['Manufacturer', a.manufacturerOther ?? a.manufacturer.name],
              ['Model', a.model],
              ['Model number', a.modelNumber],
              ['Serial number', a.serialNumber],
              ['Physical asset tag', a.physicalAssetTag],
              ['Condition', titleCase(a.currentCondition)],
              ['Notes', a.notes],
            ]}
          />
        </Card>

        <DepreciationCard asset={a} canEdit={mutable} />

        <Card title="Specifications">
          <Dl
            rows={SPEC_FIELDS[a.category]
              .filter((f) => a.specs[f.name] !== undefined && a.specs[f.name] !== null)
              .map((f) => [f.label, specValue(a.specs[f.name])])}
            emptyMessage="No specifications recorded."
          />
        </Card>

        <AssignmentStatusCard asset={a} canEdit={mutable} />

        <Card title="Purchase">
          {a.purchase ? (
            <Dl
              rows={[
                ['Price', `$${a.purchase.price}`],
                ['Purchase date', a.purchase.purchaseDate],
                ['Vendor', a.purchase.vendor],
                ['PO / invoice number', a.purchase.poInvoiceNumber],
                ['Payment method', a.purchase.paymentMethod && titleCase(a.purchase.paymentMethod)],
                ['Condition at purchase', titleCase(a.purchase.conditionAtPurchase)],
              ]}
            />
          ) : (
            <p className="text-sm text-text-muted">No purchase record.</p>
          )}
        </Card>

        <Card title="Warranty">
          {a.warranty && a.warranty.warrantyType !== 'NONE' ? (
            <Dl
              rows={[
                ['Type', titleCase(a.warranty.warrantyType)],
                ['Start date', a.warranty.startDate],
                [
                  'End date',
                  a.warranty.endDate && (
                    <StatusBadge severity={dateSeverity(a.warranty.endDate)}>
                      {dateSeverity(a.warranty.endDate) === 'red'
                        ? `Expired ${a.warranty.endDate}`
                        : a.warranty.endDate}
                    </StatusBadge>
                  ),
                ],
                ['Provider contact', a.warranty.providerContact],
                ['Terms / notes', a.warranty.termsNotes],
              ]}
            />
          ) : (
            <p className="text-sm text-text-muted">No warranty (type: None).</p>
          )}
        </Card>

        <Card title="Record">
          <Dl
            rows={[
              ['Created', formatTimestamp(a.createdAt)],
              ['Last updated', formatTimestamp(a.updatedAt)],
            ]}
          />
        </Card>

        <div className="lg:col-span-2">
          <Card title="Attachments">
            <AttachmentsPanel assetId={a.id} canEdit={mutable} />
          </Card>
        </div>
      </div>
    </section>
  );
}

/**
 * Computed depreciation block (FR-111, D§5.3/5.5) + effective schedule
 * name/source with the HR/App Admin override control (FR-112 #3). Values
 * are query-time computed by the API — never stored, never recomputed here.
 */
function DepreciationCard({ asset, canEdit }: { asset: AssetDetail; canEdit: boolean }) {
  const { computed } = asset;
  const lifecycleSeverity = dateSeverity(computed.lifecycleEndDate);
  return (
    <Card title="Depreciation">
      <Dl
        rows={[
          ['Age', computed.monthsElapsed !== null && formatAge(computed.monthsElapsed)],
          ['Current value', computed.currentValue !== null && `$${computed.currentValue}`],
          [
            'Lifecycle end',
            computed.lifecycleEndDate && (
              <StatusBadge severity={lifecycleSeverity}>
                {lifecycleSeverity === 'red'
                  ? `Complete (${computed.lifecycleEndDate})`
                  : computed.lifecycleEndDate}
              </StatusBadge>
            ),
          ],
          [
            'Schedule',
            <span key="schedule">
              {computed.schedule.name}{' '}
              <span className="text-text-muted">
                · {SOURCE_LABELS[computed.schedule.source]} · {computed.schedule.lifeMonths} mo
              </span>
            </span>,
          ],
        ]}
      />
      {canEdit && <ScheduleOverrideControl asset={asset} />}
    </Card>
  );
}

/** Set or clear the asset-level schedule override (FR-112 #2/#3, D§5.5). */
function ScheduleOverrideControl({ asset }: { asset: AssetDetail }) {
  const [scheduleId, setScheduleId] = useState('');
  const queryClient = useQueryClient();
  const schedules = useQuery({ queryKey: ['schedules'], queryFn: fetchSchedules });

  const mutation = useMutation({
    mutationFn: (id: string | null) => updateAsset(asset.id, { depreciationScheduleId: id }),
    onSuccess: (detail) => {
      queryClient.setQueryData(['asset', asset.id], detail);
      void queryClient.invalidateQueries({ queryKey: ['assets'] });
      setScheduleId('');
    },
  });

  const active = (schedules.data ?? []).filter((s) => !s.archived);

  return (
    <div className="mt-3 space-y-2 border-t border-border-token pt-3">
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Override schedule"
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
          className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40 dark:text-slate-900"
        >
          Apply override
        </button>
        {asset.depreciationScheduleId && (
          <button
            type="button"
            disabled={mutation.isPending}
            onClick={() => mutation.mutate(null)}
            className="rounded-md border border-border-token px-3 py-1.5 text-sm hover:bg-surface-raised disabled:opacity-40"
          >
            Clear override
          </button>
        )}
      </div>
      {mutation.isError && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {mutation.error instanceof ApiError
            ? messageForProblem(mutation.error.problem)
            : 'Failed to update the schedule.'}
        </p>
      )}
    </div>
  );
}

/**
 * Assignment + status transitions (FR-105). The server owns the state
 * machine: auto transitions (assign ⇢ ASSIGNED, unassign ⇢ IN_STOCK) and
 * rejections surface here via the problem catalog. The assignee typeahead
 * lists only active imported employees (FR-172, P8-03).
 */
function AssignmentStatusCard({ asset, canEdit }: { asset: AssetDetail; canEdit: boolean }) {
  const [status, setStatus] = useState('');
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: (patch: Record<string, unknown>) => updateAsset(asset.id, patch),
    onSuccess: (detail) => {
      queryClient.setQueryData(['asset', asset.id], detail);
      void queryClient.invalidateQueries({ queryKey: ['assets'] });
      setStatus('');
    },
  });

  // ASSIGNED is only reachable by assigning someone (FR-105 auto
  // transition); offering it directly would just be a guaranteed 409.
  const statusOptions = Object.keys(STATUS_LABELS).filter(
    (s) => s !== asset.status && s !== 'ASSIGNED',
  );

  return (
    <Card title="Assignment & status">
      <Dl
        rows={[
          [
            'Assigned to',
            asset.assignedTo && (
              <span key="assignee">
                {asset.assignedTo.fullName}{' '}
                <span className="text-text-muted">· {asset.assignedTo.primaryEmail}</span>
              </span>
            ),
          ],
          ['Status', <AssetStatusBadge key="status" status={asset.status} />],
        ]}
      />
      {canEdit && (
        <div className="mt-3 space-y-3 border-t border-border-token pt-3">
          <div className="flex flex-wrap items-center gap-2">
            {asset.assignedTo ? (
              <button
                type="button"
                disabled={mutation.isPending}
                onClick={() => mutation.mutate({ assignedTo: null })}
                className="rounded-md border border-border-token px-3 py-1.5 text-sm hover:bg-surface-raised disabled:opacity-40"
              >
                Unassign
              </button>
            ) : (
              <EmployeeTypeahead
                disabled={mutation.isPending}
                onSelect={(employeeId) => mutation.mutate({ assignedTo: employeeId })}
              />
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Change status"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className={selectClass}
            >
              <option value="">Change status…</option>
              {statusOptions.map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABELS[s]}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!status || mutation.isPending}
              onClick={() => mutation.mutate({ status })}
              className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40 dark:text-slate-900"
            >
              Apply status
            </button>
          </div>
          {mutation.isError && (
            <p role="alert" className="text-sm text-red-700 dark:text-red-300">
              {mutation.error instanceof ApiError
                ? messageForProblem(mutation.error.problem)
                : 'Failed to update the asset.'}
            </p>
          )}
        </div>
      )}
    </Card>
  );
}

/**
 * Employees typeahead (FR-172, P8-03): debounced search over active
 * imported employees by name or email; selecting one assigns immediately
 * (the FR-105 auto transition to ASSIGNED happens server-side).
 */
function EmployeeTypeahead({
  disabled,
  onSelect,
}: {
  disabled: boolean;
  onSelect: (employeeId: string) => void;
}) {
  const [term, setTerm] = useState('');
  const [debounced, setDebounced] = useState('');
  const [open, setOpen] = useState(false);
  const debounceTimer = useRef<number | undefined>(undefined);

  const employees = useQuery({
    queryKey: ['employees', debounced],
    queryFn: () => searchEmployees(debounced),
    enabled: open,
  });

  const onChange = (value: string): void => {
    setTerm(value);
    setOpen(true);
    window.clearTimeout(debounceTimer.current);
    debounceTimer.current = window.setTimeout(() => setDebounced(value), 200);
  };

  return (
    <div className="relative w-full max-w-sm">
      <input
        type="text"
        role="combobox"
        aria-label="Assign to employee"
        aria-expanded={open}
        placeholder="Search employees by name or email…"
        disabled={disabled}
        value={term}
        onChange={(e) => onChange(e.target.value)}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 150)}
        className={`${selectClass} w-full`}
      />
      {open && (
        <ul
          role="listbox"
          aria-label="Employee results"
          className="absolute z-10 mt-1 max-h-56 w-full overflow-auto rounded-md border border-border-token bg-surface shadow-lg"
        >
          {employees.isLoading ? (
            <li className="px-3 py-2 text-sm text-text-muted">Searching…</li>
          ) : (employees.data ?? []).length === 0 ? (
            <li className="px-3 py-2 text-sm text-text-muted">No active employees match.</li>
          ) : (
            (employees.data ?? []).map((e) => (
              <li key={e.id} role="option" aria-selected={false}>
                <button
                  type="button"
                  onMouseDown={(ev) => ev.preventDefault()}
                  onClick={() => {
                    setOpen(false);
                    setTerm('');
                    onSelect(e.id);
                  }}
                  className="w-full px-3 py-2 text-left text-sm hover:bg-surface-raised"
                >
                  <span className="text-text">{e.fullName}</span>{' '}
                  <span className="text-text-muted">· {e.primaryEmail}</span>
                </button>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-border-token bg-surface p-4">
      <h2 className="mb-3 text-sm font-semibold tracking-wide text-text-muted uppercase">
        {title}
      </h2>
      {children}
    </div>
  );
}

/** Definition list; rows with empty values render an em-dash. */
function Dl({ rows, emptyMessage }: { rows: [string, React.ReactNode][]; emptyMessage?: string }) {
  if (rows.length === 0 && emptyMessage) {
    return <p className="text-sm text-text-muted">{emptyMessage}</p>;
  }
  return (
    <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1.5 text-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-text-muted">{label}</dt>
          <dd className="text-text">
            {value === null || value === undefined || value === '' || value === false ? (
              <span className="text-text-muted">—</span>
            ) : (
              value
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function specValue(value: unknown): React.ReactNode {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return String(value);
}

function titleCase(value: string): string {
  return value
    .toLowerCase()
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function formatTimestamp(iso: string): string {
  return new Date(iso).toLocaleString();
}
