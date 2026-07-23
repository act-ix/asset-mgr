/**
 * First-run setup wizard — guided mode (P8-09, FR-183, D§13a).
 *
 * Pre-auth route at /setup: a token gate establishes the setup session,
 * then the wizard walks the D§13a step machine — Let's Get Started
 * (prerequisites + mode choice), environment check, database,
 * object storage, logging, SSO (per-provider instructions with copyable
 * redirect URL/origin + validate + in-wizard sign-in binding), deferrable
 * integrations, review, complete.
 *
 * Automatic mode (P8-10, FR-183 #7): temporary elevated credentials
 * (assumable role ARN preferred, temporary keys as fallback — sent once,
 * held in server process memory only), one-click run through the
 * automatable steps, pause at SSO for the provider-console work, resume on
 * a successful "Validate sign-in" (server-verified), self-completion after
 * the bind. The completion page (FR-183 #8) shows the per-step report, the
 * generated least-privilege runtime policy, revocation instructions, and a
 * downloadable action log.
 */
import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPost, apiPut, ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';

// ---------- API shapes (setup-dtos.ts) ----------

interface CheckResult {
  id: string;
  label: string;
  status: 'ok' | 'failed' | 'skipped';
  detail: string;
}

interface StepRecord {
  status: 'pending' | 'in_progress' | 'passed' | 'skipped' | 'failed';
  summary?: string;
  output?: string;
  actor: string;
  updatedAt: string;
}

interface SetupDescription {
  setupMode: boolean;
  mode: 'GUIDED' | 'AUTOMATIC' | null;
  requiredSteps: string[];
  deferrableSteps: string[];
  steps: Record<string, StepRecord | undefined>;
  boundUserId: string | null;
  completedAt: string | null;
  prerequisites: CheckResult[];
  migrations: { applied: number; available: number; pending: string[]; current: boolean };
  automaticState: 'waiting_for_sso' | 'resumed' | null;
  credentialsConfigured: boolean;
}

interface CompletionReport {
  completedAt: string;
  steps: Array<{
    step: string;
    status: StepRecord['status'];
    actor: string;
    summary: string | null;
    output: string | null;
  }>;
  verification: Array<{ check: string; ok: boolean; detail: string }>;
  policy: Record<string, unknown>;
  revocation: string[];
}

const STEP_LABELS: Record<string, string> = {
  'lets-get-started': "Let's Get Started",
  'environment-check': 'Environment Check',
  database: 'Database',
  'object-storage': 'Object Storage',
  logging: 'Logging',
  sso: 'Single Sign-On',
  workspace: 'Google Workspace',
  email: 'Email (SES)',
  ai: 'AI Providers',
  review: 'Review & Complete',
};

const buttonClass =
  'rounded-md border border-border-token px-3 py-1.5 text-sm font-medium hover:bg-surface-raised disabled:opacity-50';
const primaryButtonClass =
  'rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50';
const inputClass =
  'w-full rounded-md border border-border-token bg-surface px-3 py-1.5 text-sm text-text';

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block font-medium text-text">{label}</span>
      {children}
    </label>
  );
}

function problemMessage(err: unknown): string {
  if (err instanceof ApiError) return err.problem.detail ?? err.problem.title;
  return 'Request failed.';
}

function StatusChip({ status }: { status: StepRecord['status'] | 'ok' }) {
  const styles: Record<string, string> = {
    passed: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200',
    ok: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200',
    skipped: 'bg-surface-raised text-text',
    in_progress: 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200',
    failed: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200',
    pending: 'bg-surface-raised text-text-muted',
  };
  const labels: Record<string, string> = {
    passed: 'Passed',
    ok: 'OK',
    skipped: 'Skipped',
    in_progress: 'In progress',
    failed: 'Failed',
    pending: 'Pending',
  };
  return (
    <span
      className={cn('rounded-full px-2 py-0.5 text-xs font-medium', styles[status])}
      data-status={status}
    >
      {labels[status]}
    </span>
  );
}

function CopyableValue({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center gap-2 text-sm">
      <span className="w-32 shrink-0 text-text-muted">{label}</span>
      <code className="min-w-0 flex-1 truncate rounded bg-surface-raised px-2 py-1 text-xs text-text">
        {value}
      </code>
      <button
        type="button"
        className={buttonClass}
        onClick={() => {
          void navigator.clipboard.writeText(value).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          });
        }}
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}

// ---------- Token gate ----------

function TokenGate({ onEntered }: { onEntered: () => void }) {
  const [token, setToken] = useState('');
  const [error, setError] = useState<string | null>(null);
  const enter = useMutation({
    mutationFn: () => apiPost('/api/v1/setup/session', { token }),
    onSuccess: () => {
      setError(null);
      onEntered();
    },
    onError: (err) => setError(problemMessage(err)),
  });
  return (
    <div className="mx-auto mt-24 w-full max-w-md rounded-lg border border-border-token bg-surface p-8">
      <h1 className="text-xl font-semibold text-text">First-run setup</h1>
      <p className="mt-2 text-sm text-text-muted">
        Enter the one-time setup token from your deployment output to begin. The token expires 72
        hours after generation and is not a login credential.
      </p>
      <form
        className="mt-6 space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (token.trim()) enter.mutate();
        }}
      >
        <Field label="Setup token">
          <input
            className={inputClass}
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            autoComplete="off"
          />
        </Field>
        {error && (
          <p className="rounded-md bg-red-50 p-2 text-sm text-red-800 dark:bg-red-900/40 dark:text-red-200">
            {error}
          </p>
        )}
        <button
          type="submit"
          className={primaryButtonClass}
          disabled={!token.trim() || enter.isPending}
        >
          {enter.isPending ? 'Checking…' : 'Begin setup'}
        </button>
      </form>
    </div>
  );
}

// ---------- Step panels ----------

function useStepMutation<TBody>(path: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: TBody) => apiPost<SetupDescription>(path, body ?? {}),
    onSuccess: (data) => queryClient.setQueryData(['setup-state'], data),
  });
}

function LetsGetStartedPanel({ state, onNext }: { state: SetupDescription; onNext: () => void }) {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<'GUIDED' | 'AUTOMATIC'>(state.mode ?? 'GUIDED');
  const [error, setError] = useState<string | null>(null);
  const choose = useMutation({
    mutationFn: () => apiPut<SetupDescription>('/api/v1/setup/mode', { mode }),
    onSuccess: (data) => {
      queryClient.setQueryData(['setup-state'], data);
      setError(null);
      onNext();
    },
    onError: (err) => setError(problemMessage(err)),
  });
  return (
    <div className="space-y-6">
      <p className="text-sm text-text-muted">
        Welcome. This wizard verifies your environment and configures the database, object storage,
        logging, and sign-in. Prerequisites detected so far:
      </p>
      <ul className="space-y-2" aria-label="Prerequisites">
        {state.prerequisites.map((check) => (
          <li key={check.id} className="flex items-start gap-2 text-sm">
            <StatusChip
              status={
                check.status === 'failed' ? 'failed' : check.status === 'ok' ? 'ok' : 'skipped'
              }
            />
            <span>
              <span className="font-medium text-text">{check.label}</span>{' '}
              <span className="text-text-muted">— {check.detail}</span>
            </span>
          </li>
        ))}
      </ul>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-text">Setup mode</legend>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="radio"
            name="setup-mode"
            checked={mode === 'GUIDED'}
            onChange={() => setMode('GUIDED')}
          />
          <span>
            <span className="font-medium text-text">Guided</span>{' '}
            <span className="text-text-muted">
              — walk each step; the wizard validates and provisions where the task role allows.
            </span>
          </span>
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="radio"
            name="setup-mode"
            checked={mode === 'AUTOMATIC'}
            onChange={() => setMode('AUTOMATIC')}
          />
          <span>
            <span className="font-medium text-text">Automatic</span>{' '}
            <span className="text-text-muted">
              — supply temporary elevated credentials and the wizard executes every automatable
              step, pausing only for the sign-in provider work.
            </span>
          </span>
        </label>
      </fieldset>
      {error && <p className="text-sm text-red-700 dark:text-red-300">{error}</p>}
      <button
        type="button"
        className={primaryButtonClass}
        disabled={choose.isPending}
        onClick={() => choose.mutate()}
      >
        Continue
      </button>
    </div>
  );
}

function EnvironmentCheckPanel({ state, onNext }: { state: SetupDescription; onNext: () => void }) {
  const run = useStepMutation<Record<string, never>>('/api/v1/setup/steps/environment-check/run');
  const record = state.steps['environment-check'];
  return (
    <div className="space-y-6">
      <p className="text-sm text-text-muted">
        Verifies Secrets Manager access, database and object-storage reachability, and the
        CloudWatch log groups. Failures include remediation hints; re-run after fixing.
      </p>
      <ul className="space-y-2" aria-label="Environment checks">
        {state.prerequisites.map((check) => (
          <li key={check.id} className="flex items-start gap-2 text-sm">
            <StatusChip
              status={
                check.status === 'failed' ? 'failed' : check.status === 'ok' ? 'ok' : 'skipped'
              }
            />
            <span>
              <span className="font-medium text-text">{check.label}</span>{' '}
              <span className="text-text-muted">— {check.detail}</span>
            </span>
          </li>
        ))}
      </ul>
      {record?.output && record.status === 'failed' && (
        <pre className="whitespace-pre-wrap rounded-md bg-surface-raised p-3 text-xs text-text">
          {record.output}
        </pre>
      )}
      <div className="flex gap-2">
        <button
          type="button"
          className={primaryButtonClass}
          disabled={run.isPending}
          onClick={() => run.mutate({})}
        >
          {run.isPending ? 'Running…' : 'Run checks'}
        </button>
        {record?.status === 'passed' && (
          <button type="button" className={buttonClass} onClick={onNext}>
            Continue
          </button>
        )}
      </div>
      {run.error != null && (
        <p className="text-sm text-red-700 dark:text-red-300">{problemMessage(run.error)}</p>
      )}
    </div>
  );
}

function DatabasePanel({ state, onNext }: { state: SetupDescription; onNext: () => void }) {
  const [form, setForm] = useState({
    host: '',
    port: '5432',
    database: '',
    username: '',
    password: '',
    sslMode: 'require',
  });
  const [initializeSchema, setInitializeSchema] = useState(false);
  const submit = useStepMutation<Record<string, unknown>>('/api/v1/setup/steps/database');
  const record = state.steps.database;
  const set = (key: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));
  return (
    <div className="space-y-6">
      <p className="text-sm text-text-muted">
        Connection settings for the PostgreSQL database (FR-184: PostgreSQL is the only supported
        engine). The wizard verifies connectivity and the schema; initializing or upgrading the
        schema happens only with your consent below.
      </p>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Host">
          <input className={inputClass} value={form.host} onChange={set('host')} />
        </Field>
        <Field label="Port">
          <input
            className={inputClass}
            value={form.port}
            onChange={set('port')}
            inputMode="numeric"
          />
        </Field>
        <Field label="Database">
          <input className={inputClass} value={form.database} onChange={set('database')} />
        </Field>
        <Field label="Username">
          <input className={inputClass} value={form.username} onChange={set('username')} />
        </Field>
        <Field label="Password">
          <input
            className={inputClass}
            type="password"
            value={form.password}
            onChange={set('password')}
            autoComplete="off"
          />
        </Field>
        <Field label="TLS mode">
          <select className={inputClass} value={form.sslMode} onChange={set('sslMode')}>
            <option value="disable">disable (local only)</option>
            <option value="require">require</option>
            <option value="verify-full">verify-full</option>
          </select>
        </Field>
      </div>
      {!state.migrations.current && (
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            checked={initializeSchema}
            onChange={(e) => setInitializeSchema(e.target.checked)}
          />
          <span className="text-text">
            Initialize or upgrade the schema ({state.migrations.pending.length} migration(s)
            pending). Without consent the wizard reports the steps to run out of band.
          </span>
        </label>
      )}
      {record && (
        <div className="space-y-1 text-sm">
          <div className="flex items-center gap-2">
            <StatusChip status={record.status} />
            <span className="text-text-muted">{record.summary}</span>
          </div>
          {record.output && (
            <pre className="whitespace-pre-wrap rounded-md bg-surface-raised p-3 text-xs text-text">
              {record.output}
            </pre>
          )}
        </div>
      )}
      <div className="flex gap-2">
        <button
          type="button"
          className={primaryButtonClass}
          disabled={submit.isPending || !form.host || !form.database || !form.username}
          onClick={() =>
            submit.mutate({
              host: form.host,
              port: Number(form.port),
              database: form.database,
              username: form.username,
              password: form.password || undefined,
              sslMode: form.sslMode,
              ...(initializeSchema ? { initializeSchema: true } : {}),
            })
          }
        >
          {submit.isPending ? 'Validating…' : 'Validate & save'}
        </button>
        {record?.status === 'passed' && (
          <button type="button" className={buttonClass} onClick={onNext}>
            Continue
          </button>
        )}
      </div>
      {submit.error != null && (
        <p className="text-sm text-red-700 dark:text-red-300">{problemMessage(submit.error)}</p>
      )}
    </div>
  );
}

function ObjectStoragePanel({ state, onNext }: { state: SetupDescription; onNext: () => void }) {
  const [mode, setMode] = useState<'EXISTING' | 'CREATE'>('EXISTING');
  const [bucket, setBucket] = useState('');
  const [region, setRegion] = useState('us-east-1');
  const submit = useStepMutation<Record<string, unknown>>('/api/v1/setup/steps/object-storage');
  const record = state.steps['object-storage'];
  return (
    <div className="space-y-6">
      <p className="text-sm text-text-muted">
        Attachments live in an S3 bucket. Identify an existing bucket (the wizard verifies access
        with a write/read/delete probe) or have one created with the security control set —
        public-access block, encryption, versioning, TLS-only.
      </p>
      <fieldset className="space-y-2">
        <legend className="sr-only">Bucket mode</legend>
        <label className="flex items-center gap-2 text-sm text-text">
          <input
            type="radio"
            name="bucket-mode"
            checked={mode === 'EXISTING'}
            onChange={() => setMode('EXISTING')}
          />
          Use an existing bucket
        </label>
        <label className="flex items-center gap-2 text-sm text-text">
          <input
            type="radio"
            name="bucket-mode"
            checked={mode === 'CREATE'}
            onChange={() => setMode('CREATE')}
          />
          Create (or verify) a bucket with the required controls
        </label>
      </fieldset>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Bucket name">
          <input
            className={inputClass}
            value={bucket}
            onChange={(e) => setBucket(e.target.value)}
          />
        </Field>
        <Field label="Region">
          <input
            className={inputClass}
            value={region}
            onChange={(e) => setRegion(e.target.value)}
          />
        </Field>
      </div>
      {record && (
        <div className="flex items-center gap-2 text-sm">
          <StatusChip status={record.status} />
          <span className="text-text-muted">{record.output}</span>
        </div>
      )}
      <div className="flex gap-2">
        <button
          type="button"
          className={primaryButtonClass}
          disabled={submit.isPending || !bucket}
          onClick={() => submit.mutate({ mode, bucket, region })}
        >
          {submit.isPending
            ? 'Verifying…'
            : mode === 'CREATE'
              ? 'Verify or create'
              : 'Verify bucket'}
        </button>
        {record?.status === 'passed' && (
          <button type="button" className={buttonClass} onClick={onNext}>
            Continue
          </button>
        )}
      </div>
      {submit.error != null && (
        <p className="text-sm text-red-700 dark:text-red-300">{problemMessage(submit.error)}</p>
      )}
    </div>
  );
}

function LoggingPanel({ state, onNext }: { state: SetupDescription; onNext: () => void }) {
  const [destination, setDestination] = useState<'CLOUDWATCH' | 'S3' | 'SMB'>('CLOUDWATCH');
  const [retentionDays, setRetentionDays] = useState('90');
  const [s3, setS3] = useState({ bucket: '', region: 'us-east-1', prefix: '' });
  const [smb, setSmb] = useState({ host: '', share: '', basePath: '', username: '', password: '' });
  const submit = useStepMutation<Record<string, unknown>>('/api/v1/setup/steps/logging');
  const record = state.steps.logging;
  // The log path is required for external destinations: every log type
  // (audit, debug, info, warn, error) gets its own folder under it.
  const pathMissing =
    (destination === 'S3' && s3.prefix.trim() === '') ||
    (destination === 'SMB' && smb.basePath.trim() === '');
  const body = (): Record<string, unknown> => {
    const base = { destination, retentionDays: Number(retentionDays) };
    if (destination === 'S3')
      return {
        ...base,
        s3: {
          bucket: s3.bucket,
          region: s3.region,
          prefix: s3.prefix,
          credentialSource: 'TASK_ROLE',
        },
      };
    if (destination === 'SMB') return { ...base, smb };
    return base;
  };
  return (
    <div className="space-y-6">
      <p className="text-sm text-text-muted">
        Application logs go to CloudWatch by default (audit logs always stay in CloudWatch with
        1-year retention). To rotate daily log files out to S3 or an SMB share, define the log path:
        all logs land in that one directory, with a folder per log type (audit, debug, info, warn,
        error). The wizard validates the destination and creates the folder structure.
      </p>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-text">Destination</legend>
        {(['CLOUDWATCH', 'S3', 'SMB'] as const).map((d) => (
          <label key={d} className="flex items-center gap-2 text-sm text-text">
            <input
              type="radio"
              name="log-dest"
              checked={destination === d}
              onChange={() => setDestination(d)}
            />
            {d === 'CLOUDWATCH'
              ? 'CloudWatch only'
              : d === 'S3'
                ? 'CloudWatch + S3 export'
                : 'CloudWatch + SMB export'}
          </label>
        ))}
      </fieldset>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Application log retention (days)">
          <input
            className={inputClass}
            value={retentionDays}
            onChange={(e) => setRetentionDays(e.target.value)}
            inputMode="numeric"
          />
        </Field>
        {destination === 'S3' && (
          <>
            <Field label="Bucket">
              <input
                className={inputClass}
                value={s3.bucket}
                onChange={(e) => setS3((v) => ({ ...v, bucket: e.target.value }))}
              />
            </Field>
            <Field label="Region">
              <input
                className={inputClass}
                value={s3.region}
                onChange={(e) => setS3((v) => ({ ...v, region: e.target.value }))}
              />
            </Field>
            <Field label="Log path (key prefix)">
              <input
                className={inputClass}
                value={s3.prefix}
                onChange={(e) => setS3((v) => ({ ...v, prefix: e.target.value }))}
                placeholder="e.g. asset-mgr/logs"
              />
            </Field>
          </>
        )}
        {destination === 'SMB' && (
          <>
            <Field label="Host">
              <input
                className={inputClass}
                value={smb.host}
                onChange={(e) => setSmb((v) => ({ ...v, host: e.target.value }))}
              />
            </Field>
            <Field label="Share">
              <input
                className={inputClass}
                value={smb.share}
                onChange={(e) => setSmb((v) => ({ ...v, share: e.target.value }))}
              />
            </Field>
            <Field label="Log path (base directory)">
              <input
                className={inputClass}
                value={smb.basePath}
                onChange={(e) => setSmb((v) => ({ ...v, basePath: e.target.value }))}
                placeholder="e.g. asset-mgr\logs"
              />
            </Field>
            <Field label="Username">
              <input
                className={inputClass}
                value={smb.username}
                onChange={(e) => setSmb((v) => ({ ...v, username: e.target.value }))}
              />
            </Field>
            <Field label="Password">
              <input
                className={inputClass}
                type="password"
                value={smb.password}
                onChange={(e) => setSmb((v) => ({ ...v, password: e.target.value }))}
                autoComplete="off"
              />
            </Field>
          </>
        )}
      </div>
      {record && (
        <div className="flex items-center gap-2 text-sm">
          <StatusChip status={record.status} />
          <span className="text-text-muted">{record.output}</span>
        </div>
      )}
      <div className="flex gap-2">
        <button
          type="button"
          className={primaryButtonClass}
          disabled={submit.isPending || pathMissing}
          onClick={() => submit.mutate(body())}
        >
          {submit.isPending ? 'Provisioning…' : 'Validate & provision'}
        </button>
        {record?.status === 'passed' && (
          <button type="button" className={buttonClass} onClick={onNext}>
            Continue
          </button>
        )}
      </div>
      {submit.error != null && (
        <p className="text-sm text-red-700 dark:text-red-300">{problemMessage(submit.error)}</p>
      )}
    </div>
  );
}

function SsoProviderCard({ idp }: { idp: 'google' | 'microsoft' }) {
  const origin = window.location.origin;
  const [form, setForm] = useState({ tenantId: '', clientId: '', clientSecret: '' });
  const submit = useStepMutation<Record<string, unknown>>(`/api/v1/setup/steps/sso/${idp}`);
  const label = idp === 'google' ? 'Google' : 'Microsoft (Entra ID)';
  const instructions =
    idp === 'google'
      ? 'In Google Cloud Console, create an OAuth 2.0 client (web application) and register the redirect URI below.'
      : 'In the Entra admin center, register an application, add the redirect URI below (web platform), and create a client secret.';
  return (
    <div className="space-y-4 rounded-lg border border-border-token p-4">
      <h3 className="font-medium text-text">{label}</h3>
      <p className="text-sm text-text-muted">{instructions}</p>
      <div className="space-y-2">
        <CopyableValue label="Redirect URL" value={`${origin}/api/v1/auth/callback/${idp}`} />
        <CopyableValue label="Origin" value={origin} />
      </div>
      <div className="grid grid-cols-2 gap-4">
        {idp === 'microsoft' && (
          <Field label="Tenant ID">
            <input
              className={inputClass}
              value={form.tenantId}
              onChange={(e) => setForm((f) => ({ ...f, tenantId: e.target.value }))}
            />
          </Field>
        )}
        <Field label="Client ID">
          <input
            className={inputClass}
            value={form.clientId}
            onChange={(e) => setForm((f) => ({ ...f, clientId: e.target.value }))}
          />
        </Field>
        <Field label="Client secret">
          <input
            className={inputClass}
            type="password"
            value={form.clientSecret}
            onChange={(e) => setForm((f) => ({ ...f, clientSecret: e.target.value }))}
            autoComplete="off"
          />
        </Field>
      </div>
      <div className="flex gap-2">
        <button
          type="button"
          className={primaryButtonClass}
          disabled={
            submit.isPending ||
            !form.clientId ||
            !form.clientSecret ||
            (idp === 'microsoft' && !form.tenantId)
          }
          onClick={() =>
            submit.mutate({
              enabled: true,
              clientId: form.clientId,
              clientSecret: form.clientSecret,
              ...(idp === 'microsoft' ? { tenantId: form.tenantId } : {}),
            })
          }
        >
          Save {label} settings
        </button>
        <button
          type="button"
          className={buttonClass}
          onClick={() =>
            window.open(
              `/api/v1/auth/login/${idp}?validate=1`,
              'idp-validate',
              'width=520,height=640',
            )
          }
        >
          Validate sign-in
        </button>
        <a className={buttonClass} href={`/api/v1/auth/login/${idp}`}>
          Sign in to bind
        </a>
      </div>
      {submit.error != null && (
        <p className="text-sm text-red-700 dark:text-red-300">{problemMessage(submit.error)}</p>
      )}
    </div>
  );
}

function SsoPanel({ state, onNext }: { state: SetupDescription; onNext: () => void }) {
  const bind = useStepMutation<Record<string, never>>('/api/v1/setup/bind');
  const record = state.steps.sso;
  return (
    <div className="space-y-6">
      <p className="text-sm text-text-muted">
        Configure at least one identity provider, validate it, then sign in through it — your
        account becomes the first App Admin when setup completes. Signing in returns you to this
        wizard; press “Bind this account” afterwards.
      </p>
      <SsoProviderCard idp="google" />
      <SsoProviderCard idp="microsoft" />
      <div className="flex items-center gap-2">
        {record && <StatusChip status={record.status} />}
        {record?.summary && <span className="text-sm text-text-muted">{record.summary}</span>}
        <button
          type="button"
          className={buttonClass}
          disabled={bind.isPending}
          onClick={() => bind.mutate({})}
        >
          Bind this account
        </button>
        {record?.status === 'passed' && (
          <button type="button" className={primaryButtonClass} onClick={onNext}>
            Continue
          </button>
        )}
      </div>
      {bind.error != null && (
        <p className="text-sm text-red-700 dark:text-red-300">{problemMessage(bind.error)}</p>
      )}
    </div>
  );
}

function DeferrablePanel({
  step,
  state,
  onNext,
}: {
  step: string;
  state: SetupDescription;
  onNext: () => void;
}) {
  const skip = useStepMutation<Record<string, never>>(`/api/v1/setup/steps/${step}/skip`);
  const record = state.steps[step];
  const blurb: Record<string, string> = {
    workspace:
      'Google Workspace directory sync imports your employee list for assignments. It needs a service-account key from the Workspace admin console.',
    email:
      'Email notifications need a verified SES identity. Notifications accumulate in-app either way.',
    ai: 'AI provider keys enable the intelligence features. Keys can be added any time.',
  };
  return (
    <div className="space-y-6">
      <p className="text-sm text-text-muted">{blurb[step]}</p>
      <p className="text-sm text-text-muted">
        This step is deferrable — skip it now and configure it later in System Settings; a reminder
        banner will show there until it’s configured.
      </p>
      {record && <StatusChip status={record.status} />}
      <div className="flex gap-2">
        <button
          type="button"
          className={buttonClass}
          disabled={skip.isPending}
          onClick={() => skip.mutate({})}
        >
          Skip for now
        </button>
        {(record?.status === 'skipped' || record?.status === 'passed') && (
          <button type="button" className={primaryButtonClass} onClick={onNext}>
            Continue
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Automatic mode (P8-10, FR-183 #7, D§13a): credentials → run → pause at
 * SSO → resume on server-verified validation → self-completion after bind.
 */
function AutomaticPanel({ state }: { state: SetupDescription }) {
  const queryClient = useQueryClient();
  const [credMode, setCredMode] = useState<'ROLE' | 'KEYS'>('ROLE');
  const [roleArn, setRoleArn] = useState('');
  const [keys, setKeys] = useState({ accessKeyId: '', secretAccessKey: '', sessionToken: '' });
  const [credMeta, setCredMeta] = useState<{ source: string; expiresAt: string } | null>(null);

  const credentials = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiPost<{ configured: boolean; source: string; expiresAt: string }>(
        '/api/v1/setup/credentials',
        body,
      ),
    onSuccess: (data) => {
      setCredMeta(data);
      // The values have been handed to the server; drop them from the form.
      setRoleArn('');
      setKeys({ accessKeyId: '', secretAccessKey: '', sessionToken: '' });
      void queryClient.invalidateQueries({ queryKey: ['setup-state'] });
    },
  });
  const run = useMutation({
    mutationFn: () => apiPost<SetupDescription>('/api/v1/setup/run-automatic', {}),
    onSuccess: (data) => queryClient.setQueryData(['setup-state'], data),
  });
  const resume = useMutation({
    mutationFn: () => apiPost<SetupDescription>('/api/v1/setup/resume-automatic', {}),
    onSuccess: (data) => queryClient.setQueryData(['setup-state'], data),
  });

  // Resume-on-validate (D§13a): the validate popup posts idp-validate to its
  // opener; the server independently verifies its own validation marker.
  const resumeMutate = resume.mutate;
  useEffect(() => {
    const listener = (event: MessageEvent): void => {
      const msg = event.data as { type?: string; ok?: boolean } | null;
      if (
        event.origin === window.location.origin &&
        msg?.type === 'idp-validate' &&
        msg.ok === true
      ) {
        resumeMutate();
      }
    };
    window.addEventListener('message', listener);
    return () => window.removeEventListener('message', listener);
  }, [resumeMutate]);

  const ran = ['environment-check', 'database', 'object-storage', 'logging'].some(
    (s) => state.steps[s] !== undefined,
  );
  const credentialsReady = state.credentialsConfigured || credMeta !== null;

  return (
    <div className="space-y-6">
      <p className="text-sm text-text-muted">
        The installer executes every automatable step in order — environment check, database schema,
        object storage, logging — then pauses for the sign-in provider work, which needs your
        identity provider’s console. Temporary credentials are held in server memory only and become
        unusable when setup completes.
      </p>

      <section className="space-y-4 rounded-lg border border-border-token p-4">
        <h3 className="font-medium text-text">Temporary elevated credentials</h3>
        <fieldset className="space-y-2">
          <legend className="sr-only">Credential type</legend>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="cred-mode"
              checked={credMode === 'ROLE'}
              onChange={() => setCredMode('ROLE')}
            />
            <span className="text-text">Assumable role ARN (recommended)</span>
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="cred-mode"
              checked={credMode === 'KEYS'}
              onChange={() => setCredMode('KEYS')}
            />
            <span className="text-text">Temporary access keys</span>
          </label>
        </fieldset>
        {credMode === 'ROLE' ? (
          <Field label="Role ARN">
            <input
              className={inputClass}
              value={roleArn}
              onChange={(e) => setRoleArn(e.target.value)}
              placeholder="arn:aws:iam::123456789012:role/asset-mgr-setup"
            />
          </Field>
        ) : (
          <div className="grid grid-cols-2 gap-4">
            <Field label="Access key ID">
              <input
                className={inputClass}
                value={keys.accessKeyId}
                onChange={(e) => setKeys((k) => ({ ...k, accessKeyId: e.target.value }))}
                autoComplete="off"
              />
            </Field>
            <Field label="Secret access key">
              <input
                className={inputClass}
                type="password"
                value={keys.secretAccessKey}
                onChange={(e) => setKeys((k) => ({ ...k, secretAccessKey: e.target.value }))}
                autoComplete="off"
              />
            </Field>
            <Field label="Session token (optional)">
              <input
                className={inputClass}
                type="password"
                value={keys.sessionToken}
                onChange={(e) => setKeys((k) => ({ ...k, sessionToken: e.target.value }))}
                autoComplete="off"
              />
            </Field>
          </div>
        )}
        <div className="flex items-center gap-3">
          <button
            type="button"
            className={buttonClass}
            disabled={
              credentials.isPending ||
              (credMode === 'ROLE' ? !roleArn : !keys.accessKeyId || !keys.secretAccessKey)
            }
            onClick={() =>
              credentials.mutate(
                credMode === 'ROLE'
                  ? { roleArn }
                  : {
                      accessKeyId: keys.accessKeyId,
                      secretAccessKey: keys.secretAccessKey,
                      ...(keys.sessionToken ? { sessionToken: keys.sessionToken } : {}),
                    },
              )
            }
          >
            {credentials.isPending ? 'Configuring…' : 'Use these credentials'}
          </button>
          {credentialsReady && (
            <span className="text-sm text-emerald-700 dark:text-emerald-300">
              Credentials configured
              {credMeta ? ` (${credMeta.source}, expire ${credMeta.expiresAt})` : ''}
            </span>
          )}
        </div>
        {credentials.error != null && (
          <p className="text-sm text-red-700 dark:text-red-300">
            {problemMessage(credentials.error)}
          </p>
        )}
        <p className="text-xs text-text-muted">
          Optional: without credentials the installer still runs, limited to what the task role
          allows (existing resources are verified rather than created).
        </p>
      </section>

      <div className="flex gap-2">
        <button
          type="button"
          className={primaryButtonClass}
          disabled={run.isPending || state.automaticState === 'waiting_for_sso'}
          onClick={() => run.mutate()}
        >
          {run.isPending ? 'Running…' : ran ? 'Re-run automatic setup' : 'Run automatic setup'}
        </button>
      </div>
      {run.error != null && (
        <p className="text-sm text-red-700 dark:text-red-300">{problemMessage(run.error)}</p>
      )}

      {ran && (
        <ul className="space-y-2" aria-label="Automatic run progress">
          {state.requiredSteps
            .filter((s) => s !== 'sso' && s !== 'lets-get-started')
            .map((step) => (
              <li key={step} className="flex items-start gap-2 text-sm">
                <StatusChip status={state.steps[step]?.status ?? 'pending'} />
                <span>
                  <span className="font-medium text-text">{STEP_LABELS[step]}</span>{' '}
                  {state.steps[step]?.output && (
                    <span className="text-text-muted">— {state.steps[step]?.output}</span>
                  )}
                </span>
              </li>
            ))}
        </ul>
      )}

      {state.automaticState === 'waiting_for_sso' && (
        <section className="space-y-4 rounded-lg border border-amber-300 bg-amber-50 p-4 dark:border-amber-700 dark:bg-amber-900/20">
          <h3 className="font-medium text-text">Paused: sign-in provider setup</h3>
          <p className="text-sm text-text-muted">
            Identity-provider registration happens in your provider’s console and can’t be
            automated. Configure a provider below, then press “Validate sign-in” — the run resumes
            automatically when the validation round-trip succeeds.
          </p>
          <SsoProviderCard idp="google" />
          <SsoProviderCard idp="microsoft" />
          {resume.error != null && (
            <p className="text-sm text-red-700 dark:text-red-300">{problemMessage(resume.error)}</p>
          )}
        </section>
      )}

      {state.automaticState === 'resumed' && (
        <section className="space-y-4 rounded-lg border border-border-token p-4">
          <h3 className="font-medium text-text">Validated — sign in to finish</h3>
          <p className="text-sm text-text-muted">
            Sign in through the validated provider, then press “Bind this account”. The installer
            finishes the remaining steps and completes setup on its own.
          </p>
          <SsoPanel state={state} onNext={() => undefined} />
        </section>
      )}
    </div>
  );
}

function ReviewPanel({ state }: { state: SetupDescription }) {
  const queryClient = useQueryClient();
  const complete = useMutation({
    mutationFn: () => apiPost<SetupDescription>('/api/v1/setup/complete', {}),
    onSuccess: (data) => queryClient.setQueryData(['setup-state'], data),
  });
  const allSteps = [...state.requiredSteps, ...state.deferrableSteps];
  const ready =
    state.requiredSteps.every((s) => state.steps[s]?.status === 'passed') &&
    state.boundUserId !== null;
  return (
    <div className="space-y-6">
      <ul className="space-y-2" aria-label="Step review">
        {allSteps.map((step) => (
          <li key={step} className="flex items-center gap-2 text-sm">
            <StatusChip status={state.steps[step]?.status ?? 'pending'} />
            <span className="font-medium text-text">{STEP_LABELS[step]}</span>
            {state.steps[step]?.summary && (
              <span className="text-text-muted">— {state.steps[step]?.summary}</span>
            )}
          </li>
        ))}
      </ul>
      {!state.boundUserId && (
        <p className="text-sm text-amber-700 dark:text-amber-300">
          No administrator account is bound yet — finish the Single Sign-On step.
        </p>
      )}
      <button
        type="button"
        className={primaryButtonClass}
        disabled={!ready || complete.isPending}
        onClick={() => complete.mutate()}
      >
        {complete.isPending ? 'Completing…' : 'Complete setup'}
      </button>
      {complete.error != null && (
        <p className="text-sm text-red-700 dark:text-red-300">{problemMessage(complete.error)}</p>
      )}
    </div>
  );
}

/** Completion page (P8-10, FR-183 #8): per-step report with actors, the
 *  self-verification results, the generated least-privilege runtime policy,
 *  revocation instructions, and the downloadable action log. */
function CompletionScreen() {
  const report = useQuery({
    queryKey: ['setup-completion-report'],
    queryFn: () => apiGet<CompletionReport>('/api/v1/setup/completion-report'),
    retry: false,
  });
  const [copied, setCopied] = useState(false);
  const data = report.data;
  const policyJson = data ? JSON.stringify(data.policy, null, 2) : '';
  return (
    <div className="mx-auto mt-12 w-full max-w-3xl space-y-8 rounded-lg border border-border-token bg-surface p-8">
      <div className="text-center">
        <h1 className="text-2xl font-semibold text-text">Congratulations — Setup is Complete!</h1>
        <p className="mt-3 text-sm text-text-muted">
          Your account is now the App Admin. The setup token has been invalidated.
        </p>
        <a className={cn(primaryButtonClass, 'mt-4 inline-block')} href="/">
          Go to the dashboard
        </a>
      </div>

      {report.isLoading && <p className="text-sm text-text-muted">Loading completion report…</p>}

      {data && (
        <>
          <section className="space-y-2">
            <h2 className="text-lg font-semibold text-text">What was done</h2>
            <ul className="space-y-1.5" aria-label="Completion report steps">
              {data.steps.map((row) => (
                <li key={row.step} className="flex items-start gap-2 text-sm">
                  <StatusChip status={row.status} />
                  <span>
                    <span className="font-medium text-text">
                      {STEP_LABELS[row.step] ?? row.step}
                    </span>{' '}
                    <span className="text-text-muted">
                      by {row.actor === 'installer' ? 'the installer' : 'you'}
                      {row.output ? ` — ${row.output}` : row.summary ? ` — ${row.summary}` : ''}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </section>

          <section className="space-y-2">
            <h2 className="text-lg font-semibold text-text">Verification</h2>
            <ul className="space-y-1.5" aria-label="Verification results">
              {data.verification.map((v) => (
                <li key={v.check} className="flex items-start gap-2 text-sm">
                  <StatusChip status={v.ok ? 'ok' : 'failed'} />
                  <span>
                    <span className="font-medium text-text">{v.check}</span>{' '}
                    <span className="text-text-muted">— {v.detail}</span>
                  </span>
                </li>
              ))}
            </ul>
          </section>

          <section className="space-y-2">
            <h2 className="text-lg font-semibold text-text">Least-privilege runtime policy</h2>
            <p className="text-sm text-text-muted">
              Generated from this run’s resources. Terraform-managed installations already carry it;
              attach it to the task role only if this installation was configured by hand. Values
              marked <code>REPLACE_WITH_…</code> need your account-specific ARNs.
            </p>
            <pre className="max-h-72 overflow-auto rounded-md bg-surface-raised p-3 text-xs text-text">
              {policyJson}
            </pre>
            <div className="flex gap-2">
              <button
                type="button"
                className={buttonClass}
                onClick={() => {
                  void navigator.clipboard.writeText(policyJson).then(() => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  });
                }}
              >
                {copied ? 'Copied' : 'Copy policy JSON'}
              </button>
              <a className={buttonClass} href="/api/v1/setup/action-log" download>
                Download action log
              </a>
            </div>
          </section>

          <section className="space-y-2">
            <h2 className="text-lg font-semibold text-text">Revoke temporary privileges</h2>
            <ol className="list-decimal space-y-1.5 pl-5 text-sm text-text-muted">
              {data.revocation.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ol>
          </section>
        </>
      )}
    </div>
  );
}

// ---------- Wizard shell ----------

export function SetupWizardPage() {
  const queryClient = useQueryClient();
  const [entered, setEntered] = useState(false);
  const [active, setActive] = useState<string>('lets-get-started');

  const status = useQuery({
    queryKey: ['setup-status'],
    queryFn: () => apiGet<{ setupMode: boolean }>('/api/v1/setup/status'),
  });

  const state = useQuery({
    queryKey: ['setup-state'],
    queryFn: () => apiGet<SetupDescription>('/api/v1/setup/state'),
    enabled: entered,
    retry: false,
  });

  // Returning to /setup with a live setup session (e.g. after the in-wizard
  // sign-in redirect) skips the token gate: probe the state endpoint once.
  useEffect(() => {
    if (entered) return;
    apiGet<SetupDescription>('/api/v1/setup/state')
      .then((data) => {
        queryClient.setQueryData(['setup-state'], data);
        setEntered(true);
        if (data.mode === 'AUTOMATIC') setActive('environment-check');
        else if (data.steps.sso?.status === 'in_progress') setActive('sso');
      })
      .catch(() => undefined);
  }, [entered, queryClient]);

  const data = state.data;
  const stepList = useMemo(
    () => [...(data?.requiredSteps ?? []), ...(data?.deferrableSteps ?? []), 'review'],
    [data],
  );

  if (status.data && !status.data.setupMode && !data?.completedAt) {
    return (
      <div className="mx-auto mt-24 w-full max-w-md rounded-lg border border-border-token bg-surface p-8 text-center">
        <h1 className="text-xl font-semibold text-text">Setup is not required</h1>
        <p className="mt-2 text-sm text-text-muted">
          This installation is already configured.{' '}
          <a className="text-primary underline" href="/">
            Go to the application
          </a>
        </p>
      </div>
    );
  }

  if (!entered) {
    return (
      <div className="min-h-screen bg-background px-4">
        <TokenGate
          onEntered={() => {
            setEntered(true);
            void state.refetch();
          }}
        />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background text-text-muted">
        Loading setup state…
      </div>
    );
  }

  if (data.completedAt) {
    return (
      <div className="min-h-screen bg-background px-4">
        <CompletionScreen />
      </div>
    );
  }

  const goNext = (): void => {
    const idx = stepList.indexOf(active);
    if (idx >= 0 && idx < stepList.length - 1) setActive(stepList[idx + 1]);
  };

  // Automatic mode (P8-10): after the mode choice the orchestrator panel
  // replaces the step-by-step navigation.
  if (data.mode === 'AUTOMATIC' && active !== 'lets-get-started') {
    return (
      <div className="min-h-screen bg-background">
        <div className="mx-auto max-w-3xl px-4 py-10">
          <div className="mb-4 flex items-center justify-between">
            <h1 className="text-lg font-semibold text-text">First-run setup — automatic</h1>
            <button
              type="button"
              className={buttonClass}
              onClick={() => setActive('lets-get-started')}
            >
              Back to mode choice
            </button>
          </div>
          <main className="rounded-lg border border-border-token bg-surface p-6">
            <AutomaticPanel state={data} />
          </main>
        </div>
      </div>
    );
  }

  const panel = (): React.ReactNode => {
    switch (active) {
      case 'lets-get-started':
        return <LetsGetStartedPanel state={data} onNext={goNext} />;
      case 'environment-check':
        return <EnvironmentCheckPanel state={data} onNext={goNext} />;
      case 'database':
        return <DatabasePanel state={data} onNext={goNext} />;
      case 'object-storage':
        return <ObjectStoragePanel state={data} onNext={goNext} />;
      case 'logging':
        return <LoggingPanel state={data} onNext={goNext} />;
      case 'sso':
        return <SsoPanel state={data} onNext={goNext} />;
      case 'workspace':
      case 'email':
      case 'ai':
        return <DeferrablePanel step={active} state={data} onNext={goNext} />;
      case 'review':
        return <ReviewPanel state={data} />;
      default:
        return null;
    }
  };

  return (
    <div className="min-h-screen bg-background">
      <div className="mx-auto flex max-w-5xl gap-8 px-4 py-10">
        <nav aria-label="Setup steps" className="w-60 shrink-0">
          <h1 className="mb-4 text-lg font-semibold text-text">First-run setup</h1>
          <ol className="space-y-1">
            {stepList.map((step) => (
              <li key={step}>
                <button
                  type="button"
                  onClick={() => setActive(step)}
                  className={cn(
                    'flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-sm',
                    active === step
                      ? 'bg-surface-raised font-medium text-text'
                      : 'text-text-muted hover:bg-surface-raised',
                  )}
                >
                  <span>{STEP_LABELS[step]}</span>
                  {step !== 'review' && data.steps[step] && (
                    <StatusChip status={data.steps[step].status} />
                  )}
                </button>
              </li>
            ))}
          </ol>
        </nav>
        <main className="min-w-0 flex-1 rounded-lg border border-border-token bg-surface p-6">
          <h2 className="mb-4 text-xl font-semibold text-text">{STEP_LABELS[active]}</h2>
          {panel()}
        </main>
      </div>
    </div>
  );
}
