import { Injectable } from '@nestjs/common';
import { HttpStatus } from '@nestjs/common';
import { ASSET_CATEGORIES } from '../assets/asset-dtos';
import { AppProblem, PROBLEM_TYPES } from '../common/errors/problem';
import {
  depreciationSql,
  effectiveScheduleJoinSql,
  lifecycleEndSql,
  monthsElapsedSql,
} from '../depreciation/depreciation-sql';
import { PrismaService } from '../prisma/prisma.service';
import {
  AgeReport,
  AssignmentReport,
  AssignmentReportQuery,
  DecommissionReport,
  DecommissionReportQuery,
  DepreciationReport,
  DepreciationReportQuery,
  DepreciationScheduleTable,
  HORIZONS,
  InventoryReport,
  InventoryReportQuery,
  LifecycleReport,
  LifecycleReportQuery,
  ValueReport,
  ValueReportQuery,
  WarrantyReport,
  WarrantyReportQuery,
} from './report-dtos';

/**
 * Report queries (P7-03, FR-135, D§6.2). Every valuation figure comes from
 * the shared D§5.3/§5.5 SQL fragments (P4-05/P4-09) — the same expressions
 * the asset list and dashboard use, so a value never differs across
 * screens. Aggregates round per asset first (`SUM(ROUND(…, 2))`).
 *
 * Decommissioned assets are excluded from every report except inventory
 * (which reports current status, filterable) and the decommission report
 * itself (FR-150: they remain in decommission and audit reports).
 *
 * NFR-207 / D§14a: the decommission report serializer drops buyer contact
 * fields for View Only callers — here in the service, never in the UI.
 */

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

const currentValueSql = (computeDate: string): string =>
  `ROUND(${depreciationSql({
    price: 'p.price',
    residualUsd: 'eff.residual_usd',
    lifeMonths: 'eff.life_months',
    computeDate,
    purchaseDate: 'p.purchase_date',
  })}, 2)`;

const money = (expr: string): string => `COALESCE(ROUND(${expr}, 2), 0.00)::text`;

const ASSET_TAG_SQL = `'AST-' || lpad(a.asset_tag_seq::text, 6, '0')`;

const LIFECYCLE_END = lifecycleEndSql({
  purchaseDate: 'p.purchase_date',
  lifecycleMonths: GLOBAL_LIFE_SQL,
});

/** Sort whitelists: query enum value → SQL expression. The zod schemas
 *  already restrict values; this map is the only place they meet SQL. */
const SORT_SQL: Record<string, string> = {
  assetTag: 'a.asset_tag_seq',
  category: 'a.category',
  model: 'a.model',
  status: 'a.status',
  purchaseDate: 'p.purchase_date',
  price: 'p.price',
  currentValue: 'current_value',
  scheduleName: 'eff.schedule_name',
  warrantyEnd: 'w.end_date',
  lifecycleEnd: 'lifecycle_end',
  assigneeName: 'e.full_name',
  decommissionDate: 'd.decommission_date',
  decommissionType: 'd.decommission_type',
};

const orderBy = (sort: string, tiebreak = 'a.id'): string => {
  const [column, direction] = sort.split(':');
  return `${SORT_SQL[column]} ${direction === 'desc' ? 'DESC' : 'ASC'} NULLS LAST, ${tiebreak}`;
};

interface AssetFilter {
  category?: string;
  status?: string;
  manufacturerId?: string;
  assignedTo?: string;
  purchasedAfter?: string;
  purchasedBefore?: string;
  priceMin?: string;
  priceMax?: string;
}

/** Build parameterized WHERE clauses for the shared asset filters. */
function assetWhere(
  filter: AssetFilter,
  opts: { excludeDecommissioned: boolean },
): { where: string; params: unknown[] } {
  const clauses: string[] = [];
  const params: unknown[] = [];
  const add = (clause: string, value: unknown): void => {
    params.push(value);
    clauses.push(clause.replace('?', `$${params.length}`));
  };

  if (opts.excludeDecommissioned) clauses.push(`a.status <> 'DECOMMISSIONED'`);
  if (filter.category) add('a.category = ?', filter.category);
  if (filter.status) add('a.status = ?', filter.status);
  if (filter.manufacturerId) add('a.manufacturer_id = ?', filter.manufacturerId);
  if (filter.assignedTo) add('a.assigned_to = ?', filter.assignedTo);
  if (filter.purchasedAfter) add('p.purchase_date >= ?', filter.purchasedAfter);
  if (filter.purchasedBefore) add('p.purchase_date <= ?', filter.purchasedBefore);
  if (filter.priceMin) add('p.price >= ?', filter.priceMin);
  if (filter.priceMax) add('p.price <= ?', filter.priceMax);

  return { where: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', params };
}

@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  // --- 1. Inventory (FR-135 #1) --------------------------------------------

  async inventory(query: InventoryReportQuery): Promise<InventoryReport> {
    const { where, params } = assetWhere(query, { excludeDecommissioned: false });
    const res = await this.prisma.query(
      `SELECT a.id, ${ASSET_TAG_SQL} AS asset_tag, a.category,
              COALESCE(m.name, '') || COALESCE(' — ' || a.manufacturer_other, '') AS manufacturer,
              a.model, a.model_number, a.serial_number, a.physical_asset_tag,
              a.status, a.current_condition, a.specs,
              e.full_name AS assignee_name, e.primary_email AS assignee_email,
              p.purchase_date::text AS purchase_date, p.price::text AS price, p.vendor,
              w.warranty_type, w.end_date::text AS warranty_end,
              ${LIFECYCLE_END}::text AS lifecycle_end,
              CASE WHEN a.status = 'DECOMMISSIONED' THEN NULL
                   ELSE ${currentValueSql('CURRENT_DATE')}::text END AS current_value
       FROM assets a
       JOIN manufacturers m ON m.id = a.manufacturer_id
       LEFT JOIN workspace_employees e ON e.id = a.assigned_to
       LEFT JOIN purchases p ON p.asset_id = a.id
       LEFT JOIN warranties w ON w.asset_id = a.id
       ${EFF_JOIN}
       ${where}
       ORDER BY ${orderBy(query.sort)}`,
      params,
    );

    interface Row {
      id: string;
      asset_tag: string;
      category: InventoryReport['rows'][number]['category'];
      manufacturer: string;
      model: string;
      model_number: string | null;
      serial_number: string;
      physical_asset_tag: string | null;
      status: InventoryReport['rows'][number]['status'];
      current_condition: string;
      specs: Record<string, unknown>;
      assignee_name: string | null;
      assignee_email: string | null;
      purchase_date: string | null;
      price: string | null;
      vendor: string | null;
      warranty_type: string | null;
      warranty_end: string | null;
      lifecycle_end: string | null;
      current_value: string | null;
    }
    const rows = (res.rows as Row[]).map((r) => ({
      id: r.id,
      assetTag: r.asset_tag,
      category: r.category,
      manufacturer: r.manufacturer,
      model: r.model,
      modelNumber: r.model_number,
      serialNumber: r.serial_number,
      physicalAssetTag: r.physical_asset_tag,
      status: r.status,
      currentCondition: r.current_condition,
      assigneeName: r.assignee_name,
      assigneeEmail: r.assignee_email,
      purchaseDate: r.purchase_date,
      price: r.price,
      vendor: r.vendor,
      warrantyType: r.warranty_type,
      warrantyEnd: r.warranty_end,
      lifecycleEnd: r.lifecycle_end,
      currentValue: r.current_value,
      specs: r.specs,
    }));
    return { rows, total: rows.length };
  }

  // --- 2. Value (FR-135 #2) --------------------------------------------------

  async value(query: ValueReportQuery): Promise<ValueReport> {
    const { where, params } = assetWhere(query, { excludeDecommissioned: true });
    const res = await this.prisma.query(
      `SELECT a.id, ${ASSET_TAG_SQL} AS asset_tag, a.category, a.model,
              p.purchase_date::text AS purchase_date, p.price::text AS price,
              ${currentValueSql('CURRENT_DATE')}::text AS current_value
       FROM assets a
       LEFT JOIN purchases p ON p.asset_id = a.id
       ${EFF_JOIN}
       ${where}
       ORDER BY ${orderBy(query.sort)}`,
      params,
    );
    const totals = await this.prisma.query(
      `SELECT a.category, COUNT(*)::int AS count,
              ${money('SUM(p.price)')} AS original_value,
              ${money(`SUM(${currentValueSql('CURRENT_DATE')})`)} AS current_value,
              GROUPING(a.category)::int AS is_total
       FROM assets a
       LEFT JOIN purchases p ON p.asset_id = a.id
       ${EFF_JOIN}
       ${where}
       GROUP BY GROUPING SETS ((a.category), ())`,
      params,
    );

    interface TotalRow {
      category: string | null;
      count: number;
      original_value: string;
      current_value: string;
      is_total: number;
    }
    const totalRows = totals.rows as TotalRow[];
    const grand = totalRows.find((r) => r.is_total === 1);

    return {
      rows: (
        res.rows as {
          id: string;
          asset_tag: string;
          category: ValueReport['rows'][number]['category'];
          model: string;
          purchase_date: string | null;
          price: string | null;
          current_value: string | null;
        }[]
      ).map((r) => ({
        id: r.id,
        assetTag: r.asset_tag,
        category: r.category,
        model: r.model,
        purchaseDate: r.purchase_date,
        price: r.price,
        currentValue: r.current_value,
      })),
      categoryTotals: totalRows
        .filter((r) => r.is_total === 0)
        .map((r) => ({
          category: r.category as ValueReport['categoryTotals'][number]['category'],
          count: r.count,
          originalValue: r.original_value,
          currentValue: r.current_value,
        })),
      grandTotal: {
        count: grand?.count ?? 0,
        originalValue: grand?.original_value ?? '0.00',
        currentValue: grand?.current_value ?? '0.00',
      },
    };
  }

  // --- 3. Average device age (FR-135 #3) --------------------------------------

  async age(): Promise<AgeReport> {
    const res = await this.prisma.query(
      `SELECT a.category, COUNT(*)::int AS count,
              ROUND(AVG(${monthsElapsedSql({
                computeDate: 'CURRENT_DATE',
                purchaseDate: 'p.purchase_date',
              })}), 1)::text AS avg_age,
              GROUPING(a.category)::int AS is_total
       FROM assets a
       JOIN purchases p ON p.asset_id = a.id
       WHERE a.status <> 'DECOMMISSIONED'
       GROUP BY GROUPING SETS ((a.category), ())`,
    );
    interface Row {
      category: string | null;
      count: number;
      avg_age: string;
      is_total: number;
    }
    const rows = res.rows as Row[];
    const overall = rows.find((r) => r.is_total === 1);
    return {
      rows: rows
        .filter((r) => r.is_total === 0)
        .map((r) => ({
          category: r.category as AgeReport['rows'][number]['category'],
          count: r.count,
          averageAgeMonths: r.avg_age,
        })),
      overall: { count: overall?.count ?? 0, averageAgeMonths: overall?.avg_age ?? '0.0' },
    };
  }

  // --- 4. Depreciation schedule + horizons (FR-135 #4, AC-14) ------------------

  async depreciation(query: DepreciationReportQuery): Promise<DepreciationReport> {
    const { where, params } = assetWhere(query, { excludeDecommissioned: true });

    // Horizon columns: the D§5.3 expression evaluated once per horizon with
    // compute_date = run_date + h months (D§6.2). LEAST() in the shared
    // expression makes each value floor at the schedule's residual.
    const horizonCols = HORIZONS.map(
      (h) =>
        `${currentValueSql(`(CURRENT_DATE + make_interval(months => ${h}))::date`)}::text AS h${h}`,
    ).join(',\n              ');
    const horizonSums = HORIZONS.map(
      (h) =>
        `${money(
          `SUM(${currentValueSql(`(CURRENT_DATE + make_interval(months => ${h}))::date`)})`,
        )} AS h${h}`,
    ).join(',\n              ');

    const res = await this.prisma.query(
      `SELECT a.id, ${ASSET_TAG_SQL} AS asset_tag, a.category, a.model,
              p.purchase_date::text AS purchase_date, p.price::text AS price,
              eff.schedule_name, eff.schedule_source, eff.life_months,
              ROUND(eff.residual_usd, 2)::text AS residual_value,
              ${currentValueSql('CURRENT_DATE')}::text AS current_value,
              ${horizonCols}
       FROM assets a
       JOIN purchases p ON p.asset_id = a.id
       ${EFF_JOIN}
       ${where}
       ORDER BY ${orderBy(query.sort)}`,
      params,
    );
    const totals = await this.prisma.query(
      `SELECT a.category, COUNT(*)::int AS count,
              ${money(`SUM(${currentValueSql('CURRENT_DATE')})`)} AS current_value,
              ${horizonSums},
              GROUPING(a.category)::int AS is_total
       FROM assets a
       JOIN purchases p ON p.asset_id = a.id
       ${EFF_JOIN}
       ${where}
       GROUP BY GROUPING SETS ((a.category), ())`,
      params,
    );

    type HorizonRow = {
      h3: string;
      h6: string;
      h12: string;
      h18: string;
      h24: string;
      h36: string;
    };
    const projected = (r: HorizonRow): DepreciationReport['rows'][number]['projected'] => ({
      h3: r.h3,
      h6: r.h6,
      h12: r.h12,
      h18: r.h18,
      h24: r.h24,
      h36: r.h36,
    });

    interface Row extends HorizonRow {
      id: string;
      asset_tag: string;
      category: DepreciationReport['rows'][number]['category'];
      model: string;
      purchase_date: string;
      price: string;
      schedule_name: string;
      schedule_source: DepreciationReport['rows'][number]['scheduleSource'];
      life_months: number;
      residual_value: string;
      current_value: string;
    }
    interface TotalRow extends HorizonRow {
      category: string | null;
      count: number;
      current_value: string;
      is_total: number;
    }
    const totalRows = totals.rows as TotalRow[];
    const grand = totalRows.find((r) => r.is_total === 1);

    const runDate = new Date().toISOString().slice(0, 10);
    return {
      runDate,
      rows: (res.rows as Row[]).map((r) => ({
        id: r.id,
        assetTag: r.asset_tag,
        category: r.category,
        model: r.model,
        purchaseDate: r.purchase_date,
        price: r.price,
        scheduleName: r.schedule_name,
        scheduleSource: r.schedule_source,
        lifeMonths: r.life_months,
        residualValue: r.residual_value,
        currentValue: r.current_value,
        projected: projected(r),
      })),
      categoryTotals: totalRows
        .filter((r) => r.is_total === 0)
        .map((r) => ({
          category: r.category as DepreciationReport['categoryTotals'][number]['category'],
          count: r.count,
          currentValue: r.current_value,
          projected: projected(r),
        })),
      grandTotal: {
        count: grand?.count ?? 0,
        currentValue: grand?.current_value ?? '0.00',
        projected: grand
          ? projected(grand)
          : { h3: '0.00', h6: '0.00', h12: '0.00', h18: '0.00', h24: '0.00', h36: '0.00' },
      },
    };
  }

  /** Per-asset monthly depreciation table (FR-135 #4): value at each
   *  complete month 0…L, computed with the same shared expression. */
  async depreciationSchedule(assetId: string): Promise<DepreciationScheduleTable> {
    const res = await this.prisma.query(
      `SELECT a.id, ${ASSET_TAG_SQL} AS asset_tag,
              eff.schedule_name, eff.schedule_source, eff.life_months,
              ROUND(eff.residual_usd, 2)::text AS residual_value,
              gs.m AS month,
              (p.purchase_date + make_interval(months => gs.m))::date::text AS date,
              ${currentValueSql('(p.purchase_date + make_interval(months => gs.m))::date')}::text
                AS value
       FROM assets a
       JOIN purchases p ON p.asset_id = a.id
       ${EFF_JOIN}
       CROSS JOIN LATERAL generate_series(0, eff.life_months) AS gs(m)
       WHERE a.id = $1 AND a.status <> 'DECOMMISSIONED'
       ORDER BY gs.m`,
      [assetId],
    );
    if (res.rowCount === 0) {
      throw new AppProblem(PROBLEM_TYPES.NOT_FOUND, 'Asset not found', HttpStatus.NOT_FOUND);
    }
    interface Row {
      id: string;
      asset_tag: string;
      schedule_name: string;
      schedule_source: DepreciationScheduleTable['scheduleSource'];
      life_months: number;
      residual_value: string;
      month: number;
      date: string;
      value: string;
    }
    const rows = res.rows as Row[];
    const head = rows[0];
    return {
      assetId: head.id,
      assetTag: head.asset_tag,
      scheduleName: head.schedule_name,
      scheduleSource: head.schedule_source,
      lifeMonths: head.life_months,
      residualValue: head.residual_value,
      rows: rows.map((r) => ({ month: r.month, date: r.date, value: r.value })),
    };
  }

  // --- 5. Warranty status (FR-135 #5) ------------------------------------------

  async warranty(query: WarrantyReportQuery): Promise<WarrantyReport> {
    const { where, params } = assetWhere(query, { excludeDecommissioned: true });
    const res = await this.prisma.query(
      `SELECT a.id, ${ASSET_TAG_SQL} AS asset_tag, a.category, a.model,
              w.warranty_type, w.end_date::text AS warranty_end,
              CASE
                WHEN w.end_date < CURRENT_DATE THEN 'EXPIRED'
                WHEN w.end_date <= CURRENT_DATE + 30 THEN 'D30'
                WHEN w.end_date <= CURRENT_DATE + 60 THEN 'D60'
                WHEN w.end_date <= CURRENT_DATE + 90 THEN 'D90'
                WHEN w.end_date <= CURRENT_DATE + 180 THEN 'D180'
                ELSE 'LATER'
              END AS bucket
       FROM assets a
       JOIN warranties w ON w.asset_id = a.id
       LEFT JOIN purchases p ON p.asset_id = a.id
       ${where ? `${where} AND` : 'WHERE'} w.warranty_type <> 'NONE'
       ORDER BY ${orderBy(query.sort)}`,
      params,
    );
    const none = await this.prisma.query(
      `SELECT a.id, ${ASSET_TAG_SQL} AS asset_tag, a.category, a.model
       FROM assets a
       JOIN warranties w ON w.asset_id = a.id
       LEFT JOIN purchases p ON p.asset_id = a.id
       ${where ? `${where} AND` : 'WHERE'} w.warranty_type = 'NONE'
       ORDER BY a.asset_tag_seq`,
      params,
    );
    interface Row {
      id: string;
      asset_tag: string;
      category: WarrantyReport['rows'][number]['category'];
      model: string;
      warranty_type: string;
      warranty_end: string;
      bucket: WarrantyReport['rows'][number]['bucket'];
    }
    return {
      rows: (res.rows as Row[]).map((r) => ({
        id: r.id,
        assetTag: r.asset_tag,
        category: r.category,
        model: r.model,
        warrantyType: r.warranty_type,
        warrantyEnd: r.warranty_end,
        bucket: r.bucket,
      })),
      noWarranty: (
        none.rows as { id: string; asset_tag: string; category: Row['category']; model: string }[]
      ).map((r) => ({ id: r.id, assetTag: r.asset_tag, category: r.category, model: r.model })),
    };
  }

  // --- 6. Lifecycle (FR-135 #6, FR-140) -----------------------------------------

  async lifecycle(query: LifecycleReportQuery): Promise<LifecycleReport> {
    const { where, params } = assetWhere(query, { excludeDecommissioned: true });
    params.push(query.withinDays);
    const res = await this.prisma.query(
      `SELECT a.id, ${ASSET_TAG_SQL} AS asset_tag, a.category, a.model,
              p.purchase_date::text AS purchase_date,
              ${LIFECYCLE_END}::text AS lifecycle_end,
              (EXTRACT(YEAR FROM age(${LIFECYCLE_END}, CURRENT_DATE)) * 12
               + EXTRACT(MONTH FROM age(${LIFECYCLE_END}, CURRENT_DATE)))::int
                AS months_remaining,
              (${LIFECYCLE_END} < CURRENT_DATE) AS past
       FROM assets a
       JOIN purchases p ON p.asset_id = a.id
       ${where ? `${where} AND` : 'WHERE'}
              ${LIFECYCLE_END} <= CURRENT_DATE + $${params.length}::int
       ORDER BY ${orderBy(query.sort)}`,
      params,
    );
    interface Row {
      id: string;
      asset_tag: string;
      category: LifecycleReport['rows'][number]['category'];
      model: string;
      purchase_date: string;
      lifecycle_end: string;
      months_remaining: number;
      past: boolean;
    }
    return {
      rows: (res.rows as Row[]).map((r) => ({
        id: r.id,
        assetTag: r.asset_tag,
        category: r.category,
        model: r.model,
        purchaseDate: r.purchase_date,
        lifecycleEnd: r.lifecycle_end,
        monthsRemaining: r.months_remaining,
        past: r.past,
      })),
    };
  }

  // --- 7. Assignment (FR-135 #7) ---------------------------------------------

  async assignment(query: AssignmentReportQuery): Promise<AssignmentReport> {
    const { where, params } = assetWhere(query, { excludeDecommissioned: true });
    const res = await this.prisma.query(
      `SELECT a.id, ${ASSET_TAG_SQL} AS asset_tag, a.category, a.model, a.status,
              e.id AS assignee_id, e.full_name AS assignee_name,
              e.primary_email AS assignee_email
       FROM assets a
       JOIN workspace_employees e ON e.id = a.assigned_to
       LEFT JOIN purchases p ON p.asset_id = a.id
       ${where}
       ORDER BY ${orderBy(query.sort)}`,
      params,
    );
    interface Row {
      id: string;
      asset_tag: string;
      category: AssignmentReport['rows'][number]['category'];
      model: string;
      status: AssignmentReport['rows'][number]['status'];
      assignee_id: string;
      assignee_name: string;
      assignee_email: string;
    }
    return {
      rows: (res.rows as Row[]).map((r) => ({
        id: r.id,
        assetTag: r.asset_tag,
        category: r.category,
        model: r.model,
        status: r.status,
        assigneeId: r.assignee_id,
        assigneeName: r.assignee_name,
        assigneeEmail: r.assignee_email,
      })),
    };
  }

  // --- 8. Decommission (FR-135 #8, FR-155/156, NFR-207) -------------------------

  async decommission(
    query: DecommissionReportQuery,
    callerRole: string,
  ): Promise<DecommissionReport> {
    const clauses: string[] = [];
    const params: unknown[] = [];
    const add = (clause: string, value: unknown): void => {
      params.push(value);
      clauses.push(clause.replace('?', `$${params.length}`));
    };
    if (query.category) add('a.category = ?', query.category);
    if (query.decommissionType) add('d.decommission_type = ?', query.decommissionType);
    if (query.decommissionedAfter) add('d.decommission_date >= ?', query.decommissionedAfter);
    if (query.decommissionedBefore) add('d.decommission_date <= ?', query.decommissionedBefore);
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

    // Gain/loss columns per FR-155: all derived from the *frozen* book
    // value — never recomputed from current settings.
    const res = await this.prisma.query(
      `SELECT d.id, ${ASSET_TAG_SQL} AS asset_tag, a.category, a.model,
              d.decommission_type, d.decommission_date::text AS decommission_date,
              COALESCE(d.sale_date, d.disposal_date, d.writeoff_date)::text AS event_date,
              d.book_value_at_decommission::text AS book_value,
              d.sale_price::text AS sale_price,
              CASE WHEN d.decommission_type = 'SOLD'
                   THEN ROUND(d.sale_price - d.book_value_at_decommission, 2)::text
              END AS gain_loss,
              d.disposal_cost::text AS disposal_cost,
              CASE WHEN d.decommission_type = 'DISPOSED'
                   THEN ROUND(d.book_value_at_decommission + d.disposal_cost, 2)::text
              END AS total_loss,
              CASE WHEN d.decommission_type = 'WRITTEN_OFF'
                   THEN d.book_value_at_decommission::text
              END AS writeoff_loss,
              d.buyer_name, d.buyer_email, d.buyer_phone, d.buyer_address,
              d.disposal_company, d.data_destruction
       FROM decommissions d
       JOIN assets a ON a.id = d.asset_id
       ${where}
       ORDER BY ${orderBy(query.sort, 'd.id')}`,
      params,
    );

    interface Row {
      id: string;
      asset_tag: string;
      category: DecommissionReport['rows'][number]['category'];
      model: string;
      decommission_type: DecommissionReport['rows'][number]['decommissionType'];
      decommission_date: string;
      event_date: string;
      book_value: string;
      sale_price: string | null;
      gain_loss: string | null;
      disposal_cost: string | null;
      total_loss: string | null;
      writeoff_loss: string | null;
      buyer_name: string | null;
      buyer_email: string | null;
      buyer_phone: string | null;
      buyer_address: string | null;
      disposal_company: string | null;
      data_destruction: string | null;
    }

    // NFR-207 / D§14a: View Only responses omit buyer contact fields
    // entirely (email/phone/address; name is additionally dropped from
    // CSV exports by the controller's column list).
    const redact = callerRole === 'VIEW_ONLY';
    const rows = (res.rows as Row[]).map((r) => ({
      id: r.id,
      assetTag: r.asset_tag,
      category: r.category,
      model: r.model,
      decommissionType: r.decommission_type,
      decommissionDate: r.decommission_date,
      eventDate: r.event_date,
      bookValueAtDecommission: r.book_value,
      salePrice: r.sale_price,
      gainLoss: r.gain_loss,
      disposalCost: r.disposal_cost,
      totalLoss: r.total_loss,
      writeoffLoss: r.writeoff_loss,
      ...(redact
        ? {}
        : {
            buyerName: r.buyer_name,
            buyerEmail: r.buyer_email,
            buyerPhone: r.buyer_phone,
            buyerAddress: r.buyer_address,
          }),
      disposalCompany: r.disposal_company,
      dataDestruction: r.data_destruction,
    }));
    return { rows, total: rows.length };
  }
}

export const REPORT_CATEGORIES = ASSET_CATEGORIES;
