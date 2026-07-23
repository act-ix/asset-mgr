/**
 * System Settings — application, manufacturers, depreciation schedules,
 * and user management sections (P8-05, FR-180 #4/#5/#7, FR-165, DEC-01/02/07).
 * Rendered inside the P8-04 SettingsPage shell; App Admin only (the server
 * enforces this on every endpoint regardless — FR-166).
 */
import { useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/lib/api';
import { messageForProblem } from '@/lib/error-catalog';
import { cn } from '@/lib/utils';
import {
  ASSET_CATEGORIES,
  USER_ROLES,
  archiveSchedule,
  assignCategorySchedule,
  clearCategorySchedule,
  createManufacturer,
  createSchedule,
  fetchApplicationSettings,
  fetchCategoryAssignment,
  fetchManufacturers,
  fetchSchedules,
  fetchUsers,
  patchUser,
  putApplicationSettings,
  updateManufacturer,
  updateSchedule,
  type AdminUser,
  type AssetCategory,
  type Manufacturer,
  type ResidualType,
  type Schedule,
  type ScheduleBody,
  type UserRole,
} from './admin-api';

const inputClass =
  'rounded-md border border-border-token bg-background px-2 py-1.5 text-sm text-text';
const buttonClass =
  'rounded-md border border-border-token px-3 py-1.5 text-sm font-medium hover:bg-surface-raised disabled:opacity-50';
const primaryButtonClass =
  'rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-white dark:text-slate-900 disabled:opacity-50';

const INTERVAL_CHOICES: { value: number; label: string }[] = [
  { value: 6, label: '6 months before' },
  { value: 3, label: '3 months before' },
  { value: 2, label: '2 months before' },
  { value: 1, label: '1 month before' },
  { value: 0, label: 'On the event date' },
];

function errorMessage(err: unknown): string {
  return err instanceof ApiError ? messageForProblem(err.problem) : 'Request failed.';
}

function Banner({ state }: { state: { ok: boolean; message: string } | null }) {
  if (!state) return null;
  return (
    <p
      role="status"
      className={cn(
        'rounded-md border p-2 text-sm',
        state.ok
          ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200'
          : 'border-red-300 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-200',
      )}
    >
      {state.message}
    </p>
  );
}

function Field({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-xs font-medium text-text-muted">
      {label}
      {children}
    </label>
  );
}

// ---------- Application settings (FR-180 #5, DEC-01/02, AC-12) ----------

export function ApplicationSettingsSection() {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ['settings', 'application'],
    queryFn: fetchApplicationSettings,
  });
  const [form, setForm] = useState<{
    lifecycleMonths: string;
    residualValue: string;
    intervals: number[];
  } | null>(null);
  const [banner, setBanner] = useState<{ ok: boolean; message: string } | null>(null);

  const save = useMutation({
    mutationFn: (body: { lifecycleMonths: number; residualValue: string; intervals: number[] }) =>
      putApplicationSettings({
        lifecycleMonths: body.lifecycleMonths,
        residualValue: body.residualValue,
        notificationIntervals: body.intervals,
        currency: 'USD',
      }),
    onSuccess: () => {
      setBanner({
        ok: true,
        message:
          'Saved. Lifecycle dates, notifications, and depreciation reports now use the new values; frozen book values on completed decommissions are unchanged (AC-12).',
      });
      void queryClient.invalidateQueries({ queryKey: ['settings', 'application'] });
    },
    onError: (err) => setBanner({ ok: false, message: errorMessage(err) }),
  });

  if (query.isLoading) return <p className="text-sm text-text-muted">Loading…</p>;
  if (query.isError || !query.data) {
    return <Banner state={{ ok: false, message: errorMessage(query.error) }} />;
  }
  const data = query.data;
  const state = form ?? {
    lifecycleMonths: String(data.lifecycleMonths),
    residualValue: data.residualValue,
    intervals: data.notificationIntervals,
  };
  const set = (patch: Partial<typeof state>) => setForm({ ...state, ...patch });

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
        <Field label="Lifecycle duration (months)">
          <input
            type="number"
            min={1}
            max={120}
            className={inputClass}
            value={state.lifecycleMonths}
            onChange={(e) => set({ lifecycleMonths: e.target.value })}
          />
        </Field>
        <Field label="Residual value (USD)">
          <input
            className={inputClass}
            value={state.residualValue}
            onChange={(e) => set({ residualValue: e.target.value })}
          />
        </Field>
        <Field label="Currency">
          <input className={inputClass} value={data.currency} readOnly disabled />
        </Field>
        <Field label="Session timeout (fixed in v1)">
          <input
            className={inputClass}
            value={`${data.sessionTimeoutMinutes} minutes`}
            readOnly
            disabled
          />
        </Field>
      </div>
      <fieldset className="space-y-1">
        <legend className="text-xs font-medium text-text-muted">
          Notification intervals (warranty expiration and lifecycle completion)
        </legend>
        <div className="flex flex-wrap gap-3">
          {INTERVAL_CHOICES.map((c) => (
            <label key={c.value} className="flex items-center gap-1.5 text-sm text-text">
              <input
                type="checkbox"
                checked={state.intervals.includes(c.value)}
                onChange={(e) =>
                  set({
                    intervals: e.target.checked
                      ? [...state.intervals, c.value].sort((a, b) => b - a)
                      : state.intervals.filter((v) => v !== c.value),
                  })
                }
              />
              {c.label}
            </label>
          ))}
        </div>
      </fieldset>
      <p className="text-xs text-text-muted">
        These are the global fallback valuation parameters — assets with an assigned depreciation
        schedule (below) use the schedule instead. Lifecycle completion always uses the global
        duration (DEC-01/DEC-07).
      </p>
      <div className="flex items-center gap-3">
        <button
          type="button"
          className={primaryButtonClass}
          disabled={save.isPending || state.intervals.length === 0}
          onClick={() =>
            save.mutate({
              lifecycleMonths: Number(state.lifecycleMonths),
              residualValue: state.residualValue,
              intervals: state.intervals,
            })
          }
        >
          Save application settings
        </button>
      </div>
      <Banner state={banner} />
    </div>
  );
}

// ---------- Manufacturers (FR-102) ----------

function ManufacturerRow({ m }: { m: Manufacturer }) {
  const queryClient = useQueryClient();
  const [banner, setBanner] = useState<{ ok: boolean; message: string } | null>(null);
  const mutate = useMutation({
    mutationFn: (body: Partial<{ active: boolean; categories: AssetCategory[] }>) =>
      updateManufacturer(m.id, body),
    onSuccess: () => {
      setBanner(null);
      void queryClient.invalidateQueries({ queryKey: ['settings', 'manufacturers'] });
    },
    onError: (err) => setBanner({ ok: false, message: errorMessage(err) }),
  });

  return (
    <tr className={cn('border-t border-border-token', !m.active && 'opacity-60')}>
      <td className="px-2 py-1.5 text-sm text-text">{m.name}</td>
      <td className="px-2 py-1.5">
        <div className="flex flex-wrap gap-2">
          {ASSET_CATEGORIES.map((c) => (
            <label key={c} className="flex items-center gap-1 text-xs text-text-muted">
              <input
                type="checkbox"
                checked={m.categories.includes(c)}
                disabled={mutate.isPending}
                onChange={(e) => {
                  const next = e.target.checked
                    ? ([...m.categories, c] as AssetCategory[])
                    : (m.categories.filter((x) => x !== c) as AssetCategory[]);
                  if (next.length > 0) mutate.mutate({ categories: next });
                }}
              />
              {c.charAt(0) + c.slice(1).toLowerCase()}
            </label>
          ))}
        </div>
      </td>
      <td className="px-2 py-1.5">
        <button
          type="button"
          className={buttonClass}
          disabled={mutate.isPending}
          onClick={() => mutate.mutate({ active: !m.active })}
        >
          {m.active ? 'Deactivate' : 'Reactivate'}
        </button>
        <Banner state={banner} />
      </td>
    </tr>
  );
}

export function ManufacturersSection() {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ['settings', 'manufacturers'], queryFn: fetchManufacturers });
  const [name, setName] = useState('');
  const [categories, setCategories] = useState<AssetCategory[]>([]);
  const [banner, setBanner] = useState<{ ok: boolean; message: string } | null>(null);

  const create = useMutation({
    mutationFn: () => createManufacturer({ name, categories }),
    onSuccess: () => {
      setName('');
      setCategories([]);
      setBanner(null);
      void queryClient.invalidateQueries({ queryKey: ['settings', 'manufacturers'] });
    },
    onError: (err) => setBanner({ ok: false, message: errorMessage(err) }),
  });

  if (query.isLoading) return <p className="text-sm text-text-muted">Loading…</p>;
  if (query.isError || !query.data) {
    return <Banner state={{ ok: false, message: errorMessage(query.error) }} />;
  }

  return (
    <div className="space-y-3">
      <table className="w-full text-left">
        <thead>
          <tr className="text-xs font-medium uppercase text-text-muted">
            <th className="px-2 py-1">Name</th>
            <th className="px-2 py-1">Categories</th>
            <th className="px-2 py-1">Status</th>
          </tr>
        </thead>
        <tbody>
          {query.data.items.map((m) => (
            <ManufacturerRow key={m.id} m={m} />
          ))}
        </tbody>
      </table>
      <div className="flex flex-wrap items-end gap-3 border-t border-border-token pt-3">
        <Field label="New manufacturer">
          <input
            className={inputClass}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Name"
          />
        </Field>
        <div className="flex flex-wrap gap-2 pb-1.5">
          {ASSET_CATEGORIES.map((c) => (
            <label key={c} className="flex items-center gap-1 text-xs text-text-muted">
              <input
                type="checkbox"
                checked={categories.includes(c)}
                onChange={(e) =>
                  setCategories((prev) =>
                    e.target.checked ? [...prev, c] : prev.filter((x) => x !== c),
                  )
                }
              />
              {c.charAt(0) + c.slice(1).toLowerCase()}
            </label>
          ))}
        </div>
        <button
          type="button"
          className={primaryButtonClass}
          disabled={!name.trim() || categories.length === 0 || create.isPending}
          onClick={() => create.mutate()}
        >
          Add manufacturer
        </button>
      </div>
      <Banner state={banner} />
    </div>
  );
}

// ---------- Depreciation schedules (FR-180 #7, FR-112, DEC-07) ----------

function ScheduleEditor({ initial, onDone }: { initial: Schedule | null; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    name: initial?.name ?? '',
    description: initial?.description ?? '',
    usefulLifeMonths: String(initial?.usefulLifeMonths ?? 36),
    residualType: (initial?.residualType ?? 'FIXED_USD') as ResidualType,
    residualValue: initial?.residualValue ?? '0.00',
  });
  const [banner, setBanner] = useState<{ ok: boolean; message: string } | null>(null);

  const body = (): ScheduleBody => ({
    name: form.name.trim(),
    description: form.description.trim() || null,
    usefulLifeMonths: Number(form.usefulLifeMonths),
    residualType: form.residualType,
    residualValue: form.residualValue,
  });
  const save = useMutation({
    mutationFn: () => (initial ? updateSchedule(initial.id, body()) : createSchedule(body())),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['schedules'] });
      onDone();
    },
    onError: (err) => setBanner({ ok: false, message: errorMessage(err) }),
  });

  return (
    <div className="space-y-3 rounded-md border border-border-token p-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Name">
          <input
            className={inputClass}
            value={form.name}
            onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
          />
        </Field>
        <Field label="Useful life (months, 1–120)">
          <input
            type="number"
            min={1}
            max={120}
            className={inputClass}
            value={form.usefulLifeMonths}
            onChange={(e) => setForm((f) => ({ ...f, usefulLifeMonths: e.target.value }))}
          />
        </Field>
        <Field label="Residual type">
          <select
            className={inputClass}
            value={form.residualType}
            onChange={(e) =>
              setForm((f) => ({ ...f, residualType: e.target.value as ResidualType }))
            }
          >
            <option value="FIXED_USD">Fixed USD</option>
            <option value="PERCENT">Percent of purchase price</option>
          </select>
        </Field>
        <Field label={form.residualType === 'PERCENT' ? 'Residual (%)' : 'Residual (USD)'}>
          <input
            className={inputClass}
            value={form.residualValue}
            onChange={(e) => setForm((f) => ({ ...f, residualValue: e.target.value }))}
          />
        </Field>
        <Field label="Description (optional)">
          <input
            className={inputClass}
            value={form.description}
            onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
          />
        </Field>
      </div>
      <div className="flex gap-2">
        <button
          type="button"
          className={primaryButtonClass}
          disabled={!form.name.trim() || save.isPending}
          onClick={() => save.mutate()}
        >
          {initial ? 'Save schedule' : 'Create schedule'}
        </button>
        <button type="button" className={buttonClass} onClick={onDone}>
          Cancel
        </button>
      </div>
      <Banner state={banner} />
    </div>
  );
}

function CategoryAssignmentRow({
  category,
  schedules,
}: {
  category: AssetCategory;
  schedules: Schedule[];
}) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ['category-schedule', category],
    queryFn: () => fetchCategoryAssignment(category),
  });
  const [banner, setBanner] = useState<{ ok: boolean; message: string } | null>(null);
  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['category-schedule', category] });
    void queryClient.invalidateQueries({ queryKey: ['schedules'] });
  };
  const assign = useMutation({
    mutationFn: (scheduleId: string) => assignCategorySchedule(category, scheduleId),
    onSuccess: () => {
      setBanner(null);
      invalidate();
    },
    onError: (err) => setBanner({ ok: false, message: errorMessage(err) }),
  });
  const clear = useMutation({
    mutationFn: () => clearCategorySchedule(category),
    onSuccess: () => {
      setBanner(null);
      invalidate();
    },
    onError: (err) => setBanner({ ok: false, message: errorMessage(err) }),
  });

  const current = query.data?.assignment ?? null;
  const label = category.charAt(0) + category.slice(1).toLowerCase();

  return (
    <div className="flex flex-wrap items-center gap-3 border-t border-border-token py-2 first:border-t-0">
      <span className="w-28 text-sm font-medium text-text">{label}</span>
      <select
        aria-label={`${label} schedule`}
        className={inputClass}
        value={current?.scheduleId ?? ''}
        disabled={assign.isPending || clear.isPending || query.isLoading}
        onChange={(e) => {
          if (e.target.value) assign.mutate(e.target.value);
          else if (current) clear.mutate();
        }}
      >
        <option value="">Global defaults (FR-180 #5)</option>
        {schedules
          .filter((s) => !s.archived || s.id === current?.scheduleId)
          .map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
      </select>
      <span className="text-xs text-text-muted">
        {current ? `Assigned: ${current.scheduleName}` : 'Falls back to the global settings above'}
      </span>
      <Banner state={banner} />
    </div>
  );
}

export function SchedulesSection() {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ['schedules'], queryFn: fetchSchedules });
  const [editing, setEditing] = useState<Schedule | null>(null);
  const [creating, setCreating] = useState(false);
  const [banner, setBanner] = useState<{ ok: boolean; message: string } | null>(null);

  const archive = useMutation({
    mutationFn: (id: string) => archiveSchedule(id),
    onSuccess: () => {
      setBanner(null);
      void queryClient.invalidateQueries({ queryKey: ['schedules'] });
    },
    onError: (err) => setBanner({ ok: false, message: errorMessage(err) }),
  });

  if (query.isLoading) return <p className="text-sm text-text-muted">Loading…</p>;
  if (query.isError || !query.data) {
    return <Banner state={{ ok: false, message: errorMessage(query.error) }} />;
  }
  const schedules = query.data.items;

  return (
    <div className="space-y-4">
      <table className="w-full text-left">
        <thead>
          <tr className="text-xs font-medium uppercase text-text-muted">
            <th className="px-2 py-1">Name</th>
            <th className="px-2 py-1">Life</th>
            <th className="px-2 py-1">Residual</th>
            <th className="px-2 py-1">Usage</th>
            <th className="px-2 py-1">Actions</th>
          </tr>
        </thead>
        <tbody>
          {schedules.map((s) => (
            <tr
              key={s.id}
              className={cn('border-t border-border-token', s.archived && 'opacity-60')}
            >
              <td className="px-2 py-1.5 text-sm text-text">
                {s.name}
                {s.archived && (
                  <span className="ml-2 rounded bg-surface-raised px-1.5 py-0.5 text-xs text-text-muted">
                    Archived
                  </span>
                )}
              </td>
              <td className="px-2 py-1.5 text-sm text-text">{s.usefulLifeMonths} mo</td>
              <td className="px-2 py-1.5 text-sm text-text">
                {s.residualType === 'PERCENT' ? `${s.residualValue}%` : `$${s.residualValue}`}
              </td>
              <td className="px-2 py-1.5 text-xs text-text-muted">
                {s.usage.categories.length > 0 && (
                  <span>Categories: {s.usage.categories.join(', ')} · </span>
                )}
                {s.usage.assetCount} asset{s.usage.assetCount === 1 ? '' : 's'}
              </td>
              <td className="px-2 py-1.5">
                <div className="flex gap-2">
                  <button type="button" className={buttonClass} onClick={() => setEditing(s)}>
                    Edit
                  </button>
                  {!s.archived && (
                    <button
                      type="button"
                      className={buttonClass}
                      disabled={archive.isPending}
                      onClick={() => archive.mutate(s.id)}
                    >
                      Archive
                    </button>
                  )}
                </div>
              </td>
            </tr>
          ))}
          {schedules.length === 0 && (
            <tr className="border-t border-border-token">
              <td colSpan={5} className="px-2 py-3 text-sm text-text-muted">
                No schedules yet — all assets use the global defaults.
              </td>
            </tr>
          )}
        </tbody>
      </table>
      <Banner state={banner} />
      {editing && (
        <ScheduleEditor key={editing.id} initial={editing} onDone={() => setEditing(null)} />
      )}
      {creating ? (
        <ScheduleEditor initial={null} onDone={() => setCreating(false)} />
      ) : (
        <button type="button" className={primaryButtonClass} onClick={() => setCreating(true)}>
          New schedule
        </button>
      )}
      <div>
        <h3 className="text-sm font-semibold text-text">Category assignments</h3>
        <p className="text-xs text-text-muted">
          At most one schedule per category (FR-112 #2); clearing falls back to the global defaults.
          Archiving is blocked while a schedule is assigned or in use (AC-13).
        </p>
        <div className="mt-2">
          {ASSET_CATEGORIES.map((c) => (
            <CategoryAssignmentRow key={c} category={c} schedules={schedules} />
          ))}
        </div>
      </div>
    </div>
  );
}

// ---------- User management (FR-180 #4, FR-165) ----------

function UserRow({ user, selfId }: { user: AdminUser; selfId: string | null }) {
  const queryClient = useQueryClient();
  const [banner, setBanner] = useState<{ ok: boolean; message: string } | null>(null);
  const mutate = useMutation({
    mutationFn: (body: Partial<{ role: UserRole; active: boolean }>) => patchUser(user.id, body),
    onSuccess: () => {
      setBanner(null);
      void queryClient.invalidateQueries({ queryKey: ['users'] });
    },
    onError: (err) => setBanner({ ok: false, message: errorMessage(err) }),
  });

  return (
    <tr className={cn('border-t border-border-token', !user.active && 'opacity-60')}>
      <td className="px-2 py-1.5 text-sm text-text">
        {user.displayName}
        <span className="block text-xs text-text-muted">{user.email}</span>
      </td>
      <td className="px-2 py-1.5 text-xs uppercase text-text-muted">{user.idp}</td>
      <td className="px-2 py-1.5 text-xs text-text-muted">
        {user.lastLoginAt ? new Date(user.lastLoginAt).toLocaleString() : 'Never'}
      </td>
      <td className="px-2 py-1.5">
        <select
          aria-label={`Role for ${user.email}`}
          className={inputClass}
          value={user.role}
          disabled={mutate.isPending}
          onChange={(e) => mutate.mutate({ role: e.target.value as UserRole })}
        >
          {USER_ROLES.map((r) => (
            <option key={r.id} value={r.id}>
              {r.label}
            </option>
          ))}
        </select>
      </td>
      <td className="px-2 py-1.5">
        <button
          type="button"
          className={buttonClass}
          disabled={mutate.isPending}
          onClick={() => mutate.mutate({ active: !user.active })}
        >
          {user.active ? 'Deactivate' : 'Reactivate'}
        </button>
        {user.id === selfId && <span className="ml-2 text-xs text-text-muted">(you)</span>}
        <Banner state={banner} />
      </td>
    </tr>
  );
}

export function UsersSection({ selfId }: { selfId: string | null }) {
  const query = useQuery({ queryKey: ['users'], queryFn: fetchUsers });

  if (query.isLoading) return <p className="text-sm text-text-muted">Loading…</p>;
  if (query.isError || !query.data) {
    return <Banner state={{ ok: false, message: errorMessage(query.error) }} />;
  }

  return (
    <div className="space-y-2">
      <table className="w-full text-left">
        <thead>
          <tr className="text-xs font-medium uppercase text-text-muted">
            <th className="px-2 py-1">User</th>
            <th className="px-2 py-1">IdP</th>
            <th className="px-2 py-1">Last login</th>
            <th className="px-2 py-1">Role</th>
            <th className="px-2 py-1">Status</th>
          </tr>
        </thead>
        <tbody>
          {query.data.items.map((u) => (
            <UserRow key={u.id} user={u} selfId={selfId} />
          ))}
        </tbody>
      </table>
      <p className="text-xs text-text-muted">
        Deactivated users are rejected at the next sign-in (FR-161). The last active App Admin
        cannot be demoted or deactivated.
      </p>
    </div>
  );
}
