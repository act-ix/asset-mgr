import { z } from 'zod';
import { ASSET_CATEGORIES, CONDITIONS, moneySchema } from '../assets/asset-dtos';

/**
 * Decommission workflow contracts (P8-01, FR-150–156, D§5.1/§6.2/§8).
 * Three branches — SOLD (FR-152), DISPOSED (FR-153), WRITTEN_OFF (FR-156,
 * Lost/Stolen only) — validated with zod for friendly errors; the DB CHECK
 * constraints (P7-03 migration) are the backstop. Buyer contact fields are
 * personal data (NFR-207): omitted from View Only reads, in the service.
 */

export const DECOMMISSION_TYPES = ['SOLD', 'DISPOSED', 'WRITTEN_OFF'] as const;
export type DecommissionType = (typeof DECOMMISSION_TYPES)[number];

export const DATA_DESTRUCTION_OPTIONS = [
  'DESTROYED_IN_HOUSE',
  'DESTROYED_BY_VENDOR',
  'STORAGE_REMOVED_RETAINED',
  'NO_STORAGE_PRESENT',
] as const;

/** FR-152 parts/accessories multi-select; free text goes in `partsIncludedOther`. */
export const PARTS_OPTIONS = [
  'CHARGER',
  'CASE',
  'KEYBOARD',
  'MOUSE',
  'MONITOR',
  'DOCKING_STATION',
  'CABLES',
  'ORIGINAL_BOX',
  'NONE',
] as const;

const isoDate = z.iso.date();
const trimmed = (max: number): z.ZodString => z.string().trim().min(1).max(max);

/** Shared by all three branches. */
const commonFields = {
  notes: z.string().trim().max(4000).optional(),
};

/** SOLD (FR-152): buyer name + at least one contact channel, price, date,
 *  condition, parts multi-select. */
export const soldSchema = z
  .object({
    type: z.literal('SOLD'),
    buyerName: trimmed(200),
    buyerEmail: z.email().max(320).optional(),
    buyerPhone: trimmed(50).optional(),
    buyerAddress: trimmed(500).optional(),
    salePrice: moneySchema,
    saleDate: isoDate,
    conditionAtDecommission: z.enum(CONDITIONS),
    partsIncluded: z.array(z.enum(PARTS_OPTIONS)).min(1),
    partsIncludedOther: trimmed(500).optional(),
    salesTransactionNumber: trimmed(100).optional(),
    ...commonFields,
  })
  .strict()
  .refine((v) => v.buyerEmail || v.buyerPhone || v.buyerAddress, {
    message: 'at least one buyer contact (email, phone, or address) is required (FR-152)',
    path: ['buyerEmail'],
  });

/** DISPOSED (FR-153): company, date, cost (0.00 allowed), data-destruction
 *  handling, condition. */
export const disposedSchema = z
  .object({
    type: z.literal('DISPOSED'),
    disposalCompany: trimmed(200),
    disposalCompanyContact: trimmed(500).optional(),
    disposalDate: isoDate,
    disposalCost: moneySchema,
    dataDestruction: z.enum(DATA_DESTRUCTION_OPTIONS),
    destructionCertReceived: z.boolean().default(false),
    disposalInvoiceNumber: trimmed(100).optional(),
    conditionAtDecommission: z.enum(CONDITIONS),
    ...commonFields,
  })
  .strict();

/** WRITTEN_OFF (FR-156, Lost/Stolen assets only): date + circumstances
 *  required; remote-wipe flag required — every supported category
 *  (smartphone/tablet/laptop/desktop) is a storage-bearing device. */
export const writtenOffSchema = z
  .object({
    type: z.literal('WRITTEN_OFF'),
    writeoffDate: isoDate,
    writeoffCircumstances: trimmed(4000),
    incidentReportRef: trimmed(200).optional(),
    remoteWipePerformed: z.boolean(),
    ...commonFields,
  })
  .strict();

export const decommissionRequestSchema = z.discriminatedUnion('type', [
  soldSchema,
  disposedSchema,
  writtenOffSchema,
]);
export type DecommissionRequest = z.infer<typeof decommissionRequestSchema>;

/**
 * App Admin corrections (FR-154, D§6.2): field-level fixes within the
 * record's branch plus archive toggling. The branch (`type`) is immutable —
 * a different outcome is a different event, not a correction. Event-date
 * changes recompute and re-freeze the book value (FR-155).
 */
export const decommissionPatchSchema = z
  .object({
    // SOLD
    buyerName: trimmed(200).optional(),
    buyerEmail: z.email().max(320).nullable().optional(),
    buyerPhone: trimmed(50).nullable().optional(),
    buyerAddress: trimmed(500).nullable().optional(),
    salePrice: moneySchema.optional(),
    saleDate: isoDate.optional(),
    partsIncluded: z.array(z.enum(PARTS_OPTIONS)).min(1).optional(),
    partsIncludedOther: trimmed(500).nullable().optional(),
    salesTransactionNumber: trimmed(100).nullable().optional(),
    // DISPOSED
    disposalCompany: trimmed(200).optional(),
    disposalCompanyContact: trimmed(500).nullable().optional(),
    disposalDate: isoDate.optional(),
    disposalCost: moneySchema.optional(),
    dataDestruction: z.enum(DATA_DESTRUCTION_OPTIONS).optional(),
    destructionCertReceived: z.boolean().optional(),
    disposalInvoiceNumber: trimmed(100).nullable().optional(),
    // WRITTEN_OFF
    writeoffDate: isoDate.optional(),
    writeoffCircumstances: trimmed(4000).optional(),
    incidentReportRef: trimmed(200).nullable().optional(),
    remoteWipePerformed: z.boolean().optional(),
    // shared
    conditionAtDecommission: z.enum(CONDITIONS).optional(),
    notes: z.string().trim().max(4000).nullable().optional(),
    archived: z.boolean().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'empty patch' });
export type DecommissionPatch = z.infer<typeof decommissionPatchSchema>;

const money = z.string().regex(/^-?\d+\.\d{2}$/);

/** Full record (camelCase mirror of D§5.1). Buyer contact fields are
 *  optional so one schema covers the View Only redacted shape (NFR-207). */
export const decommissionDetailSchema = z
  .object({
    id: z.uuid(),
    assetId: z.uuid(),
    assetTag: z.string(),
    category: z.enum(ASSET_CATEGORIES),
    model: z.string(),
    decommissionType: z.enum(DECOMMISSION_TYPES),
    decommissionDate: isoDate,
    bookValueAtDecommission: money,
    conditionAtDecommission: z.enum(CONDITIONS).nullable(),
    buyerName: z.string().nullable().optional(),
    buyerEmail: z.string().nullable().optional(),
    buyerPhone: z.string().nullable().optional(),
    buyerAddress: z.string().nullable().optional(),
    salePrice: money.nullable(),
    saleDate: isoDate.nullable(),
    salesTransactionNumber: z.string().nullable(),
    partsIncluded: z.array(z.string()).nullable(),
    partsIncludedOther: z.string().nullable(),
    disposalCompany: z.string().nullable(),
    disposalCompanyContact: z.string().nullable(),
    disposalCost: money.nullable(),
    disposalDate: isoDate.nullable(),
    dataDestruction: z.string().nullable(),
    destructionCertReceived: z.boolean().nullable(),
    disposalInvoiceNumber: z.string().nullable(),
    writeoffDate: isoDate.nullable(),
    writeoffCircumstances: z.string().nullable(),
    incidentReportRef: z.string().nullable(),
    remoteWipePerformed: z.boolean().nullable(),
    notes: z.string().nullable(),
    archived: z.boolean(),
    performedBy: z.uuid(),
    createdAt: z.iso.datetime({ offset: true }),
    updatedAt: z.iso.datetime({ offset: true }),
  })
  .strict();
export type DecommissionDetail = z.infer<typeof decommissionDetailSchema>;
