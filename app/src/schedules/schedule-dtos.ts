import { z } from 'zod';
import { moneySchema } from '../assets/asset-dtos';

/**
 * Depreciation schedule contracts (P4-09, FR-112 #1, D§5.1/§6.2).
 * Bounds per FR-112: useful life 1–120 months; residual either fixed USD
 * ≥ 0 or a percentage of purchase price 0–100.
 */

export const SCHEDULE_CATEGORIES = ['SMARTPHONE', 'TABLET', 'LAPTOP', 'DESKTOP'] as const;

const percentSchema = z
  .string()
  .regex(/^\d{1,3}(\.\d{1,2})?$/, 'must be a percentage like 12.5')
  .refine((v) => Number(v) <= 100, 'percent residual must be between 0 and 100');

const scheduleFields = {
  name: z.string().trim().min(1).max(120),
  description: z.string().max(2000).nullish(),
  /** v1 method; the field exists so additional methods are additive (DEC-07). */
  method: z.literal('STRAIGHT_LINE').optional(),
  usefulLifeMonths: z.number().int().min(1).max(120),
};

/** Residual bounds depend on the type — a discriminated union makes the
 *  FR-112 rule structural, mirroring the DB CHECK. */
export const createScheduleSchema = z.discriminatedUnion('residualType', [
  z
    .object({ ...scheduleFields, residualType: z.literal('FIXED_USD'), residualValue: moneySchema })
    .strict(),
  z
    .object({ ...scheduleFields, residualType: z.literal('PERCENT'), residualValue: percentSchema })
    .strict(),
]);

export type CreateScheduleBody = z.infer<typeof createScheduleSchema>;

export const updateScheduleSchema = z
  .object({
    name: scheduleFields.name.optional(),
    description: z.string().max(2000).nullable().optional(),
    usefulLifeMonths: scheduleFields.usefulLifeMonths.optional(),
    residualType: z.enum(['FIXED_USD', 'PERCENT']).optional(),
    residualValue: z.string().optional(),
  })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, { message: 'empty patch' })
  .superRefine((patch, ctx) => {
    // Changing either residual field requires both, so bounds always
    // validate against the type actually being stored.
    if ((patch.residualType === undefined) !== (patch.residualValue === undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: ['residualValue'],
        message: 'residualType and residualValue must be changed together',
      });
      return;
    }
    if (patch.residualType && patch.residualValue !== undefined) {
      const schema = patch.residualType === 'PERCENT' ? percentSchema : moneySchema;
      const res = schema.safeParse(patch.residualValue);
      for (const issue of res.success ? [] : res.error.issues) {
        ctx.addIssue({ ...issue, path: ['residualValue'] });
      }
    }
  });

export type UpdateScheduleBody = z.infer<typeof updateScheduleSchema>;

export const assignCategorySchema = z.object({ scheduleId: z.uuid() }).strict();
export type AssignCategoryBody = z.infer<typeof assignCategorySchema>;

/** Bulk apply/clear (FR-112 #2, D§6.2): scheduleId null clears. */
export const bulkScheduleSchema = z
  .object({
    assetIds: z.array(z.uuid()).min(1).max(500),
    scheduleId: z.uuid().nullable(),
  })
  .strict();
export type BulkScheduleBody = z.infer<typeof bulkScheduleSchema>;

export interface ScheduleDto {
  id: string;
  name: string;
  description: string | null;
  method: string;
  usefulLifeMonths: number;
  residualType: 'FIXED_USD' | 'PERCENT';
  residualValue: string;
  archived: boolean;
  /** Usage per D§6.2: category assignments + referencing asset count. */
  usage: { categories: string[]; assetCount: number };
  createdAt: string;
  updatedAt: string;
}

export const scheduleResponseSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    description: z.string().nullable(),
    method: z.string(),
    usefulLifeMonths: z.number().int(),
    residualType: z.enum(['FIXED_USD', 'PERCENT']),
    residualValue: z.string(),
    archived: z.boolean(),
    usage: z
      .object({
        categories: z.array(z.enum(SCHEDULE_CATEGORIES)),
        assetCount: z.number().int(),
      })
      .strict(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .strict();

export interface BulkScheduleResult {
  applied: number;
  skippedDecommissioned: number;
  results: { assetId: string; outcome: 'APPLIED' | 'SKIPPED_DECOMMISSIONED' }[];
}
