import { z } from 'zod';
import { SPEC_SCHEMAS } from './spec-schemas';

/**
 * Asset API request/response contracts (P4-04, FR-100–111, D§5.1/§6.1).
 * Every request schema is `.strict()` (unknown fields rejected, D§4.2);
 * the same schemas feed the generated OpenAPI document (D§6), so the
 * contract tests and the runtime validate from one source of truth.
 */

export const ASSET_CATEGORIES = ['SMARTPHONE', 'TABLET', 'LAPTOP', 'DESKTOP'] as const;
/** Writable statuses. DECOMMISSIONED is deliberately absent: only the
 *  decommission workflow (FR-150/156, P8-01) may set it (FR-105, D§5.4). */
export const WRITABLE_STATUSES = ['IN_STOCK', 'ASSIGNED', 'IN_REPAIR', 'LOST_STOLEN'] as const;
export const ASSET_STATUSES = [...WRITABLE_STATUSES, 'DECOMMISSIONED'] as const;
export const CONDITIONS = ['EXCELLENT', 'GOOD', 'FAIR', 'POOR', 'NON_FUNCTIONAL'] as const;
export const WARRANTY_TYPES = [
  'MANUFACTURER',
  'EXTENDED',
  'APPLECARE',
  'DELL_PROSUPPORT',
  'NONE',
  'OTHER',
] as const;

/** Monetary values travel as decimal strings ("1299.99") end to end —
 *  NUMERIC(12,2) in SQL, never floats anywhere (AGENTS §4 / TEC). */
export const moneySchema = z
  .string()
  .regex(/^\d{1,10}(\.\d{1,2})?$/, 'must be a non-negative amount like 1299.99');

const isoDate = z.iso.date();

/** FR-110: purchase date must not be in the future. */
const purchaseDateSchema = isoDate.refine(
  (d) => d <= new Date().toISOString().slice(0, 10),
  'purchase date must not be in the future',
);

export const purchaseSchema = z
  .object({
    price: moneySchema,
    purchaseDate: purchaseDateSchema,
    vendor: z.string().trim().min(1).max(200),
    poInvoiceNumber: z.string().max(100).nullish(),
    paymentMethod: z.enum(['CORPORATE_CARD', 'PO', 'REIMBURSEMENT', 'OTHER']).nullish(),
    conditionAtPurchase: z.enum(['NEW', 'REFURBISHED', 'OPEN_BOX', 'USED']),
  })
  .strict();

/**
 * Warranty write contract (FR-110/AC-11): a discriminated union makes the
 * `None` rule structural — the NONE branch is `.strict()` *without* date
 * keys, so dates are rejected as unknown fields (absent, not defaulted);
 * every other type requires an end date. Start defaults to the purchase
 * date (FR-110) in the service; end ≥ start is enforced after defaulting.
 */
export const warrantySchema = z.discriminatedUnion('warrantyType', [
  z
    .object({
      warrantyType: z.literal('NONE'),
      providerContact: z.string().max(200).nullish(),
      termsNotes: z.string().max(2000).nullish(),
    })
    .strict(),
  z
    .object({
      warrantyType: z.enum(['MANUFACTURER', 'EXTENDED', 'APPLECARE', 'DELL_PROSUPPORT', 'OTHER']),
      startDate: isoDate.optional(),
      endDate: isoDate,
      providerContact: z.string().max(200).nullish(),
      termsNotes: z.string().max(2000).nullish(),
    })
    .strict(),
]);

const commonCreateFields = {
  category: z.enum(ASSET_CATEGORIES),
  manufacturerId: z.uuid(),
  manufacturerOther: z.string().trim().min(1).max(120).optional(),
  model: z.string().trim().min(1).max(200),
  modelNumber: z.string().max(100).optional(),
  serialNumber: z.string().trim().min(1).max(100),
  physicalAssetTag: z.string().max(100).optional(),
  assignedTo: z.uuid().optional(),
  status: z.enum(WRITABLE_STATUSES).optional(),
  currentCondition: z.enum(CONDITIONS),
  notes: z.string().max(5000).optional(),
  specs: z.record(z.string(), z.unknown()),
  purchase: purchaseSchema,
  warranty: warrantySchema,
};

/** Cross-field rules shared by create and the service-level final state. */
function refineSpecs(
  category: (typeof ASSET_CATEGORIES)[number],
  specs: unknown,
  ctx: z.core.$RefinementCtx,
): void {
  const result = SPEC_SCHEMAS[category].safeParse(specs);
  if (!result.success) {
    for (const issue of result.error.issues) {
      ctx.addIssue({ ...issue, path: ['specs', ...issue.path] });
    }
  }
}

export const createAssetSchema = z
  .object(commonCreateFields)
  .strict()
  .superRefine((body, ctx) => {
    refineSpecs(body.category, body.specs, ctx);
    // FR-105: status/assignment must be born consistent.
    if (body.status === 'IN_STOCK' && body.assignedTo) {
      ctx.addIssue({
        code: 'custom',
        path: ['status'],
        message: 'an asset with an assignee cannot be In Stock (FR-105)',
      });
    }
    if (body.status === 'ASSIGNED' && !body.assignedTo) {
      ctx.addIssue({
        code: 'custom',
        path: ['assignedTo'],
        message: 'Assigned status requires an assignee (FR-105)',
      });
    }
  });

export type CreateAssetBody = z.infer<typeof createAssetSchema>;

export const updateAssetSchema = z
  .object({
    category: z.enum(ASSET_CATEGORIES).optional(),
    manufacturerId: z.uuid().optional(),
    manufacturerOther: z.string().trim().min(1).max(120).nullable().optional(),
    model: z.string().trim().min(1).max(200).optional(),
    modelNumber: z.string().max(100).nullable().optional(),
    serialNumber: z.string().trim().min(1).max(100).optional(),
    physicalAssetTag: z.string().max(100).nullable().optional(),
    assignedTo: z.uuid().nullable().optional(),
    /** Asset-level schedule override (FR-112 #2, P4-09); null clears to
     *  category/global resolution (D§5.5). */
    depreciationScheduleId: z.uuid().nullable().optional(),
    status: z.enum(WRITABLE_STATUSES).optional(),
    currentCondition: z.enum(CONDITIONS).optional(),
    notes: z.string().max(5000).nullable().optional(),
    specs: z.record(z.string(), z.unknown()).optional(),
    /** Partial update of purchase facts. */
    purchase: purchaseSchema.partial().optional(),
    /** Warranty is replaced as a unit — switching to/from `None` changes
     *  which fields may exist at all (FR-110), so no partial patching. */
    warranty: warrantySchema.optional(),
  })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, { message: 'empty patch' })
  .superRefine((patch, ctx) => {
    // A category change re-keys the spec union: specs must be re-submitted
    // and are validated against the new category (D§5.2).
    if (patch.category && patch.specs === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['specs'],
        message: 'changing the category requires re-submitting specs for the new category',
      });
    }
    if (patch.category && patch.specs !== undefined) {
      refineSpecs(patch.category, patch.specs, ctx);
    }
  });

export type UpdateAssetBody = z.infer<typeof updateAssetSchema>;

/** Whitelisted list parameters (D§6.1); unknown params rejected by strict. */
export const SORTABLE = [
  'assetTag',
  'model',
  'category',
  'status',
  'purchaseDate',
  'createdAt',
] as const;
const sortValues = SORTABLE.flatMap((c) => [`${c}:asc`, `${c}:desc`] as const);

export const listAssetsQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
    category: z.enum(ASSET_CATEGORIES).optional(),
    status: z.enum(ASSET_STATUSES).optional(),
    manufacturerId: z.uuid().optional(),
    assignedTo: z.uuid().optional(),
    search: z.string().trim().min(1).max(100).optional(),
    purchasedAfter: isoDate.optional(),
    purchasedBefore: isoDate.optional(),
    sort: z.enum(sortValues as [string, ...string[]]).default('createdAt:desc'),
  })
  .strict();

export type ListAssetsQuery = z.infer<typeof listAssetsQuerySchema>;

// ---------------------------------------------------------------------------
// Response contracts — used by contract tests and the OpenAPI document.
// ---------------------------------------------------------------------------

const manufacturerRefSchema = z.object({ id: z.uuid(), name: z.string() });
const assigneeRefSchema = z
  .object({ id: z.uuid(), fullName: z.string(), primaryEmail: z.string() })
  .nullable();

export const assetListItemSchema = z
  .object({
    id: z.uuid(),
    assetTag: z.string().regex(/^AST-\d{6,}$/),
    category: z.enum(ASSET_CATEGORIES),
    manufacturer: manufacturerRefSchema,
    manufacturerOther: z.string().nullable(),
    model: z.string(),
    serialNumber: z.string(),
    status: z.enum(ASSET_STATUSES),
    currentCondition: z.enum(CONDITIONS),
    assignedTo: assigneeRefSchema,
    purchaseDate: isoDate.nullable(),
    price: z.string().nullable(),
    warrantyType: z.enum(WARRANTY_TYPES).nullable(),
    warrantyEndDate: isoDate.nullable(),
    /** Purchase date + global lifecycle months (DEC-07) — drives the
     *  D§11.5 lifecycle badge on the list without a per-row detail call. */
    lifecycleEndDate: isoDate.nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .strict();

export const assetListResponseSchema = z
  .object({
    items: z.array(assetListItemSchema),
    page: z.number().int(),
    pageSize: z.number().int(),
    totalItems: z.number().int(),
  })
  .strict();

export const assetDetailSchema = z
  .object({
    id: z.uuid(),
    assetTag: z.string().regex(/^AST-\d{6,}$/),
    category: z.enum(ASSET_CATEGORIES),
    manufacturer: manufacturerRefSchema,
    manufacturerOther: z.string().nullable(),
    model: z.string(),
    modelNumber: z.string().nullable(),
    serialNumber: z.string(),
    physicalAssetTag: z.string().nullable(),
    status: z.enum(ASSET_STATUSES),
    currentCondition: z.enum(CONDITIONS),
    notes: z.string().nullable(),
    specs: z.record(z.string(), z.unknown()),
    assignedTo: assigneeRefSchema,
    purchase: z
      .object({
        price: z.string(),
        purchaseDate: isoDate,
        vendor: z.string(),
        poInvoiceNumber: z.string().nullable(),
        paymentMethod: z.string().nullable(),
        conditionAtPurchase: z.string(),
      })
      .nullable(),
    warranty: z
      .object({
        warrantyType: z.enum(WARRANTY_TYPES),
        startDate: isoDate.nullable(),
        endDate: isoDate.nullable(),
        providerContact: z.string().nullable(),
        termsNotes: z.string().nullable(),
      })
      .nullable(),
    depreciationScheduleId: z.uuid().nullable(),
    /** Query-time computed values (FR-111, D§5.3/5.5) — never stored. */
    computed: z
      .object({
        monthsElapsed: z.number().int().nullable(),
        lifecycleEndDate: isoDate.nullable(),
        currentValue: z.string().nullable(),
        schedule: z
          .object({
            name: z.string(),
            source: z.enum(['ASSET', 'CATEGORY', 'GLOBAL']),
            lifeMonths: z.number().int(),
          })
          .strict(),
      })
      .strict(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .strict();

export type AssetDetail = z.infer<typeof assetDetailSchema>;
export type AssetListResponse = z.infer<typeof assetListResponseSchema>;
