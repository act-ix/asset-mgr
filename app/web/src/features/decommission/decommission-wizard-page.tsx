import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router';
import { ApiError } from '@/lib/api';
import { formatMoney } from '@/lib/format';
import { messageForProblem } from '@/lib/error-catalog';
import { fetchAssetDetail } from '@/features/assets/assets-api';
import { AttachmentsPanel } from '@/features/assets/attachments-panel';
import type { AssetDetail } from '@/features/assets/types';
import {
  DATA_DESTRUCTION_LABELS,
  PARTS_LABELS,
  PARTS_OPTIONS,
  centsOf,
  decommissionAsset,
  fetchDepreciationTable,
  moneyFromCents,
  monthsBetween,
  type DecommissionDetail,
  type DecommissionType,
} from './decommission-api';

const CONDITION_OPTIONS = ['EXCELLENT', 'GOOD', 'FAIR', 'POOR', 'NON_FUNCTIONAL'] as const;
const CONDITION_LABELS: Record<string, string> = {
  EXCELLENT: 'Excellent',
  GOOD: 'Good',
  FAIR: 'Fair',
  POOR: 'Poor',
  NON_FUNCTIONAL: 'Non-functional',
};

const inputClass =
  'w-full rounded-md border border-border-token bg-surface px-2 py-1.5 text-sm text-text';
const labelClass = 'block text-sm font-medium text-text';

interface FormState {
  // SOLD
  buyerName: string;
  buyerEmail: string;
  buyerPhone: string;
  buyerAddress: string;
  salePrice: string;
  saleDate: string;
  salesTransactionNumber: string;
  partsIncluded: string[];
  partsIncludedOther: string;
  // DISPOSED
  disposalCompany: string;
  disposalCompanyContact: string;
  disposalDate: string;
  disposalCost: string;
  dataDestruction: string;
  destructionCertReceived: boolean;
  disposalInvoiceNumber: string;
  // WRITTEN_OFF
  writeoffDate: string;
  writeoffCircumstances: string;
  incidentReportRef: string;
  remoteWipePerformed: boolean | null;
  // shared
  conditionAtDecommission: string;
  notes: string;
}

const EMPTY_FORM: FormState = {
  buyerName: '',
  buyerEmail: '',
  buyerPhone: '',
  buyerAddress: '',
  salePrice: '',
  saleDate: '',
  salesTransactionNumber: '',
  partsIncluded: [],
  partsIncludedOther: '',
  disposalCompany: '',
  disposalCompanyContact: '',
  disposalDate: '',
  disposalCost: '',
  dataDestruction: '',
  destructionCertReceived: false,
  disposalInvoiceNumber: '',
  writeoffDate: '',
  writeoffCircumstances: '',
  incidentReportRef: '',
  remoteWipePerformed: null,
  conditionAtDecommission: '',
  notes: '',
};

/** Client-side completeness check per branch (FR-152/153/156) — early
 *  feedback only; zod + DB CHECKs are authoritative on the server. */
function missingFields(type: DecommissionType, f: FormState): string[] {
  const missing: string[] = [];
  if (type === 'SOLD') {
    if (!f.buyerName.trim()) missing.push('Buyer name');
    if (!f.buyerEmail.trim() && !f.buyerPhone.trim() && !f.buyerAddress.trim()) {
      missing.push('At least one buyer contact (email, phone, or address)');
    }
    if (!f.salePrice.trim()) missing.push('Sale price');
    if (!f.saleDate) missing.push('Sale date');
    if (!f.conditionAtDecommission) missing.push('Condition at sale');
    if (f.partsIncluded.length === 0) missing.push('Parts/accessories included');
  } else if (type === 'DISPOSED') {
    if (!f.disposalCompany.trim()) missing.push('Disposal company');
    if (!f.disposalDate) missing.push('Disposal date');
    if (!f.disposalCost.trim()) missing.push('Disposal cost (0.00 is allowed)');
    if (!f.dataDestruction) missing.push('Data destruction handling');
    if (!f.conditionAtDecommission) missing.push('Condition at disposal');
  } else {
    if (!f.writeoffDate) missing.push('Write-off date');
    if (!f.writeoffCircumstances.trim()) missing.push('Circumstances');
    if (f.remoteWipePerformed === null) missing.push('Remote wipe performed?');
  }
  return missing;
}

function eventDateOf(type: DecommissionType, f: FormState): string {
  return type === 'SOLD' ? f.saleDate : type === 'DISPOSED' ? f.disposalDate : f.writeoffDate;
}

function requestBody(type: DecommissionType, f: FormState): Record<string, unknown> {
  const opt = (v: string): string | undefined => (v.trim() ? v.trim() : undefined);
  const shared = { notes: opt(f.notes) };
  if (type === 'SOLD') {
    return {
      type,
      buyerName: f.buyerName.trim(),
      buyerEmail: opt(f.buyerEmail),
      buyerPhone: opt(f.buyerPhone),
      buyerAddress: opt(f.buyerAddress),
      salePrice: f.salePrice.trim(),
      saleDate: f.saleDate,
      conditionAtDecommission: f.conditionAtDecommission,
      partsIncluded: f.partsIncluded,
      partsIncludedOther: opt(f.partsIncludedOther),
      salesTransactionNumber: opt(f.salesTransactionNumber),
      ...shared,
    };
  }
  if (type === 'DISPOSED') {
    return {
      type,
      disposalCompany: f.disposalCompany.trim(),
      disposalCompanyContact: opt(f.disposalCompanyContact),
      disposalDate: f.disposalDate,
      disposalCost: f.disposalCost.trim(),
      dataDestruction: f.dataDestruction,
      destructionCertReceived: f.destructionCertReceived,
      disposalInvoiceNumber: opt(f.disposalInvoiceNumber),
      conditionAtDecommission: f.conditionAtDecommission,
      ...shared,
    };
  }
  return {
    type,
    writeoffDate: f.writeoffDate,
    writeoffCircumstances: f.writeoffCircumstances.trim(),
    incidentReportRef: opt(f.incidentReportRef),
    remoteWipePerformed: f.remoteWipePerformed ?? false,
    ...shared,
  };
}

/**
 * Guided decommission workflow (P8-02, FR-150–156, NFR-212): branch choice
 * (write-off offered only for Lost/Stolen — FR-156), branch details, then a
 * confirmation step showing the book value that will be frozen and the
 * computed gain/loss before anything is submitted. Receipt/certificate
 * upload (context=DECOMMISSION) is offered after completion.
 */
export function DecommissionWizardPage() {
  const { id } = useParams<{ id: string }>();
  const asset = useQuery({
    queryKey: ['asset', id],
    queryFn: () => fetchAssetDetail(id!),
    enabled: Boolean(id),
  });

  if (asset.isLoading) return <p className="p-4 text-sm text-text-muted">Loading asset…</p>;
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
  if (asset.data.status === 'DECOMMISSIONED') {
    return (
      <p className="rounded-md border border-border-token bg-surface p-4 text-sm text-text">
        This asset is already decommissioned.{' '}
        <Link to={`/assets/${asset.data.id}`} className="font-medium text-primary underline">
          View the record
        </Link>
        .
      </p>
    );
  }
  return <Wizard asset={asset.data} />;
}

function Wizard({ asset }: { asset: AssetDetail }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  // FR-156: Lost/Stolen assets have no sale/disposal event — write-off is
  // the only branch; conversely write-off is not offered elsewhere.
  const lostStolen = asset.status === 'LOST_STOLEN';
  const branches: DecommissionType[] = lostStolen ? ['WRITTEN_OFF'] : ['SOLD', 'DISPOSED'];

  // A single available branch (Lost/Stolen → write-off) skips the choice.
  const [step, setStep] = useState<'branch' | 'details' | 'confirm' | 'done'>(
    lostStolen ? 'details' : 'branch',
  );
  const [type, setType] = useState<DecommissionType | null>(lostStolen ? 'WRITTEN_OFF' : null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [result, setResult] = useState<DecommissionDetail | null>(null);

  const submit = useMutation({
    mutationFn: () => decommissionAsset(asset.id, requestBody(type!, form)),
    onSuccess: (detail) => {
      setResult(detail);
      setStep('done');
      void queryClient.invalidateQueries({ queryKey: ['asset', asset.id] });
      void queryClient.invalidateQueries({ queryKey: ['assets'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });

  const set = (patch: Partial<FormState>): void => setForm((f) => ({ ...f, ...patch }));

  const stepIndex = { branch: 1, details: 2, confirm: 3, done: 4 }[step];
  const branchLabel = type === 'SOLD' ? 'Sold' : type === 'DISPOSED' ? 'Disposed' : 'Written Off';

  return (
    <section className="mx-auto max-w-3xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold text-text">Decommission {asset.assetTag}</h1>
        <p className="text-sm text-text-muted">
          {asset.model} · {asset.serialNumber}
          {lostStolen && ' · Lost/Stolen — write-off is the only available branch (FR-156)'}
        </p>
      </div>
      <ol aria-label="Progress" className="flex gap-2 text-xs text-text-muted">
        {['Type', 'Details', 'Confirm', 'Done'].map((label, i) => (
          <li
            key={label}
            aria-current={stepIndex === i + 1 ? 'step' : undefined}
            className={`rounded-full border px-3 py-1 ${
              stepIndex === i + 1
                ? 'border-primary font-medium text-primary'
                : stepIndex > i + 1
                  ? 'border-border-token line-through'
                  : 'border-border-token'
            }`}
          >
            {i + 1}. {label}
          </li>
        ))}
      </ol>

      {step === 'branch' && (
        <div className="space-y-3 rounded-lg border border-border-token bg-surface p-4">
          <p className="text-sm text-text">How is this asset leaving the fleet?</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {branches.map((b) => (
              <button
                key={b}
                type="button"
                onClick={() => {
                  setType(b);
                  setStep('details');
                }}
                className={`rounded-lg border p-4 text-left hover:border-primary ${
                  type === b ? 'border-primary' : 'border-border-token'
                }`}
              >
                <p className="font-medium text-text">
                  {b === 'SOLD' ? 'Sold' : b === 'DISPOSED' ? 'Disposed' : 'Written Off'}
                </p>
                <p className="mt-1 text-sm text-text-muted">
                  {b === 'SOLD'
                    ? 'Sold to a buyer — records sale details and realized gain/loss.'
                    : b === 'DISPOSED'
                      ? 'Handed to a disposal/recycling company — records cost and data destruction.'
                      : 'Lost or stolen — removes it from active totals at its frozen book value.'}
                </p>
              </button>
            ))}
          </div>
        </div>
      )}

      {step === 'details' && type && (
        <div className="space-y-4 rounded-lg border border-border-token bg-surface p-4">
          {type === 'SOLD' && <SoldFields form={form} set={set} />}
          {type === 'DISPOSED' && <DisposedFields form={form} set={set} />}
          {type === 'WRITTEN_OFF' && <WriteoffFields form={form} set={set} />}
          <Field label="Notes" optional>
            <textarea
              className={inputClass}
              rows={2}
              value={form.notes}
              onChange={(e) => set({ notes: e.target.value })}
            />
          </Field>
          <MissingList type={type} form={form} />
          <div className="flex justify-between">
            {branches.length > 1 ? (
              <button
                type="button"
                onClick={() => setStep('branch')}
                className="rounded-md border border-border-token px-4 py-2 text-sm hover:bg-surface-raised"
              >
                Back
              </button>
            ) : (
              <span />
            )}
            <button
              type="button"
              disabled={missingFields(type, form).length > 0}
              onClick={() => setStep('confirm')}
              className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-white disabled:opacity-40 dark:text-slate-900"
            >
              Review
            </button>
          </div>
        </div>
      )}

      {step === 'confirm' && type && (
        <ConfirmStep
          asset={asset}
          type={type}
          form={form}
          submitting={submit.isPending}
          error={
            submit.isError
              ? submit.error instanceof ApiError
                ? messageForProblem(submit.error.problem)
                : 'Decommission failed.'
              : null
          }
          onBack={() => setStep('details')}
          onConfirm={() => submit.mutate()}
        />
      )}

      {step === 'done' && result && (
        <div className="space-y-4 rounded-lg border border-border-token bg-surface p-4">
          <p className="text-sm font-medium text-text" role="status">
            {asset.assetTag} decommissioned ({branchLabel}). Book value frozen at{' '}
            {formatMoney(result.bookValueAtDecommission)}.
          </p>
          <div>
            <h2 className="mb-2 text-sm font-semibold tracking-wide text-text-muted uppercase">
              Receipts & certificates
            </h2>
            <p className="mb-2 text-sm text-text-muted">
              Attach the bill of sale, disposal invoice, or destruction certificate (optional).
            </p>
            <AttachmentsPanel assetId={asset.id} canEdit context="DECOMMISSION" />
          </div>
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => void navigate(`/assets/${asset.id}`)}
              className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-white dark:text-slate-900"
            >
              View asset record
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

/** Confirmation step (FR-150, NFR-212): shows the SQL-computed book value
 *  that will be frozen as of the event date, plus the derived gain/loss —
 *  before anything is written. */
function ConfirmStep({
  asset,
  type,
  form,
  submitting,
  error,
  onBack,
  onConfirm,
}: {
  asset: AssetDetail;
  type: DecommissionType;
  form: FormState;
  submitting: boolean;
  error: string | null;
  onBack: () => void;
  onConfirm: () => void;
}) {
  const eventDate = eventDateOf(type, form);
  const table = useQuery({
    queryKey: ['depreciation-table', asset.id],
    queryFn: () => fetchDepreciationTable(asset.id),
  });

  const bookValue = useMemo(() => {
    if (!table.data || !asset.purchase || !eventDate) return null;
    const months = monthsBetween(asset.purchase.purchaseDate, eventDate);
    const rows = table.data.rows;
    const row = rows.find((r) => r.month === months) ?? rows[rows.length - 1];
    return row?.value ?? null;
  }, [table.data, asset.purchase, eventDate]);

  const outcome = useMemo(() => {
    if (!bookValue) return null;
    if (type === 'SOLD' && form.salePrice.trim()) {
      const gain = centsOf(form.salePrice.trim()) - centsOf(bookValue);
      return {
        label: gain >= 0n ? 'Realized gain' : 'Realized loss',
        value: moneyFromCents(gain < 0n ? -gain : gain),
        negative: gain < 0n,
      };
    }
    if (type === 'DISPOSED' && form.disposalCost.trim()) {
      const loss = centsOf(bookValue) + centsOf(form.disposalCost.trim());
      return {
        label: 'Total loss (book value + cost)',
        value: moneyFromCents(loss),
        negative: true,
      };
    }
    if (type === 'WRITTEN_OFF') {
      return { label: 'Write-off loss (book value)', value: bookValue, negative: true };
    }
    return null;
  }, [bookValue, type, form.salePrice, form.disposalCost]);

  const rows: [string, string][] =
    type === 'SOLD'
      ? [
          ['Buyer', form.buyerName],
          [
            'Contact',
            [form.buyerEmail, form.buyerPhone, form.buyerAddress].filter(Boolean).join(' · '),
          ],
          ['Sale price', formatMoney(form.salePrice.trim() || '0.00')],
          ['Sale date', form.saleDate],
          ['Condition', CONDITION_LABELS[form.conditionAtDecommission] ?? ''],
          [
            'Parts included',
            form.partsIncluded.map((p) => PARTS_LABELS[p]).join(', ') +
              (form.partsIncludedOther ? ` · ${form.partsIncludedOther}` : ''),
          ],
        ]
      : type === 'DISPOSED'
        ? [
            ['Disposal company', form.disposalCompany],
            ['Disposal date', form.disposalDate],
            ['Disposal cost', formatMoney(form.disposalCost.trim() || '0.00')],
            ['Data destruction', DATA_DESTRUCTION_LABELS[form.dataDestruction] ?? ''],
            ['Certificate received', form.destructionCertReceived ? 'Yes' : 'No'],
            ['Condition', CONDITION_LABELS[form.conditionAtDecommission] ?? ''],
          ]
        : [
            ['Write-off date', form.writeoffDate],
            ['Circumstances', form.writeoffCircumstances],
            ['Incident report', form.incidentReportRef || '—'],
            ['Remote wipe performed', form.remoteWipePerformed ? 'Yes' : 'No'],
          ];

  return (
    <div className="space-y-4 rounded-lg border border-border-token bg-surface p-4">
      <h2 className="text-sm font-semibold tracking-wide text-text-muted uppercase">
        Confirm decommission
      </h2>
      <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1.5 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-text-muted">{label}</dt>
            <dd className="text-text">{value || '—'}</dd>
          </div>
        ))}
      </dl>
      <div className="rounded-md border border-border-token bg-surface-raised p-3 text-sm">
        {table.isLoading ? (
          <p className="text-text-muted">Computing book value…</p>
        ) : bookValue ? (
          <>
            <p data-testid="book-value-preview" className="text-text">
              Book value to be frozen as of {eventDate}: <strong>{formatMoney(bookValue)}</strong>
            </p>
            {outcome && (
              <p
                data-testid="gain-loss-preview"
                className={
                  outcome.negative
                    ? 'text-red-700 dark:text-red-300'
                    : 'text-emerald-700 dark:text-emerald-300'
                }
              >
                {outcome.label}: {formatMoney(outcome.value)}
              </p>
            )}
            <p className="mt-1 text-xs text-text-muted">
              Frozen permanently once confirmed — later settings changes never alter it. Only an App
              Admin can correct the record afterwards.
            </p>
          </>
        ) : (
          <p className="text-text-muted">
            Book value preview unavailable — the server computes and freezes it on confirm.
          </p>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {error}
        </p>
      )}
      <div className="flex justify-between">
        <button
          type="button"
          onClick={onBack}
          className="rounded-md border border-border-token px-4 py-2 text-sm hover:bg-surface-raised"
        >
          Back
        </button>
        <button
          type="button"
          disabled={submitting}
          onClick={onConfirm}
          className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-white disabled:opacity-40 dark:text-slate-900"
        >
          {submitting ? 'Decommissioning…' : 'Confirm decommission'}
        </button>
      </div>
    </div>
  );
}

function SoldFields({ form, set }: { form: FormState; set: (p: Partial<FormState>) => void }) {
  const togglePart = (part: string): void => {
    set({
      partsIncluded: form.partsIncluded.includes(part)
        ? form.partsIncluded.filter((p) => p !== part)
        : [...form.partsIncluded, part],
    });
  };
  return (
    <>
      <Field label="Buyer name">
        <input
          className={inputClass}
          value={form.buyerName}
          onChange={(e) => set({ buyerName: e.target.value })}
        />
      </Field>
      <fieldset className="rounded-md border border-border-token p-3">
        <legend className="px-1 text-sm font-medium text-text">
          Buyer contact — at least one required
        </legend>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Email" optional>
            <input
              type="email"
              className={inputClass}
              value={form.buyerEmail}
              onChange={(e) => set({ buyerEmail: e.target.value })}
            />
          </Field>
          <Field label="Phone" optional>
            <input
              className={inputClass}
              value={form.buyerPhone}
              onChange={(e) => set({ buyerPhone: e.target.value })}
            />
          </Field>
          <Field label="Address" optional>
            <input
              className={inputClass}
              value={form.buyerAddress}
              onChange={(e) => set({ buyerAddress: e.target.value })}
            />
          </Field>
        </div>
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Sale price (USD)">
          <input
            inputMode="decimal"
            placeholder="0.00"
            className={inputClass}
            value={form.salePrice}
            onChange={(e) => set({ salePrice: e.target.value })}
          />
        </Field>
        <Field label="Sale date">
          <input
            type="date"
            className={inputClass}
            value={form.saleDate}
            onChange={(e) => set({ saleDate: e.target.value })}
          />
        </Field>
        <Field label="Condition at sale">
          <select
            className={inputClass}
            value={form.conditionAtDecommission}
            onChange={(e) => set({ conditionAtDecommission: e.target.value })}
          >
            <option value="">Choose…</option>
            {CONDITION_OPTIONS.map((c) => (
              <option key={c} value={c}>
                {CONDITION_LABELS[c]}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <fieldset className="rounded-md border border-border-token p-3">
        <legend className="px-1 text-sm font-medium text-text">Parts/accessories included</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {PARTS_OPTIONS.map((part) => (
            <label key={part} className="flex items-center gap-1.5 text-sm text-text">
              <input
                type="checkbox"
                checked={form.partsIncluded.includes(part)}
                onChange={() => togglePart(part)}
              />
              {PARTS_LABELS[part]}
            </label>
          ))}
        </div>
        <div className="mt-2">
          <Field label="Other (free text)" optional>
            <input
              className={inputClass}
              value={form.partsIncludedOther}
              onChange={(e) => set({ partsIncludedOther: e.target.value })}
            />
          </Field>
        </div>
      </fieldset>
      <Field label="Sales transaction number" optional>
        <input
          className={inputClass}
          value={form.salesTransactionNumber}
          onChange={(e) => set({ salesTransactionNumber: e.target.value })}
        />
      </Field>
    </>
  );
}

function DisposedFields({ form, set }: { form: FormState; set: (p: Partial<FormState>) => void }) {
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Disposal company">
          <input
            className={inputClass}
            value={form.disposalCompany}
            onChange={(e) => set({ disposalCompany: e.target.value })}
          />
        </Field>
        <Field label="Company contact" optional>
          <input
            className={inputClass}
            value={form.disposalCompanyContact}
            onChange={(e) => set({ disposalCompanyContact: e.target.value })}
          />
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Disposal date">
          <input
            type="date"
            className={inputClass}
            value={form.disposalDate}
            onChange={(e) => set({ disposalDate: e.target.value })}
          />
        </Field>
        <Field label="Disposal cost (USD, 0.00 allowed)">
          <input
            inputMode="decimal"
            placeholder="0.00"
            className={inputClass}
            value={form.disposalCost}
            onChange={(e) => set({ disposalCost: e.target.value })}
          />
        </Field>
        <Field label="Condition at disposal">
          <select
            className={inputClass}
            value={form.conditionAtDecommission}
            onChange={(e) => set({ conditionAtDecommission: e.target.value })}
          >
            <option value="">Choose…</option>
            {CONDITION_OPTIONS.map((c) => (
              <option key={c} value={c}>
                {CONDITION_LABELS[c]}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Field label="Data destruction handling">
        <select
          className={inputClass}
          value={form.dataDestruction}
          onChange={(e) => set({ dataDestruction: e.target.value })}
        >
          <option value="">Choose…</option>
          {Object.entries(DATA_DESTRUCTION_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </Field>
      <label className="flex items-center gap-2 text-sm text-text">
        <input
          type="checkbox"
          checked={form.destructionCertReceived}
          onChange={(e) => set({ destructionCertReceived: e.target.checked })}
        />
        Certificate of destruction received
      </label>
      <Field label="Disposal services invoice number" optional>
        <input
          className={inputClass}
          value={form.disposalInvoiceNumber}
          onChange={(e) => set({ disposalInvoiceNumber: e.target.value })}
        />
      </Field>
    </>
  );
}

function WriteoffFields({ form, set }: { form: FormState; set: (p: Partial<FormState>) => void }) {
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Write-off date">
          <input
            type="date"
            className={inputClass}
            value={form.writeoffDate}
            onChange={(e) => set({ writeoffDate: e.target.value })}
          />
        </Field>
        <Field label="Police / incident report reference" optional>
          <input
            className={inputClass}
            value={form.incidentReportRef}
            onChange={(e) => set({ incidentReportRef: e.target.value })}
          />
        </Field>
      </div>
      <Field label="Circumstances">
        <textarea
          className={inputClass}
          rows={3}
          value={form.writeoffCircumstances}
          onChange={(e) => set({ writeoffCircumstances: e.target.value })}
        />
      </Field>
      <fieldset className="rounded-md border border-border-token p-3">
        <legend className="px-1 text-sm font-medium text-text">
          Remote wipe performed / confirmed? (required — this device carries storage)
        </legend>
        <div className="flex gap-4 text-sm text-text">
          <label className="flex items-center gap-1.5">
            <input
              type="radio"
              name="remoteWipe"
              checked={form.remoteWipePerformed === true}
              onChange={() => set({ remoteWipePerformed: true })}
            />
            Yes
          </label>
          <label className="flex items-center gap-1.5">
            <input
              type="radio"
              name="remoteWipe"
              checked={form.remoteWipePerformed === false}
              onChange={() => set({ remoteWipePerformed: false })}
            />
            No
          </label>
        </div>
      </fieldset>
    </>
  );
}

function MissingList({ type, form }: { type: DecommissionType; form: FormState }) {
  const missing = missingFields(type, form);
  if (missing.length === 0) return null;
  return <p className="text-xs text-text-muted">Still required: {missing.join(', ')}.</p>;
}

function Field({
  label,
  optional = false,
  children,
}: {
  label: string;
  optional?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label className="block space-y-1">
      <span className={labelClass}>
        {label}
        {optional && <span className="font-normal text-text-muted"> (optional)</span>}
      </span>
      {children}
    </label>
  );
}
