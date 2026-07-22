import { z } from 'zod';
import { ASSET_CATEGORIES, ASSET_STATUSES, moneySchema } from '../assets/asset-dtos';

/**
 * Report API contracts (P7-03, FR-135, D§6.2). Each report gets its own
 * `.strict()` query schema — the D§6.1 whitelist rule: unknown params are
 * rejected per endpoint, and sort values are enums, never raw columns.
 * Every report accepts `format=csv` for the streaming export. Monetary
 * values are 2-dp decimal strings throughout (AGENTS §4).
 */

const isoDate = z.iso.date();
const money = z.string().regex(/^-?\d+\.\d{2}$/);
const format = z.enum(['json', 'csv']).default('json');

/** Filters shared by the asset-backed reports (FR-135 preamble). */
const assetFilterFields = {
  category: z.enum(ASSET_CATEGORIES).optional(),
  manufacturerId: z.uuid().optional(),
  assignedTo: z.uuid().optional(),
  purchasedAfter: isoDate.optional(),
  purchasedBefore: isoDate.optional(),
  priceMin: moneySchema.optional(),
  priceMax: moneySchema.optional(),
  format,
};

const sortEnum = <const T extends readonly string[]>(
  columns: T,
  dflt: string,
): z.ZodDefault<z.ZodEnum<Record<string, string>>> => {
  const values = columns.flatMap((c) => [`${c}:asc`, `${c}:desc`]);
  return z.enum(values as [string, ...string[]]).default(dflt);
};

// --- 1. Inventory (FR-135 #1: all fields, current status) -----------------

export const inventoryReportQuerySchema = z
  .object({
    ...assetFilterFields,
    status: z.enum(ASSET_STATUSES).optional(), // inventory may include decommissioned
    sort: sortEnum(
      ['assetTag', 'category', 'model', 'status', 'purchaseDate', 'price'],
      'assetTag:asc',
    ),
  })
  .strict();
export type InventoryReportQuery = z.infer<typeof inventoryReportQuerySchema>;

// --- 2. Value (FR-135 #2) --------------------------------------------------

export const valueReportQuerySchema = z
  .object({
    ...assetFilterFields,
    sort: sortEnum(['assetTag', 'category', 'price', 'currentValue'], 'assetTag:asc'),
  })
  .strict();
export type ValueReportQuery = z.infer<typeof valueReportQuerySchema>;

// --- 3. Average age (FR-135 #3) --------------------------------------------

export const ageReportQuerySchema = z.object({ format }).strict();
export type AgeReportQuery = z.infer<typeof ageReportQuerySchema>;

// --- 4. Depreciation schedule (FR-135 #4, FR-112, AC-14) --------------------

export const depreciationReportQuerySchema = z
  .object({
    ...assetFilterFields,
    sort: sortEnum(['assetTag', 'category', 'scheduleName', 'price'], 'assetTag:asc'),
  })
  .strict();
export type DepreciationReportQuery = z.infer<typeof depreciationReportQuerySchema>;

// --- 5. Warranty status (FR-135 #5) -----------------------------------------

export const warrantyReportQuerySchema = z
  .object({
    ...assetFilterFields,
    sort: sortEnum(['assetTag', 'category', 'warrantyEnd'], 'warrantyEnd:asc'),
  })
  .strict();
export type WarrantyReportQuery = z.infer<typeof warrantyReportQuerySchema>;

// --- 6. Lifecycle (FR-135 #6, FR-140) ----------------------------------------

export const lifecycleReportQuerySchema = z
  .object({
    ...assetFilterFields,
    /** "Approaching" window: lifecycle end within N days (default 90). */
    withinDays: z.coerce.number().int().min(1).max(365).default(90),
    sort: sortEnum(['assetTag', 'category', 'lifecycleEnd'], 'lifecycleEnd:asc'),
  })
  .strict();
export type LifecycleReportQuery = z.infer<typeof lifecycleReportQuerySchema>;

// --- 7. Assignment (FR-135 #7) ------------------------------------------------

export const assignmentReportQuerySchema = z
  .object({
    ...assetFilterFields,
    sort: sortEnum(['assigneeName', 'assetTag', 'category'], 'assigneeName:asc'),
  })
  .strict();
export type AssignmentReportQuery = z.infer<typeof assignmentReportQuerySchema>;

// --- 8. Decommission (FR-135 #8, FR-155/156, NFR-207) -------------------------

export const decommissionReportQuerySchema = z
  .object({
    category: z.enum(ASSET_CATEGORIES).optional(),
    decommissionType: z.enum(['SOLD', 'DISPOSED', 'WRITTEN_OFF']).optional(),
    decommissionedAfter: isoDate.optional(),
    decommissionedBefore: isoDate.optional(),
    format,
    sort: sortEnum(['assetTag', 'decommissionDate', 'decommissionType'], 'decommissionDate:desc'),
  })
  .strict();
export type DecommissionReportQuery = z.infer<typeof decommissionReportQuerySchema>;

// ---------------------------------------------------------------------------
// Response contracts (JSON shape; the CSV export flattens the same rows).
// ---------------------------------------------------------------------------

export const inventoryReportRowSchema = z
  .object({
    id: z.uuid(),
    assetTag: z.string(),
    category: z.enum(ASSET_CATEGORIES),
    manufacturer: z.string(),
    model: z.string(),
    modelNumber: z.string().nullable(),
    serialNumber: z.string(),
    physicalAssetTag: z.string().nullable(),
    status: z.enum(ASSET_STATUSES),
    currentCondition: z.string(),
    assigneeName: z.string().nullable(),
    assigneeEmail: z.string().nullable(),
    purchaseDate: isoDate.nullable(),
    price: money.nullable(),
    vendor: z.string().nullable(),
    warrantyType: z.string().nullable(),
    warrantyEnd: isoDate.nullable(),
    lifecycleEnd: isoDate.nullable(),
    currentValue: money.nullable(),
    specs: z.record(z.string(), z.unknown()),
  })
  .strict();

export const inventoryReportSchema = z
  .object({ rows: z.array(inventoryReportRowSchema), total: z.number().int() })
  .strict();
export type InventoryReport = z.infer<typeof inventoryReportSchema>;

const categoryValueSubtotalSchema = z
  .object({
    category: z.enum(ASSET_CATEGORIES),
    count: z.number().int(),
    originalValue: money,
    currentValue: money,
  })
  .strict();

export const valueReportSchema = z
  .object({
    rows: z.array(
      z
        .object({
          id: z.uuid(),
          assetTag: z.string(),
          category: z.enum(ASSET_CATEGORIES),
          model: z.string(),
          purchaseDate: isoDate.nullable(),
          price: money.nullable(),
          currentValue: money.nullable(),
        })
        .strict(),
    ),
    categoryTotals: z.array(categoryValueSubtotalSchema),
    grandTotal: z
      .object({ count: z.number().int(), originalValue: money, currentValue: money })
      .strict(),
  })
  .strict();
export type ValueReport = z.infer<typeof valueReportSchema>;

export const ageReportSchema = z
  .object({
    rows: z.array(
      z
        .object({
          category: z.enum(ASSET_CATEGORIES),
          count: z.number().int(),
          averageAgeMonths: z.string(), // 1-dp decimal string
        })
        .strict(),
    ),
    overall: z.object({ count: z.number().int(), averageAgeMonths: z.string() }).strict(),
  })
  .strict();
export type AgeReport = z.infer<typeof ageReportSchema>;

/** FR-135 #4 fixed projection horizons, months from the report run date. */
export const HORIZONS = [3, 6, 12, 18, 24, 36] as const;

const horizonValuesSchema = z
  .object({
    h3: money,
    h6: money,
    h12: money,
    h18: money,
    h24: money,
    h36: money,
  })
  .strict();

export const depreciationReportSchema = z
  .object({
    runDate: isoDate,
    rows: z.array(
      z
        .object({
          id: z.uuid(),
          assetTag: z.string(),
          category: z.enum(ASSET_CATEGORIES),
          model: z.string(),
          purchaseDate: isoDate,
          price: money,
          scheduleName: z.string(),
          scheduleSource: z.enum(['ASSET', 'CATEGORY', 'GLOBAL']),
          lifeMonths: z.number().int(),
          residualValue: money,
          currentValue: money,
          projected: horizonValuesSchema,
        })
        .strict(),
    ),
    categoryTotals: z.array(
      z
        .object({
          category: z.enum(ASSET_CATEGORIES),
          count: z.number().int(),
          currentValue: money,
          projected: horizonValuesSchema,
        })
        .strict(),
    ),
    grandTotal: z
      .object({ count: z.number().int(), currentValue: money, projected: horizonValuesSchema })
      .strict(),
  })
  .strict();
export type DepreciationReport = z.infer<typeof depreciationReportSchema>;

/** Per-asset monthly depreciation table (FR-135 #4). */
export const depreciationScheduleTableSchema = z
  .object({
    assetId: z.uuid(),
    assetTag: z.string(),
    scheduleName: z.string(),
    scheduleSource: z.enum(['ASSET', 'CATEGORY', 'GLOBAL']),
    lifeMonths: z.number().int(),
    residualValue: money,
    rows: z.array(z.object({ month: z.number().int(), date: isoDate, value: money }).strict()),
  })
  .strict();
export type DepreciationScheduleTable = z.infer<typeof depreciationScheduleTableSchema>;

export const WARRANTY_BUCKETS = ['EXPIRED', 'D30', 'D60', 'D90', 'D180', 'LATER'] as const;

export const warrantyReportSchema = z
  .object({
    rows: z.array(
      z
        .object({
          id: z.uuid(),
          assetTag: z.string(),
          category: z.enum(ASSET_CATEGORIES),
          model: z.string(),
          warrantyType: z.string(),
          warrantyEnd: isoDate,
          bucket: z.enum(WARRANTY_BUCKETS),
        })
        .strict(),
    ),
    /** FR-135 #5: `None`-type assets listed separately as "no warranty". */
    noWarranty: z.array(
      z
        .object({
          id: z.uuid(),
          assetTag: z.string(),
          category: z.enum(ASSET_CATEGORIES),
          model: z.string(),
        })
        .strict(),
    ),
  })
  .strict();
export type WarrantyReport = z.infer<typeof warrantyReportSchema>;

export const lifecycleReportSchema = z
  .object({
    rows: z.array(
      z
        .object({
          id: z.uuid(),
          assetTag: z.string(),
          category: z.enum(ASSET_CATEGORIES),
          model: z.string(),
          purchaseDate: isoDate,
          lifecycleEnd: isoDate,
          monthsRemaining: z.number().int(), // negative = past completion
          past: z.boolean(),
        })
        .strict(),
    ),
  })
  .strict();
export type LifecycleReport = z.infer<typeof lifecycleReportSchema>;

export const assignmentReportSchema = z
  .object({
    rows: z.array(
      z
        .object({
          id: z.uuid(),
          assetTag: z.string(),
          category: z.enum(ASSET_CATEGORIES),
          model: z.string(),
          status: z.enum(ASSET_STATUSES),
          assigneeId: z.uuid(),
          assigneeName: z.string(),
          assigneeEmail: z.string(),
        })
        .strict(),
    ),
  })
  .strict();
export type AssignmentReport = z.infer<typeof assignmentReportSchema>;

/** Buyer contact fields are omitted entirely for View Only callers
 *  (NFR-207, D§14a) — optional here so one schema covers both shapes. */
export const decommissionReportRowSchema = z
  .object({
    id: z.uuid(),
    assetTag: z.string(),
    category: z.enum(ASSET_CATEGORIES),
    model: z.string(),
    decommissionType: z.enum(['SOLD', 'DISPOSED', 'WRITTEN_OFF']),
    decommissionDate: isoDate,
    eventDate: isoDate, // sale / disposal / write-off date (FR-155)
    bookValueAtDecommission: money,
    salePrice: money.nullable(),
    gainLoss: money.nullable(), // SOLD: sale price − frozen book value
    disposalCost: money.nullable(),
    totalLoss: money.nullable(), // DISPOSED: book value + disposal cost
    writeoffLoss: money.nullable(), // WRITTEN_OFF: frozen book value
    buyerName: z.string().nullable().optional(),
    buyerEmail: z.string().nullable().optional(),
    buyerPhone: z.string().nullable().optional(),
    buyerAddress: z.string().nullable().optional(),
    disposalCompany: z.string().nullable(),
    dataDestruction: z.string().nullable(),
  })
  .strict();

export const decommissionReportSchema = z
  .object({ rows: z.array(decommissionReportRowSchema), total: z.number().int() })
  .strict();
export type DecommissionReport = z.infer<typeof decommissionReportSchema>;
