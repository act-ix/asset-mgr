import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useBlocker, useNavigate, useParams } from 'react-router';
import { ApiError } from '@/lib/api';
import { messageForProblem } from '@/lib/error-catalog';
import { cn } from '@/lib/utils';
import { createAsset, fetchAssetDetail, fetchManufacturers, updateAsset } from './assets-api';
import { AttachmentsPanel } from './attachments-panel';
import {
  SPEC_FIELDS,
  specsPayload,
  specsToFormValues,
  validateSpecs,
  type SpecFormValues,
} from './spec-fields';
import { ASSET_CATEGORIES, type AssetCategory, type AssetDetail } from './types';

const MONEY = /^\d{1,10}(\.\d{1,2})?$/;

const CATEGORY_LABELS: Record<AssetCategory, string> = {
  SMARTPHONE: 'Smartphone',
  TABLET: 'Tablet',
  LAPTOP: 'Laptop',
  DESKTOP: 'Desktop',
};

const CONDITIONS = ['EXCELLENT', 'GOOD', 'FAIR', 'POOR', 'NON_FUNCTIONAL'] as const;
const PURCHASE_CONDITIONS = ['NEW', 'REFURBISHED', 'OPEN_BOX', 'USED'] as const;
const PAYMENT_METHODS = ['CORPORATE_CARD', 'PO', 'REIMBURSEMENT', 'OTHER'] as const;
const WARRANTY_TYPES = [
  'MANUFACTURER',
  'EXTENDED',
  'APPLECARE',
  'DELL_PROSUPPORT',
  'NONE',
  'OTHER',
] as const;

const STEPS = ['Details', 'Specs', 'Purchase & Warranty', 'Attachments'] as const;

interface DetailsState {
  category: AssetCategory;
  manufacturerId: string;
  manufacturerOther: string;
  model: string;
  modelNumber: string;
  serialNumber: string;
  physicalAssetTag: string;
  currentCondition: string;
  notes: string;
}

interface PurchaseState {
  price: string;
  purchaseDate: string;
  vendor: string;
  poInvoiceNumber: string;
  paymentMethod: string;
  conditionAtPurchase: string;
}

interface WarrantyState {
  warrantyType: string;
  startDate: string;
  endDate: string;
  providerContact: string;
  termsNotes: string;
}

const EMPTY_DETAILS: DetailsState = {
  category: 'LAPTOP',
  manufacturerId: '',
  manufacturerOther: '',
  model: '',
  modelNumber: '',
  serialNumber: '',
  physicalAssetTag: '',
  currentCondition: 'GOOD',
  notes: '',
};

const EMPTY_PURCHASE: PurchaseState = {
  price: '',
  purchaseDate: '',
  vendor: '',
  poInvoiceNumber: '',
  paymentMethod: '',
  conditionAtPurchase: 'NEW',
};

const EMPTY_WARRANTY: WarrantyState = {
  warrantyType: 'MANUFACTURER',
  startDate: '',
  endDate: '',
  providerContact: '',
  termsNotes: '',
};

type FieldErrors = Record<string, string>;

const inputClass =
  'w-full rounded-md border border-border-token bg-surface px-2 py-1.5 text-sm text-text';
const errorClass = 'text-xs text-red-700 dark:text-red-300';

/** Label-wrapped field with the error message *outside* the label so it
 *  never joins the control's accessible name. */
function Field({
  label,
  error,
  wide,
  children,
}: {
  label: ReactNode;
  error?: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={cn('text-xs font-medium text-text-muted', wide && 'sm:col-span-2')}>
      <label className="flex flex-col gap-1">
        {label}
        {children}
      </label>
      {error && <span className={errorClass}>{error}</span>}
    </div>
  );
}

/**
 * Asset create/edit form (P4-07, FR-104, NFR-212, D§11.2): multi-step
 * Details → Specs → Purchase & Warranty → Attachments (upload panel in
 * edit mode — P5-05). Spec fields are category-driven; switching category keeps
 * shared input (values live in one record, projected per category on
 * submit). Failed mutations preserve every field (NFR-215); leaving with
 * unsaved changes warns first.
 */
export function AssetFormPage() {
  const { id } = useParams();
  const isEdit = Boolean(id);
  const existing = useQuery({
    queryKey: ['asset', id],
    queryFn: () => fetchAssetDetail(id!),
    enabled: isEdit,
  });

  if (isEdit && !existing.data) {
    return (
      <p className="text-sm text-text-muted">
        {existing.isError ? 'Failed to load asset.' : 'Loading…'}
      </p>
    );
  }
  // The inner form initializes its state from the loaded record, so it must
  // not mount until the record exists (keyed by id for cache refreshes).
  return <AssetForm key={id ?? 'new'} id={id} initial={isEdit ? existing.data : undefined} />;
}

function AssetForm({ id, initial }: { id?: string; initial?: AssetDetail }) {
  const isEdit = Boolean(id);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [step, setStep] = useState(0);
  const [details, setDetails] = useState<DetailsState>(() =>
    initial
      ? {
          category: initial.category,
          manufacturerId: initial.manufacturer.id,
          manufacturerOther: initial.manufacturerOther ?? '',
          model: initial.model,
          modelNumber: initial.modelNumber ?? '',
          serialNumber: initial.serialNumber,
          physicalAssetTag: initial.physicalAssetTag ?? '',
          currentCondition: initial.currentCondition,
          notes: initial.notes ?? '',
        }
      : EMPTY_DETAILS,
  );
  const [specValues, setSpecValues] = useState<SpecFormValues>(() =>
    initial ? specsToFormValues(initial.specs) : {},
  );
  const [purchase, setPurchase] = useState<PurchaseState>(() =>
    initial?.purchase
      ? {
          price: initial.purchase.price,
          purchaseDate: initial.purchase.purchaseDate,
          vendor: initial.purchase.vendor,
          poInvoiceNumber: initial.purchase.poInvoiceNumber ?? '',
          paymentMethod: initial.purchase.paymentMethod ?? '',
          conditionAtPurchase: initial.purchase.conditionAtPurchase,
        }
      : EMPTY_PURCHASE,
  );
  const [warranty, setWarranty] = useState<WarrantyState>(() =>
    initial?.warranty
      ? {
          warrantyType: initial.warranty.warrantyType,
          startDate: initial.warranty.startDate ?? '',
          endDate: initial.warranty.endDate ?? '',
          providerContact: initial.warranty.providerContact ?? '',
          termsNotes: initial.warranty.termsNotes ?? '',
        }
      : EMPTY_WARRANTY,
  );
  const [errors, setErrors] = useState<FieldErrors>({});
  const [dirty, setDirty] = useState(false);

  const manufacturers = useQuery({ queryKey: ['manufacturers'], queryFn: fetchManufacturers });

  const clearError = (field: string): void =>
    setErrors((prev) => {
      if (!(field in prev)) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });

  // Unsaved-changes warning (P4-07 AC): in-app navigation is blocked with a
  // confirm dialog; tab close gets the native beforeunload prompt. The ref
  // flips on save before navigate() runs, ahead of the dirty re-render.
  const savedRef = useRef(false);
  const blocker = useBlocker(() => dirty && !savedRef.current);
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent): void => e.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  const mutation = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      isEdit ? updateAsset(id!, body) : createAsset(body),
    onSuccess: (asset) => {
      savedRef.current = true;
      setDirty(false);
      void queryClient.invalidateQueries({ queryKey: ['assets'] });
      void queryClient.invalidateQueries({ queryKey: ['asset', asset.id] });
      // Detail page lands with P4-08; until then return to the list.
      void navigate('/assets');
    },
    onError: (err) => {
      if (err instanceof ApiError && err.problem.errors) {
        const fieldErrors: FieldErrors = {};
        for (const fieldError of err.problem.errors) {
          fieldErrors[fieldError.field] = fieldError.message;
        }
        setErrors(fieldErrors);
        // Jump to the earliest step containing a server-reported error.
        const fields = Object.keys(fieldErrors);
        if (fields.some((f) => f.startsWith('specs'))) setStep(1);
        else if (fields.some((f) => f.startsWith('purchase') || f.startsWith('warranty')))
          setStep(2);
        else setStep(0);
      }
    },
  });

  const manufacturerOptions = useMemo(
    () => (manufacturers.data ?? []).filter((m) => m.categories.includes(details.category)),
    [manufacturers.data, details.category],
  );
  const selectedManufacturer = manufacturerOptions.find((m) => m.id === details.manufacturerId);
  const isOther = selectedManufacturer?.name === 'Other';

  const touch = (): void => setDirty(true);

  const setDetail = <K extends keyof DetailsState>(key: K, value: DetailsState[K]): void => {
    touch();
    clearError(key);
    setDetails((d) => {
      const next = { ...d, [key]: value };
      // A category change may invalidate the manufacturer (FR-102 tags).
      if (key === 'category' && d.manufacturerId) {
        const stillValid = (manufacturers.data ?? []).some(
          (m) => m.id === d.manufacturerId && m.categories.includes(value as AssetCategory),
        );
        if (!stillValid) next.manufacturerId = '';
      }
      return next;
    });
  };

  const setPurchaseField = <K extends keyof PurchaseState>(
    key: K,
    value: PurchaseState[K],
  ): void => {
    touch();
    clearError(`purchase.${key}`);
    setPurchase((p) => ({ ...p, [key]: value }));
  };

  const setWarrantyField = <K extends keyof WarrantyState>(
    key: K,
    value: WarrantyState[K],
  ): void => {
    touch();
    clearError(`warranty.${key}`);
    setWarranty((w) => ({ ...w, [key]: value }));
  };

  const validateStep = (target: number): boolean => {
    const stepErrors: FieldErrors = {};
    if (target === 0) {
      if (!details.manufacturerId) stepErrors.manufacturerId = 'Manufacturer is required';
      if (isOther && !details.manufacturerOther.trim())
        stepErrors.manufacturerOther = 'Manufacturer name is required for Other';
      if (!details.model.trim()) stepErrors.model = 'Model is required';
      if (!details.serialNumber.trim()) stepErrors.serialNumber = 'Serial number is required';
    }
    if (target === 1) {
      Object.assign(
        stepErrors,
        Object.fromEntries(
          Object.entries(validateSpecs(details.category, specValues)).map(([k, v]) => [
            `specs.${k}`,
            v,
          ]),
        ),
      );
    }
    if (target === 2) {
      if (!MONEY.test(purchase.price))
        stepErrors['purchase.price'] = 'Enter an amount like 1299.99';
      if (!purchase.purchaseDate) stepErrors['purchase.purchaseDate'] = 'Purchase date is required';
      else if (purchase.purchaseDate > new Date().toISOString().slice(0, 10))
        stepErrors['purchase.purchaseDate'] = 'Purchase date must not be in the future';
      if (!purchase.vendor.trim()) stepErrors['purchase.vendor'] = 'Vendor is required';
      if (warranty.warrantyType !== 'NONE') {
        if (!warranty.endDate) stepErrors['warranty.endDate'] = 'End date is required';
        else if (warranty.startDate && warranty.endDate < warranty.startDate)
          stepErrors['warranty.endDate'] = 'End date must be on or after the start date';
      }
    }
    setErrors(stepErrors);
    return Object.keys(stepErrors).length === 0;
  };

  const next = (): void => {
    if (validateStep(step)) setStep((s) => Math.min(s + 1, STEPS.length - 1));
  };

  const submit = (): void => {
    for (const s of [0, 1, 2]) {
      if (!validateStep(s)) {
        setStep(s);
        return;
      }
    }
    const warrantyPayload: Record<string, unknown> =
      warranty.warrantyType === 'NONE'
        ? {
            // FR-110/AC-11: dates are structurally absent for None.
            warrantyType: 'NONE',
            providerContact: warranty.providerContact.trim() || null,
            termsNotes: warranty.termsNotes.trim() || null,
          }
        : {
            warrantyType: warranty.warrantyType,
            ...(warranty.startDate ? { startDate: warranty.startDate } : {}),
            endDate: warranty.endDate,
            providerContact: warranty.providerContact.trim() || null,
            termsNotes: warranty.termsNotes.trim() || null,
          };
    const body: Record<string, unknown> = {
      category: details.category,
      manufacturerId: details.manufacturerId,
      ...(isOther && details.manufacturerOther.trim()
        ? { manufacturerOther: details.manufacturerOther.trim() }
        : {}),
      model: details.model.trim(),
      serialNumber: details.serialNumber.trim(),
      currentCondition: details.currentCondition,
      specs: specsPayload(details.category, specValues),
      purchase: {
        price: purchase.price,
        purchaseDate: purchase.purchaseDate,
        vendor: purchase.vendor.trim(),
        poInvoiceNumber: purchase.poInvoiceNumber.trim() || null,
        paymentMethod: purchase.paymentMethod || null,
        conditionAtPurchase: purchase.conditionAtPurchase,
      },
      warranty: warrantyPayload,
    };
    if (isEdit) {
      body.modelNumber = details.modelNumber.trim() || null;
      body.physicalAssetTag = details.physicalAssetTag.trim() || null;
      body.notes = details.notes.trim() || null;
    } else {
      if (details.modelNumber.trim()) body.modelNumber = details.modelNumber.trim();
      if (details.physicalAssetTag.trim()) body.physicalAssetTag = details.physicalAssetTag.trim();
      if (details.notes.trim()) body.notes = details.notes.trim();
    }
    mutation.mutate(body);
  };

  const error = (field: string): string | undefined => errors[field];

  return (
    <section className="mx-auto max-w-3xl space-y-6">
      <h1 className="text-2xl font-semibold text-text">
        {isEdit ? `Edit ${initial?.assetTag ?? 'asset'}` : 'Add asset'}
      </h1>

      <ol aria-label="Form steps" className="flex gap-2 text-sm">
        {STEPS.map((label, index) => (
          <li key={label}>
            <button
              type="button"
              aria-current={step === index ? 'step' : undefined}
              onClick={() => index < step && setStep(index)}
              className={cn(
                'rounded-full px-3 py-1',
                step === index
                  ? 'bg-primary text-white dark:text-slate-900'
                  : 'bg-surface-raised text-text', // muted-on-raised misses AA in light (NFR-211)
              )}
            >
              {index + 1}. {label}
            </button>
          </li>
        ))}
      </ol>

      {mutation.isError && (
        <p
          role="alert"
          className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800"
        >
          {mutation.error instanceof ApiError
            ? messageForProblem(mutation.error.problem)
            : 'Saving failed. Please try again.'}
        </p>
      )}

      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (step < STEPS.length - 1) next();
          else submit();
        }}
        className="space-y-4 rounded-lg border border-border-token bg-surface p-4"
      >
        {step === 0 && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Category">
              <select
                value={details.category}
                onChange={(e) => setDetail('category', e.target.value as AssetCategory)}
                className={inputClass}
              >
                {ASSET_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {CATEGORY_LABELS[c]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Manufacturer" error={error('manufacturerId')}>
              <select
                value={details.manufacturerId}
                onChange={(e) => setDetail('manufacturerId', e.target.value)}
                className={inputClass}
              >
                <option value="">Select…</option>
                {manufacturerOptions.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </Field>
            {isOther && (
              <Field label="Manufacturer name" error={error('manufacturerOther')}>
                <input
                  type="text"
                  value={details.manufacturerOther}
                  onChange={(e) => setDetail('manufacturerOther', e.target.value)}
                  className={inputClass}
                />
              </Field>
            )}
            <Field label="Model" error={error('model')}>
              <input
                type="text"
                value={details.model}
                onChange={(e) => setDetail('model', e.target.value)}
                className={inputClass}
              />
            </Field>
            <Field label="Model number">
              <input
                type="text"
                value={details.modelNumber}
                onChange={(e) => setDetail('modelNumber', e.target.value)}
                className={inputClass}
              />
            </Field>
            <Field label="Serial number" error={error('serialNumber')}>
              <input
                type="text"
                value={details.serialNumber}
                onChange={(e) => setDetail('serialNumber', e.target.value)}
                className={inputClass}
              />
            </Field>
            <Field label="Physical asset tag">
              <input
                type="text"
                value={details.physicalAssetTag}
                onChange={(e) => setDetail('physicalAssetTag', e.target.value)}
                className={inputClass}
              />
            </Field>
            <Field label="Current condition">
              <select
                value={details.currentCondition}
                onChange={(e) => setDetail('currentCondition', e.target.value)}
                className={inputClass}
              >
                {CONDITIONS.map((c) => (
                  <option key={c} value={c}>
                    {c.replace('_', ' ').toLowerCase()}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Notes" wide>
              <textarea
                value={details.notes}
                onChange={(e) => setDetail('notes', e.target.value)}
                rows={3}
                className={inputClass}
              />
            </Field>
          </div>
        )}

        {step === 1 && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {SPEC_FIELDS[details.category].map((field) => {
              const value = specValues[field.name];
              const onChange = (v: string | boolean): void => {
                touch();
                clearError(`specs.${field.name}`);
                setSpecValues((s) => ({ ...s, [field.name]: v }));
              };
              return (
                <Field
                  key={field.name}
                  label={field.required ? `${field.label} *` : field.label}
                  error={error(`specs.${field.name}`)}
                >
                  {field.input === 'select' ? (
                    <select
                      value={typeof value === 'string' ? value : ''}
                      onChange={(e) => onChange(e.target.value)}
                      className={inputClass}
                    >
                      <option value="">—</option>
                      {field.options?.map((o) => (
                        <option key={o} value={o}>
                          {o}
                        </option>
                      ))}
                    </select>
                  ) : field.input === 'boolean' ? (
                    <input
                      type="checkbox"
                      checked={value === true}
                      onChange={(e) => onChange(e.target.checked)}
                      className="h-4 w-4 self-start"
                    />
                  ) : (
                    <input
                      type={field.input === 'number' ? 'number' : 'text'}
                      value={typeof value === 'string' ? value : ''}
                      onChange={(e) => onChange(e.target.value)}
                      className={inputClass}
                    />
                  )}
                </Field>
              );
            })}
          </div>
        )}

        {step === 2 && (
          <div className="space-y-6">
            <fieldset className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <legend className="mb-2 text-sm font-semibold text-text">Purchase</legend>
              <Field label="Price (USD)" error={error('purchase.price')}>
                <input
                  type="text"
                  inputMode="decimal"
                  value={purchase.price}
                  onChange={(e) => setPurchaseField('price', e.target.value)}
                  className={inputClass}
                />
              </Field>
              <Field label="Purchase date" error={error('purchase.purchaseDate')}>
                <input
                  type="date"
                  value={purchase.purchaseDate}
                  onChange={(e) => setPurchaseField('purchaseDate', e.target.value)}
                  className={inputClass}
                />
              </Field>
              <Field label="Vendor" error={error('purchase.vendor')}>
                <input
                  type="text"
                  value={purchase.vendor}
                  onChange={(e) => setPurchaseField('vendor', e.target.value)}
                  className={inputClass}
                />
              </Field>
              <Field label="PO / invoice number">
                <input
                  type="text"
                  value={purchase.poInvoiceNumber}
                  onChange={(e) => setPurchaseField('poInvoiceNumber', e.target.value)}
                  className={inputClass}
                />
              </Field>
              <Field label="Payment method">
                <select
                  value={purchase.paymentMethod}
                  onChange={(e) => setPurchaseField('paymentMethod', e.target.value)}
                  className={inputClass}
                >
                  <option value="">—</option>
                  {PAYMENT_METHODS.map((m) => (
                    <option key={m} value={m}>
                      {m.replace('_', ' ').toLowerCase()}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Condition at purchase">
                <select
                  value={purchase.conditionAtPurchase}
                  onChange={(e) => setPurchaseField('conditionAtPurchase', e.target.value)}
                  className={inputClass}
                >
                  {PURCHASE_CONDITIONS.map((c) => (
                    <option key={c} value={c}>
                      {c.replace('_', ' ').toLowerCase()}
                    </option>
                  ))}
                </select>
              </Field>
            </fieldset>

            <fieldset className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <legend className="mb-2 text-sm font-semibold text-text">Warranty</legend>
              <Field label="Warranty type">
                <select
                  value={warranty.warrantyType}
                  onChange={(e) => {
                    clearError('warranty.endDate');
                    setWarrantyField('warrantyType', e.target.value);
                  }}
                  className={inputClass}
                >
                  {WARRANTY_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t === 'NONE' ? 'None' : t.replace('_', ' ')}
                    </option>
                  ))}
                </select>
              </Field>
              {warranty.warrantyType !== 'NONE' && (
                <>
                  <Field label="Start date (defaults to purchase date)">
                    <input
                      type="date"
                      value={warranty.startDate}
                      onChange={(e) => setWarrantyField('startDate', e.target.value)}
                      className={inputClass}
                    />
                  </Field>
                  <Field label="End date" error={error('warranty.endDate')}>
                    <input
                      type="date"
                      value={warranty.endDate}
                      onChange={(e) => setWarrantyField('endDate', e.target.value)}
                      className={inputClass}
                    />
                  </Field>
                </>
              )}
              <Field label="Provider contact">
                <input
                  type="text"
                  value={warranty.providerContact}
                  onChange={(e) => setWarrantyField('providerContact', e.target.value)}
                  className={inputClass}
                />
              </Field>
              <Field label="Terms notes" wide>
                <textarea
                  value={warranty.termsNotes}
                  onChange={(e) => setWarrantyField('termsNotes', e.target.value)}
                  rows={2}
                  className={inputClass}
                />
              </Field>
            </fieldset>
          </div>
        )}

        {step === 3 &&
          (isEdit ? (
            // Uploads attach to the persisted record immediately (P5-05) —
            // they are not part of the form submit.
            <AttachmentsPanel assetId={id!} canEdit />
          ) : (
            <p className="rounded-md border border-dashed border-border-token p-6 text-center text-sm text-text-muted">
              Attachments (photos, receipts, documents) can be added once the asset exists. Save the
              asset now and add files from its detail page.
            </p>
          ))}

        <div className="flex items-center justify-between border-t border-border-token pt-4">
          <button
            type="button"
            onClick={() => setStep((s) => Math.max(0, s - 1))}
            disabled={step === 0}
            className="rounded-md border border-border-token px-4 py-2 text-sm text-text hover:bg-surface-raised disabled:opacity-40"
          >
            Back
          </button>
          {step < STEPS.length - 1 ? (
            <button
              type="submit"
              className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-white dark:text-slate-900"
            >
              Next
            </button>
          ) : (
            <button
              type="submit"
              disabled={mutation.isPending}
              className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-white disabled:opacity-40 dark:text-slate-900"
            >
              {mutation.isPending ? 'Saving…' : isEdit ? 'Save changes' : 'Create asset'}
            </button>
          )}
        </div>
      </form>

      {blocker.state === 'blocked' && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="unsaved-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60"
        >
          <div className="w-full max-w-sm rounded-lg bg-surface p-6 shadow-xl">
            <h2 id="unsaved-title" className="text-lg font-semibold text-text">
              Discard unsaved changes?
            </h2>
            <p className="mt-2 text-sm text-text-muted">
              You have unsaved changes on this form. Leaving now will discard them.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => blocker.reset()}
                className="rounded-md border border-border-token px-4 py-2 text-sm text-text"
              >
                Keep editing
              </button>
              <button
                type="button"
                onClick={() => blocker.proceed()}
                className="rounded-md bg-red-600 px-4 py-2 text-sm font-medium text-white"
              >
                Discard
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
