import { z } from 'zod';
import { ASSET_CATEGORIES, ASSET_STATUSES } from '../assets/asset-dtos';

/**
 * Dashboard aggregate contracts (P7-01, FR-130/131, D§6.2). Monetary
 * amounts are NUMERIC(12,2) rendered as 2-dp strings — never floats
 * (AGENTS §4); counts are integers. Decommissioned assets are excluded
 * from every value aggregate and appear only in the status breakdown.
 */

const money = z.string().regex(/^-?\d+\.\d{2}$/);

export const dashboardSummarySchema = z
  .object({
    totals: z
      .object({
        assetCount: z.number().int(),
        originalValue: money,
        currentValue: money,
      })
      .strict(),
    byCategory: z.array(
      z
        .object({
          category: z.enum(ASSET_CATEGORIES),
          count: z.number().int(),
          originalValue: money,
          currentValue: money,
        })
        .strict(),
    ),
    byStatus: z.array(
      z.object({ status: z.enum(ASSET_STATUSES), count: z.number().int() }).strict(),
    ),
    /** FR-171: assets assigned to employees no longer active in Workspace. */
    inactiveAssignees: z
      .object({
        count: z.number().int(),
        assets: z.array(
          z
            .object({
              id: z.uuid(),
              assetTag: z.string(),
              model: z.string(),
              assigneeName: z.string(),
            })
            .strict(),
        ),
      })
      .strict(),
  })
  .strict();

export type DashboardSummary = z.infer<typeof dashboardSummarySchema>;

const yearMonth = z.string().regex(/^\d{4}-\d{2}$/);

export const dashboardChartsSchema = z
  .object({
    /** FR-131 #1: portfolio value per month — cumulative original purchase
     *  value vs. depreciated value as of that month (last point = today). */
    valueOverTime: z.array(
      z.object({ month: yearMonth, originalValue: money, currentValue: money }).strict(),
    ),
    /** FR-131 #2: donut source — count + current value per category. */
    byCategory: z.array(
      z
        .object({
          category: z.enum(ASSET_CATEGORIES),
          count: z.number().int(),
          currentValue: money,
        })
        .strict(),
    ),
    /** FR-131 #3: age distribution in months-elapsed buckets. */
    ageHistogram: z.array(
      z
        .object({
          bucket: z.enum(['0-6', '6-12', '12-24', '24-36', '36+']),
          count: z.number().int(),
        })
        .strict(),
    ),
    /** FR-131 #4: next-6-months expiration timeline (current month first). */
    expirations: z.array(
      z
        .object({
          month: yearMonth,
          warrantyExpirations: z.number().int(),
          lifecycleCompletions: z.number().int(),
        })
        .strict(),
    ),
  })
  .strict();

export type DashboardCharts = z.infer<typeof dashboardChartsSchema>;
