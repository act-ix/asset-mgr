import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSessionUser } from '@/features/auth/session-provider';
import { ApiError } from '@/lib/api';
import { messageForProblem } from '@/lib/error-catalog';
import { cn } from '@/lib/utils';
import {
  AI_PROVIDERS,
  fetchIntegrations,
  putAiKey,
  putDatabase,
  putIdp,
  putLogging,
  putWorkspace,
  secretPlaceholder,
  syncWorkspaceNow,
  testAi,
  testDatabase,
  testLogging,
  type AiProvider,
  type IntegrationsResponse,
  type LogDestination,
  type ProbeResult,
  type PutDatabaseBody,
  type PutLoggingBody,
  type SecretMetadata,
} from './settings-api';
import {
  ApplicationSettingsSection,
  ManufacturersSection,
  SchedulesSection,
  UsersSection,
} from './admin-sections';

/**
 * System Settings — integrations (P8-04, FR-180 #1/#2/#3/#6, FR-182, D§13).
 * App Admin only (the server enforces this regardless — FR-166); every
 * secret input is write-only and shows only configured/lastFour state.
 * P8-05 adds the Application / User Management / Depreciation Schedules
 * sections to this same shell.
 */

const inputClass =
  'rounded-md border border-border-token bg-background px-2 py-1.5 text-sm text-text';
const buttonClass =
  'rounded-md border border-border-token px-3 py-1.5 text-sm font-medium hover:bg-surface-raised disabled:opacity-50';
const primaryButtonClass =
  'rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-white dark:text-slate-900 disabled:opacity-50';

function errorMessage(err: unknown): string {
  return err instanceof ApiError ? messageForProblem(err.problem) : 'Request failed.';
}

function Field({
  label,
  children,
  wide,
}: {
  label: ReactNode;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <label
      className={cn(
        'flex flex-col gap-1 text-xs font-medium text-text-muted',
        wide && 'sm:col-span-2',
      )}
    >
      {label}
      {children}
    </label>
  );
}

/** Write-only secret input: never pre-filled; placeholder shows masked state. */
function SecretInput({
  meta,
  value,
  onChange,
  ariaLabel,
}: {
  meta: SecretMetadata;
  value: string;
  onChange: (v: string) => void;
  ariaLabel: string;
}) {
  return (
    <input
      type="password"
      autoComplete="off"
      aria-label={ariaLabel}
      className={inputClass}
      value={value}
      placeholder={secretPlaceholder(meta) || 'Not configured'}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

function ResultBanner({ result }: { result: ProbeResult | null }) {
  if (!result) return null;
  return (
    <p
      role="status"
      className={cn(
        'rounded-md border p-2 text-sm',
        result.ok
          ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200'
          : 'border-red-300 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-200',
      )}
    >
      {result.message}
    </p>
  );
}

function Section({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-heading`}
      className="space-y-3 rounded-lg border border-border-token bg-surface p-4"
    >
      <div>
        <h2 id={`${id}-heading`} className="text-lg font-semibold text-text">
          {title}
        </h2>
        <p className="text-sm text-text-muted">{description}</p>
      </div>
      {children}
    </section>
  );
}

// ---------- AI Integrations (FR-180 #1) ----------

function AiProviderRow({
  provider,
  label,
  meta,
}: {
  provider: AiProvider;
  label: string;
  meta: SecretMetadata;
}) {
  const queryClient = useQueryClient();
  const [key, setKey] = useState('');
  const [result, setResult] = useState<ProbeResult | null>(null);

  const save = useMutation({
    mutationFn: () => putAiKey(provider, key),
    onSuccess: () => {
      setKey('');
      setResult({ ok: true, message: 'Key saved. It is stored write-only and shown masked.' });
      void queryClient.invalidateQueries({ queryKey: ['settings', 'integrations'] });
    },
    onError: (err) => setResult({ ok: false, message: errorMessage(err) }),
  });
  const test = useMutation({
    mutationFn: () => testAi(provider, key || undefined),
    onSuccess: setResult,
    onError: (err) => setResult({ ok: false, message: errorMessage(err) }),
  });

  return (
    <div className="space-y-2 border-t border-border-token pt-3 first:border-t-0 first:pt-0">
      <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-[1fr_2fr_auto_auto]">
        <div className="text-sm font-medium text-text">
          {label}
          <span className="block text-xs font-normal text-text-muted">
            {meta.configured
              ? `Configured${meta.lastFour ? ` (…${meta.lastFour})` : ''}`
              : 'Not configured'}
          </span>
        </div>
        <Field label="API key (write-only)">
          <SecretInput meta={meta} value={key} onChange={setKey} ariaLabel={`${label} API key`} />
        </Field>
        <button
          type="button"
          className={primaryButtonClass}
          disabled={!key || save.isPending}
          onClick={() => save.mutate()}
        >
          Save key
        </button>
        <button
          type="button"
          className={buttonClass}
          disabled={test.isPending || (!key && !meta.configured)}
          onClick={() => test.mutate()}
        >
          {test.isPending ? 'Testing…' : 'Test connection'}
        </button>
      </div>
      <ResultBanner result={result} />
    </div>
  );
}

// ---------- Database (FR-180 #2) ----------

function DatabaseSectionForm({ data }: { data: IntegrationsResponse['database'] }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    host: data.host ?? '',
    port: String(data.port ?? 5432),
    database: data.database ?? '',
    username: data.username ?? '',
    sslMode: data.sslMode ?? 'require',
    poolSize: String(data.poolSize ?? 10),
    password: '',
  });
  const [result, setResult] = useState<ProbeResult | null>(null);

  const body = (): PutDatabaseBody => ({
    host: form.host,
    port: Number(form.port),
    database: form.database,
    username: form.username,
    sslMode: form.sslMode,
    poolSize: Number(form.poolSize),
    ...(form.password ? { password: form.password } : {}),
  });

  const save = useMutation({
    mutationFn: () => putDatabase(body()),
    onSuccess: () => {
      setForm((f) => ({ ...f, password: '' }));
      setResult({
        ok: true,
        message: 'Saved. Database credential changes take effect after a task restart (D§13).',
      });
      void queryClient.invalidateQueries({ queryKey: ['settings', 'integrations'] });
    },
    onError: (err) => setResult({ ok: false, message: errorMessage(err) }),
  });
  const test = useMutation({
    mutationFn: () => testDatabase(body()),
    onSuccess: setResult,
    onError: (err) => setResult({ ok: false, message: errorMessage(err) }),
  });

  const set =
    (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
      setForm((f) => ({ ...f, [key]: e.target.value }));
  const complete = form.host && form.database && form.username;

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Field label="Host">
          <input className={inputClass} value={form.host} onChange={set('host')} />
        </Field>
        <Field label="Port">
          <input
            className={inputClass}
            inputMode="numeric"
            value={form.port}
            onChange={set('port')}
          />
        </Field>
        <Field label="Database name">
          <input className={inputClass} value={form.database} onChange={set('database')} />
        </Field>
        <Field label="Username">
          <input className={inputClass} value={form.username} onChange={set('username')} />
        </Field>
        <Field label="Password (write-only)">
          <SecretInput
            meta={data.password}
            value={form.password}
            onChange={(v) => setForm((f) => ({ ...f, password: v }))}
            ariaLabel="Database password"
          />
        </Field>
        <Field label="SSL mode">
          <select className={inputClass} value={form.sslMode} onChange={set('sslMode')}>
            <option value="disable">disable</option>
            <option value="require">require</option>
            <option value="verify-full">verify-full</option>
          </select>
        </Field>
        <Field label="Connection pool size">
          <input
            className={inputClass}
            inputMode="numeric"
            value={form.poolSize}
            onChange={set('poolSize')}
          />
        </Field>
      </div>
      <div className="flex gap-2">
        <button
          type="button"
          className={primaryButtonClass}
          disabled={!complete || save.isPending}
          onClick={() => save.mutate()}
        >
          Save database settings
        </button>
        <button
          type="button"
          className={buttonClass}
          disabled={!complete || test.isPending}
          onClick={() => test.mutate()}
        >
          {test.isPending ? 'Testing…' : 'Test connection'}
        </button>
      </div>
      <ResultBanner result={result} />
    </div>
  );
}

/** Deferred/unconfigured integration banner (P8-09, FR-183 #4): steps
 *  skipped in the setup wizard surface here until configured. */
function DeferredSetupNotice({ what }: { what: string }) {
  return (
    <p
      role="status"
      className="mb-3 rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200"
    >
      {what} — this step may have been deferred during first-run setup. Configure it below to enable
      the integration.
    </p>
  );
}

// ---------- Google Workspace (FR-180 #3) ----------

function WorkspaceSectionForm({ data }: { data: IntegrationsResponse['workspace'] }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    domain: data.domain ?? '',
    delegatedAdmin: data.delegatedAdmin ?? '',
    syncHourUtc: String(data.syncHourUtc),
    serviceAccountKey: '',
  });
  const [result, setResult] = useState<ProbeResult | null>(null);

  const save = useMutation({
    mutationFn: () =>
      putWorkspace({
        domain: form.domain,
        delegatedAdmin: form.delegatedAdmin,
        syncHourUtc: Number(form.syncHourUtc),
        ...(form.serviceAccountKey ? { serviceAccountKey: form.serviceAccountKey } : {}),
      }),
    onSuccess: () => {
      setForm((f) => ({ ...f, serviceAccountKey: '' }));
      setResult({ ok: true, message: 'Workspace configuration saved.' });
      void queryClient.invalidateQueries({ queryKey: ['settings', 'integrations'] });
    },
    onError: (err) => setResult({ ok: false, message: errorMessage(err) }),
  });
  const sync = useMutation({
    mutationFn: syncWorkspaceNow,
    onSuccess: (res) => {
      setResult(
        res.started && res.result
          ? {
              ok: true,
              message: `Sync complete: ${res.result.upserted} imported/updated, ${res.result.deactivated} deactivated, ${res.result.flaggedAssets} assets assigned to inactive employees.`,
            }
          : { ok: false, message: 'A sync is already running on another instance.' },
      );
      void queryClient.invalidateQueries({ queryKey: ['settings', 'integrations'] });
    },
    onError: (err) => setResult({ ok: false, message: errorMessage(err) }),
  });

  const status = data.syncStatus;

  return (
    <div className="space-y-3">
      {status.consecutiveFailures > 0 && (
        <p
          role="alert"
          className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200"
        >
          Directory sync failing ({status.consecutiveFailures} consecutive):{' '}
          {status.lastError ?? 'unknown error'}
        </p>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Field label="Workspace domain">
          <input
            className={inputClass}
            value={form.domain}
            onChange={(e) => setForm((f) => ({ ...f, domain: e.target.value }))}
          />
        </Field>
        <Field label="Delegated admin email">
          <input
            className={inputClass}
            type="email"
            value={form.delegatedAdmin}
            onChange={(e) => setForm((f) => ({ ...f, delegatedAdmin: e.target.value }))}
          />
        </Field>
        <Field label="Daily sync hour (UTC)">
          <input
            className={inputClass}
            inputMode="numeric"
            value={form.syncHourUtc}
            onChange={(e) => setForm((f) => ({ ...f, syncHourUtc: e.target.value }))}
          />
        </Field>
        <Field label="Service-account JSON key (write-only)" wide>
          <textarea
            aria-label="Service-account JSON key"
            className={cn(inputClass, 'min-h-20 font-mono')}
            value={form.serviceAccountKey}
            placeholder={
              data.serviceAccountKey.configured
                ? 'Configured — paste a new key file to replace'
                : 'Paste the service-account JSON key file content'
            }
            onChange={(e) => setForm((f) => ({ ...f, serviceAccountKey: e.target.value }))}
          />
        </Field>
      </div>
      <p className="text-xs text-text-muted">
        Last successful sync:{' '}
        {status.lastSuccessAt ? new Date(status.lastSuccessAt).toLocaleString() : 'never'}
      </p>
      <div className="flex gap-2">
        <button
          type="button"
          className={primaryButtonClass}
          disabled={!form.domain || !form.delegatedAdmin || save.isPending}
          onClick={() => save.mutate()}
        >
          Save workspace settings
        </button>
        <button
          type="button"
          className={buttonClass}
          disabled={sync.isPending}
          onClick={() => sync.mutate()}
        >
          {sync.isPending ? 'Syncing…' : 'Sync now'}
        </button>
      </div>
      <ResultBanner result={result} />
    </div>
  );
}

// ---------- Identity Providers (FR-180 #6) ----------

const IDP_INSTRUCTIONS: Record<'google' | 'microsoft', string[]> = {
  google: [
    'In Google Cloud Console, create an OAuth 2.0 client (type: Web application) with a configured consent screen.',
    'Add the redirect URL and origin below to the client’s authorized redirect URIs and JavaScript origins.',
    'Paste the client ID and client secret here, then run “Validate sign-in”.',
  ],
  microsoft: [
    'In the Microsoft Entra admin center, create an app registration (single-tenant recommended).',
    'Add the redirect URL below under Web platform redirect URIs, then create a client secret.',
    'Paste the tenant ID, client ID, and client secret here, then run “Validate sign-in”.',
  ],
};

function IdpForm({
  idp,
  entry,
}: {
  idp: 'google' | 'microsoft';
  entry: IntegrationsResponse['idps']['google'];
}) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    enabled: entry.enabled,
    clientId: entry.clientId ?? '',
    hd: entry.hd ?? '',
    tenantId: entry.tenantId ?? '',
    clientSecret: '',
  });
  const [result, setResult] = useState<ProbeResult | null>(null);

  // "Validate sign-in" popup posts its outcome back (D§7.1).
  useEffect(() => {
    const onMessage = (event: MessageEvent): void => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as { type?: string; ok?: boolean; error?: string | null };
      if (data?.type !== 'idp-validate') return;
      setResult(
        data.ok
          ? { ok: true, message: 'Sign-in validation succeeded end-to-end.' }
          : { ok: false, message: `Sign-in validation failed (${data.error ?? 'unknown'}).` },
      );
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const save = useMutation({
    mutationFn: () =>
      putIdp(idp, {
        enabled: form.enabled,
        clientId: form.clientId,
        ...(idp === 'google' && form.hd ? { hd: form.hd } : {}),
        ...(idp === 'microsoft' ? { tenantId: form.tenantId } : {}),
        ...(form.clientSecret ? { clientSecret: form.clientSecret } : {}),
      }),
    onSuccess: () => {
      setForm((f) => ({ ...f, clientSecret: '' }));
      setResult({ ok: true, message: 'Identity provider configuration saved.' });
      void queryClient.invalidateQueries({ queryKey: ['settings', 'integrations'] });
    },
    onError: (err) => setResult({ ok: false, message: errorMessage(err) }),
  });

  const redirectUrl = `${window.location.origin}/api/v1/auth/callback/${idp}`;
  const label = idp === 'google' ? 'Google' : 'Microsoft';
  const complete = form.clientId && (idp === 'google' || form.tenantId);

  return (
    <div className="space-y-3 border-t border-border-token pt-4 first:border-t-0 first:pt-0">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-text">{label}</h3>
        <label className="flex items-center gap-2 text-sm text-text-muted">
          <input
            type="checkbox"
            checked={form.enabled}
            onChange={(e) => setForm((f) => ({ ...f, enabled: e.target.checked }))}
          />
          Enabled
        </label>
      </div>
      <ol className="list-decimal space-y-1 pl-5 text-xs text-text-muted">
        {IDP_INSTRUCTIONS[idp].map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <code className="rounded bg-surface-raised px-2 py-1">{redirectUrl}</code>
        <button
          type="button"
          className={buttonClass}
          onClick={() => void navigator.clipboard.writeText(redirectUrl)}
        >
          Copy redirect URL
        </button>
        <code className="rounded bg-surface-raised px-2 py-1">{window.location.origin}</code>
        <button
          type="button"
          className={buttonClass}
          onClick={() => void navigator.clipboard.writeText(window.location.origin)}
        >
          Copy origin
        </button>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Field label="Client ID">
          <input
            className={inputClass}
            value={form.clientId}
            onChange={(e) => setForm((f) => ({ ...f, clientId: e.target.value }))}
          />
        </Field>
        {idp === 'google' ? (
          <Field label="Hosted domain restriction (optional)">
            <input
              className={inputClass}
              value={form.hd}
              onChange={(e) => setForm((f) => ({ ...f, hd: e.target.value }))}
            />
          </Field>
        ) : (
          <Field label="Tenant ID">
            <input
              className={inputClass}
              value={form.tenantId}
              onChange={(e) => setForm((f) => ({ ...f, tenantId: e.target.value }))}
            />
          </Field>
        )}
        <Field label="Client secret (write-only)">
          <SecretInput
            meta={entry.clientSecret}
            value={form.clientSecret}
            onChange={(v) => setForm((f) => ({ ...f, clientSecret: v }))}
            ariaLabel={`${label} client secret`}
          />
        </Field>
      </div>
      <div className="flex gap-2">
        <button
          type="button"
          className={primaryButtonClass}
          disabled={!complete || save.isPending}
          onClick={() => save.mutate()}
        >
          Save {label} settings
        </button>
        <button
          type="button"
          className={buttonClass}
          disabled={!entry.clientId || !entry.clientSecret.configured}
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
      </div>
      <ResultBanner result={result} />
    </div>
  );
}

// ---------- Logging destination (FR-182) ----------

function LoggingSectionForm({ data }: { data: IntegrationsResponse['logging'] }) {
  const queryClient = useQueryClient();
  const [destination, setDestination] = useState<LogDestination>(data.destination);
  const [retentionDays, setRetentionDays] = useState(String(data.retentionDays));
  const [smb, setSmb] = useState({
    host: data.smb?.host ?? '',
    share: data.smb?.share ?? '',
    basePath: data.smb?.basePath ?? '',
    domain: data.smb?.domain ?? '',
    username: data.smb?.username ?? '',
    password: '',
  });
  const [s3, setS3] = useState({
    bucket: data.s3?.bucket ?? '',
    region: data.s3?.region ?? '',
    prefix: data.s3?.prefix ?? '',
    credentialSource: data.s3?.credentialSource ?? ('TASK_ROLE' as const),
    roleArn: data.s3?.roleArn ?? '',
    accessKeyId: data.s3?.accessKeyId ?? '',
    secretAccessKey: '',
  });
  const [result, setResult] = useState<ProbeResult | null>(null);

  const body = (): PutLoggingBody => ({
    destination,
    retentionDays: Number(retentionDays),
    ...(destination === 'SMB'
      ? {
          smb: {
            host: smb.host,
            share: smb.share,
            ...(smb.basePath ? { basePath: smb.basePath } : {}),
            ...(smb.domain ? { domain: smb.domain } : {}),
            username: smb.username,
            ...(smb.password ? { password: smb.password } : {}),
          },
        }
      : {}),
    ...(destination === 'S3'
      ? {
          s3: {
            bucket: s3.bucket,
            region: s3.region,
            ...(s3.prefix ? { prefix: s3.prefix } : {}),
            credentialSource: s3.credentialSource,
            ...(s3.credentialSource === 'ROLE_ARN' && s3.roleArn ? { roleArn: s3.roleArn } : {}),
            ...(s3.credentialSource === 'ACCESS_KEYS' && s3.accessKeyId
              ? { accessKeyId: s3.accessKeyId }
              : {}),
            ...(s3.credentialSource === 'ACCESS_KEYS' && s3.secretAccessKey
              ? { secretAccessKey: s3.secretAccessKey }
              : {}),
          },
        }
      : {}),
  });

  const save = useMutation({
    mutationFn: () => putLogging(body()),
    onSuccess: (res) => {
      setSmb((f) => ({ ...f, password: '' }));
      setS3((f) => ({ ...f, secretAccessKey: '' }));
      setResult({
        ok: res.provisioning.ok,
        message: `Saved. ${res.provisioning.message}`,
      });
      void queryClient.invalidateQueries({ queryKey: ['settings', 'integrations'] });
    },
    onError: (err) => setResult({ ok: false, message: errorMessage(err) }),
  });
  const test = useMutation({
    mutationFn: () => testLogging(body()),
    onSuccess: setResult,
    onError: (err) => setResult({ ok: false, message: errorMessage(err) }),
  });

  return (
    <div className="space-y-3">
      {data.lastExport?.lastError && (
        <p
          role="alert"
          className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200"
        >
          Last log export failed: {data.lastExport.lastError}
        </p>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Field label="Destination">
          <select
            className={inputClass}
            value={destination}
            onChange={(e) => setDestination(e.target.value as LogDestination)}
          >
            <option value="CLOUDWATCH">Default Logging — CloudWatch</option>
            <option value="SMB">SMB file share</option>
            <option value="S3">AWS S3 bucket</option>
          </select>
        </Field>
        <Field label="Application log retention (days)">
          <input
            className={inputClass}
            inputMode="numeric"
            value={retentionDays}
            onChange={(e) => setRetentionDays(e.target.value)}
          />
        </Field>
      </div>
      <p className="text-xs text-text-muted">
        Retention applies to the application log group only; the audit log group is fixed at 1 year
        (FR-182 #5).
      </p>

      {destination === 'SMB' && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label="Host">
            <input
              className={inputClass}
              value={smb.host}
              onChange={(e) => setSmb((f) => ({ ...f, host: e.target.value }))}
            />
          </Field>
          <Field label="Share name">
            <input
              className={inputClass}
              value={smb.share}
              onChange={(e) => setSmb((f) => ({ ...f, share: e.target.value }))}
            />
          </Field>
          <Field label="Base path (optional)">
            <input
              className={inputClass}
              value={smb.basePath}
              onChange={(e) => setSmb((f) => ({ ...f, basePath: e.target.value }))}
            />
          </Field>
          <Field label="Domain (optional)">
            <input
              className={inputClass}
              value={smb.domain}
              onChange={(e) => setSmb((f) => ({ ...f, domain: e.target.value }))}
            />
          </Field>
          <Field label="Username">
            <input
              className={inputClass}
              value={smb.username}
              onChange={(e) => setSmb((f) => ({ ...f, username: e.target.value }))}
            />
          </Field>
          <Field label="Password (write-only)">
            <SecretInput
              meta={data.smbPassword}
              value={smb.password}
              onChange={(v) => setSmb((f) => ({ ...f, password: v }))}
              ariaLabel="SMB password"
            />
          </Field>
        </div>
      )}

      {destination === 'S3' && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label="Bucket">
            <input
              className={inputClass}
              value={s3.bucket}
              onChange={(e) => setS3((f) => ({ ...f, bucket: e.target.value }))}
            />
          </Field>
          <Field label="Region">
            <input
              className={inputClass}
              value={s3.region}
              onChange={(e) => setS3((f) => ({ ...f, region: e.target.value }))}
            />
          </Field>
          <Field label="Key prefix (optional)">
            <input
              className={inputClass}
              value={s3.prefix}
              onChange={(e) => setS3((f) => ({ ...f, prefix: e.target.value }))}
            />
          </Field>
          <Field label="Credentials">
            <select
              className={inputClass}
              value={s3.credentialSource}
              onChange={(e) =>
                setS3((f) => ({
                  ...f,
                  credentialSource: e.target.value as typeof f.credentialSource,
                }))
              }
            >
              <option value="TASK_ROLE">Reuse the deployment’s task role</option>
              <option value="ROLE_ARN">Assume an IAM role ARN</option>
              <option value="ACCESS_KEYS">Separate access keys</option>
            </select>
          </Field>
          {s3.credentialSource === 'ROLE_ARN' && (
            <Field label="Role ARN" wide>
              <input
                className={inputClass}
                value={s3.roleArn}
                onChange={(e) => setS3((f) => ({ ...f, roleArn: e.target.value }))}
              />
            </Field>
          )}
          {s3.credentialSource === 'ACCESS_KEYS' && (
            <>
              <Field label="Access key ID">
                <input
                  className={inputClass}
                  value={s3.accessKeyId}
                  onChange={(e) => setS3((f) => ({ ...f, accessKeyId: e.target.value }))}
                />
              </Field>
              <Field label="Secret access key (write-only)">
                <SecretInput
                  meta={data.s3SecretAccessKey}
                  value={s3.secretAccessKey}
                  onChange={(v) => setS3((f) => ({ ...f, secretAccessKey: v }))}
                  ariaLabel="S3 secret access key"
                />
              </Field>
            </>
          )}
        </div>
      )}

      <div className="flex gap-2">
        <button
          type="button"
          className={primaryButtonClass}
          disabled={save.isPending}
          onClick={() => save.mutate()}
        >
          Save logging settings
        </button>
        <button
          type="button"
          className={buttonClass}
          disabled={test.isPending}
          onClick={() => test.mutate()}
        >
          {test.isPending ? 'Testing…' : 'Test connection'}
        </button>
      </div>
      <ResultBanner result={result} />
    </div>
  );
}

// ---------- Page shell ----------

export function SettingsPage() {
  const user = useSessionUser();
  const query = useQuery({ queryKey: ['settings', 'integrations'], queryFn: fetchIntegrations });

  const sections = useMemo(
    () => [
      { id: 'application', label: 'Application' },
      { id: 'manufacturers', label: 'Manufacturers' },
      { id: 'schedules', label: 'Depreciation Schedules' },
      { id: 'users', label: 'User Management' },
      { id: 'ai', label: 'AI Integrations' },
      { id: 'database', label: 'Database' },
      { id: 'workspace', label: 'Google Workspace' },
      { id: 'idps', label: 'Identity Providers' },
      { id: 'logging', label: 'Logging' },
    ],
    [],
  );

  if (user && user.role !== 'APP_ADMIN') {
    return (
      <p role="alert" className="text-sm text-text-muted">
        System Settings are available to App Admins only.
      </p>
    );
  }
  if (query.isLoading) return <p className="text-sm text-text-muted">Loading settings…</p>;
  if (query.isError || !query.data) {
    return (
      <p role="alert" className="text-sm text-red-600 dark:text-red-400">
        {errorMessage(query.error)}
      </p>
    );
  }
  const data = query.data;

  return (
    <div className="flex gap-6">
      <nav aria-label="Settings sections" className="hidden w-44 shrink-0 space-y-1 sm:block">
        {sections.map((s) => (
          <a
            key={s.id}
            href={`#${s.id}`}
            className="block rounded-md px-3 py-2 text-sm text-text-muted hover:bg-surface-raised hover:text-text"
          >
            {s.label}
          </a>
        ))}
      </nav>
      <div className="min-w-0 flex-1 space-y-6">
        <h1 className="text-2xl font-semibold text-text">System Settings</h1>
        <Section
          id="application"
          title="Application"
          description="Global lifecycle duration, residual value, notification intervals, and currency (FR-180 #5, DEC-01/02). Changes apply to future computations; frozen book values never move (AC-12)."
        >
          <ApplicationSettingsSection />
        </Section>
        <Section
          id="manufacturers"
          title="Manufacturers"
          description="The manufacturer dropdown source (FR-102). Deactivated entries disappear from new-asset forms but remain on existing assets."
        >
          <ManufacturersSection />
        </Section>
        <Section
          id="schedules"
          title="Depreciation Schedules"
          description="Named valuation schedules and one-per-category assignments (FR-180 #7, FR-112). Assets without a schedule use the global defaults above."
        >
          <SchedulesSection />
        </Section>
        <Section
          id="users"
          title="User Management"
          description="Role assignment and account deactivation (FR-180 #4, FR-165). Deactivated users are rejected at the OIDC callback on their next sign-in."
        >
          <UsersSection selfId={user?.id ?? null} />
        </Section>
        <Section
          id="ai"
          title="AI Integrations"
          description="API keys for OpenAI, Anthropic, and Google Gemini. Keys are write-only, stored in AWS Secrets Manager, and never returned by the API (FR-180 #1)."
        >
          {!AI_PROVIDERS.some((p) => data.ai[p.id].configured) && (
            <DeferredSetupNotice what="No AI provider key is configured" />
          )}
          {AI_PROVIDERS.map((p) => (
            <AiProviderRow key={p.id} provider={p.id} label={p.label} meta={data.ai[p.id]} />
          ))}
        </Section>
        <Section
          id="database"
          title="Database"
          description="PostgreSQL connection configuration. The password is write-only; “Test connection” opens a throwaway connection with the candidate values (FR-180 #2)."
        >
          <DatabaseSectionForm data={data.database} />
        </Section>
        <Section
          id="workspace"
          title="Google Workspace Integration"
          description="Directory sync configuration: service-account key (write-only), delegated admin, domain, and sync schedule (FR-180 #3)."
        >
          {!data.workspace.serviceAccountKey.configured && (
            <DeferredSetupNotice what="Google Workspace sync is not configured" />
          )}
          <WorkspaceSectionForm data={data.workspace} />
        </Section>
        <Section
          id="idps"
          title="Identity Providers"
          description="Google and Microsoft OIDC sign-in. At least one provider must remain enabled and validated (FR-180 #6)."
        >
          <IdpForm idp="google" entry={data.idps.google} />
          <IdpForm idp="microsoft" entry={data.idps.microsoft} />
        </Section>
        <Section
          id="logging"
          title="Logging"
          description="Where application and audit logs are shipped for long-term storage: CloudWatch (default), an SMB file share, or an S3 bucket (FR-182)."
        >
          <LoggingSectionForm data={data.logging} />
        </Section>
      </div>
    </div>
  );
}
