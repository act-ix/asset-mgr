import { Injectable } from '@nestjs/common';
import { ASSET_CATEGORIES, ASSET_STATUSES } from '../assets/asset-dtos';
import {
  depreciationSql,
  effectiveScheduleJoinSql,
  lifecycleEndSql,
  monthsElapsedSql,
} from '../depreciation/depreciation-sql';
import { PrismaService } from '../prisma/prisma.service';
import { DashboardCharts, DashboardSummary } from './dashboard-dtos';

/**
 * Dashboard aggregates (P7-01, FR-130/131, D§6.2). All valuation math runs
 * in SQL through the shared D§5.3/§5.5 fragments — one implementation for
 * list, dashboard, and reports (P4-05); nothing monetary is computed in
 * TypeScript. Decommissioned assets are excluded from every active total
 * and chart series; they appear only in the status breakdown (task P7-01).
 *
 * Aggregation rounds per asset first (`SUM(ROUND(value, 2))`) so dashboard
 * totals are exactly the sum of the per-asset `current_value` figures the
 * asset list shows — no penny drift between screens.
 */

// Global valuation fallbacks (FR-180 #5, DEC-01/02): read live from
// app_settings inside the query — never hard-coded.
const GLOBAL_LIFE_SQL = `COALESCE((SELECT (value #>> '{}')::int FROM app_settings
  WHERE key = 'lifecycle_months'), 36)`;
const GLOBAL_RESIDUAL_SQL = `COALESCE((SELECT (value #>> '{}')::numeric FROM app_settings
  WHERE key = 'residual_value'), 0)`;

const EFF_JOIN = effectiveScheduleJoinSql({
  scheduleFk: 'a.depreciation_schedule_id',
  category: 'a.category',
  price: 'p.price',
  globalLifeMonths: GLOBAL_LIFE_SQL,
  globalResidual: GLOBAL_RESIDUAL_SQL,
});

/** Per-asset current value at an arbitrary compute date, rounded to 2 dp. */
const currentValueSql = (computeDate: string): string =>
  `ROUND(${depreciationSql({
    price: 'p.price',
    residualUsd: 'eff.residual_usd',
    lifeMonths: 'eff.life_months',
    computeDate,
    purchaseDate: 'p.purchase_date',
  })}, 2)`;

/** Render a possibly-NULL aggregated numeric as a 2-dp money string. */
const money = (expr: string): string => `COALESCE(ROUND(${expr}, 2), 0.00)::text`;

const LIFECYCLE_END = lifecycleEndSql({
  purchaseDate: 'p.purchase_date',
  lifecycleMonths: GLOBAL_LIFE_SQL,
});

interface CategoryRow {
  category: string | null;
  count: number;
  original_value: string;
  current_value: string;
  is_total: number;
}

@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  async summary(): Promise<DashboardSummary> {
    const categoryRes = await this.prisma.query(
      `SELECT a.category,
              COUNT(*)::int AS count,
              ${money('SUM(p.price)')} AS original_value,
              ${money(`SUM(${currentValueSql('CURRENT_DATE')})`)} AS current_value,
              GROUPING(a.category)::int AS is_total
       FROM assets a
       LEFT JOIN purchases p ON p.asset_id = a.id
       ${EFF_JOIN}
       WHERE a.status <> 'DECOMMISSIONED'
       GROUP BY GROUPING SETS ((a.category), ())`,
    );

    const statusRes = await this.prisma.query(
      `SELECT a.status, COUNT(*)::int AS count FROM assets a GROUP BY a.status`,
    );

    // FR-171: assignments pointing at employees the Workspace sync marked
    // inactive. Surfaced as a warning card; never auto-cleared (D§9).
    const inactiveRes = await this.prisma.query(
      `SELECT a.id, 'AST-' || lpad(a.asset_tag_seq::text, 6, '0') AS asset_tag,
              a.model, e.full_name AS assignee_name
       FROM assets a
       JOIN workspace_employees e ON e.id = a.assigned_to
       WHERE e.active = false AND a.status <> 'DECOMMISSIONED'
       ORDER BY a.asset_tag_seq`,
    );

    const categoryRows = categoryRes.rows as CategoryRow[];
    const totalRow = categoryRows.find((r) => r.is_total === 1);
    const perCategory = new Map(
      categoryRows.filter((r) => r.is_total === 0).map((r) => [r.category, r]),
    );
    const statusCounts = new Map(
      (statusRes.rows as { status: string; count: number }[]).map((r) => [r.status, r.count]),
    );
    const inactiveRows = inactiveRes.rows as {
      id: string;
      asset_tag: string;
      model: string;
      assignee_name: string;
    }[];

    return {
      totals: {
        assetCount: totalRow?.count ?? 0,
        originalValue: totalRow?.original_value ?? '0.00',
        currentValue: totalRow?.current_value ?? '0.00',
      },
      byCategory: ASSET_CATEGORIES.map((category) => {
        const row = perCategory.get(category);
        return {
          category,
          count: row?.count ?? 0,
          originalValue: row?.original_value ?? '0.00',
          currentValue: row?.current_value ?? '0.00',
        };
      }),
      byStatus: ASSET_STATUSES.map((status) => ({
        status,
        count: statusCounts.get(status) ?? 0,
      })),
      inactiveAssignees: {
        count: inactiveRows.length,
        assets: inactiveRows.map((r) => ({
          id: r.id,
          assetTag: r.asset_tag,
          model: r.model,
          assigneeName: r.assignee_name,
        })),
      },
    };
  }

  async charts(): Promise<DashboardCharts> {
    // FR-131 #1 — one point per month from the earliest purchase through
    // today; each point values the portfolio *as of that month's end*
    // (capped at today, so the last point matches the summary card).
    const valueRes = await this.prisma.query(
      `WITH months AS (
         SELECT to_char(m, 'YYYY-MM') AS month,
                LEAST((m + interval '1 month - 1 day')::date, CURRENT_DATE) AS as_of
         FROM generate_series(
           date_trunc('month', (SELECT MIN(purchase_date)::timestamp FROM purchases)),
           date_trunc('month', CURRENT_DATE::timestamp),
           interval '1 month') m
       )
       SELECT months.month,
              ${money('v.original')} AS original_value,
              ${money('v.current')} AS current_value
       FROM months
       LEFT JOIN LATERAL (
         SELECT SUM(p.price) AS original,
                SUM(${currentValueSql('months.as_of')}) AS current
         FROM assets a
         JOIN purchases p ON p.asset_id = a.id
         ${EFF_JOIN}
         WHERE a.status <> 'DECOMMISSIONED' AND p.purchase_date <= months.as_of
       ) v ON TRUE
       ORDER BY months.month`,
    );

    // FR-131 #2 — donut source.
    const categoryRes = await this.prisma.query(
      `SELECT a.category, COUNT(*)::int AS count,
              ${money(`SUM(${currentValueSql('CURRENT_DATE')})`)} AS current_value
       FROM assets a
       LEFT JOIN purchases p ON p.asset_id = a.id
       ${EFF_JOIN}
       WHERE a.status <> 'DECOMMISSIONED'
       GROUP BY a.category`,
    );

    // FR-131 #3 — age histogram over complete months elapsed.
    const ageRes = await this.prisma.query(
      `SELECT bucket, COUNT(*)::int AS count FROM (
         SELECT CASE
                  WHEN me < 6  THEN '0-6'
                  WHEN me < 12 THEN '6-12'
                  WHEN me < 24 THEN '12-24'
                  WHEN me < 36 THEN '24-36'
                  ELSE '36+'
                END AS bucket
         FROM (
           SELECT ${monthsElapsedSql({
             computeDate: 'CURRENT_DATE',
             purchaseDate: 'p.purchase_date',
           })}::int AS me
           FROM assets a
           JOIN purchases p ON p.asset_id = a.id
           WHERE a.status <> 'DECOMMISSIONED'
         ) ages
       ) buckets
       GROUP BY bucket`,
    );

    // FR-131 #4 — warranty expirations and lifecycle completions falling in
    // each of the next 6 months (current month first). `None`-type
    // warranties have no end_date and are naturally absent (AC-11).
    const expirationRes = await this.prisma.query(
      `WITH months AS (
         SELECT to_char(m, 'YYYY-MM') AS month, m::date AS month_start,
                (m + interval '1 month')::date AS month_end
         FROM generate_series(
           date_trunc('month', CURRENT_DATE::timestamp),
           date_trunc('month', CURRENT_DATE::timestamp) + interval '5 months',
           interval '1 month') m
       )
       SELECT months.month,
              (SELECT COUNT(*)::int FROM warranties w
                JOIN assets a ON a.id = w.asset_id
                WHERE a.status <> 'DECOMMISSIONED' AND w.end_date IS NOT NULL
                  AND w.end_date >= months.month_start AND w.end_date < months.month_end
              ) AS warranty_expirations,
              (SELECT COUNT(*)::int FROM assets a
                JOIN purchases p ON p.asset_id = a.id
                WHERE a.status <> 'DECOMMISSIONED'
                  AND ${LIFECYCLE_END} >= months.month_start
                  AND ${LIFECYCLE_END} < months.month_end
              ) AS lifecycle_completions
       FROM months
       ORDER BY months.month`,
    );

    const categoryMap = new Map(
      (categoryRes.rows as { category: string; count: number; current_value: string }[]).map(
        (r) => [r.category, r],
      ),
    );
    const ageMap = new Map(
      (ageRes.rows as { bucket: string; count: number }[]).map((r) => [r.bucket, r.count]),
    );

    return {
      valueOverTime: (
        valueRes.rows as { month: string; original_value: string; current_value: string }[]
      ).map((r) => ({
        month: r.month,
        originalValue: r.original_value,
        currentValue: r.current_value,
      })),
      byCategory: ASSET_CATEGORIES.map((category) => {
        const row = categoryMap.get(category);
        return { category, count: row?.count ?? 0, currentValue: row?.current_value ?? '0.00' };
      }),
      ageHistogram: (['0-6', '6-12', '12-24', '24-36', '36+'] as const).map((bucket) => ({
        bucket,
        count: ageMap.get(bucket) ?? 0,
      })),
      expirations: (
        expirationRes.rows as {
          month: string;
          warranty_expirations: number;
          lifecycle_completions: number;
        }[]
      ).map((r) => ({
        month: r.month,
        warrantyExpirations: r.warranty_expirations,
        lifecycleCompletions: r.lifecycle_completions,
      })),
    };
  }
}
