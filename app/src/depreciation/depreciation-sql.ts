/**
 * The authoritative depreciation expression (P4-05, FR-111, D§5.3) —
 * straight-line: `price − (price − R) × min(months_elapsed, L) / L`,
 * which equals R once months_elapsed ≥ L.
 *
 * Implemented once as a SQL fragment used by every consumer (asset detail,
 * dashboard, reports, the FR-155 freeze); the TypeScript mirror in
 * `depreciation.ts` exists solely for unit-test parity (AC-02/12/13). The
 * SQL version is authoritative — if they ever disagree, SQL wins and the
 * mirror is the bug.
 *
 * `L` and `R` are the asset's *effective* schedule parameters: resolved by
 * the D§5.5 precedence join once P4-09 lands; until then callers bind the
 * FR-180 #5 global settings (`lifecycle_months`, `residual_value` from
 * app_settings — never hard-coded, DEC-01/02).
 */

export interface DepreciationSqlRefs {
  /** NUMERIC(12,2) purchase price, e.g. `p.price`. */
  price: string;
  /** Effective residual in USD (NUMERIC), e.g. `eff.residual_usd`. */
  residualUsd: string;
  /** Effective useful life in months (INT), e.g. `eff.life_months`. */
  lifeMonths: string;
  /** Injectable compute date (D§5.3): `CURRENT_DATE` for live views, a
   *  horizon date for FR-135 #4 projections, the event date for the
   *  FR-155 freeze. E.g. a `$n::date` placeholder. */
  computeDate: string;
  /** DATE purchase date, e.g. `p.purchase_date`. */
  purchaseDate: string;
}

/** Complete months elapsed, exactly as D§5.3 writes it (Postgres `age()`
 *  calendar semantics: the day-of-month borrow drops a partial month). */
export const monthsElapsedSql = (
  refs: Pick<DepreciationSqlRefs, 'computeDate' | 'purchaseDate'>,
): string =>
  `(EXTRACT(YEAR FROM age(${refs.computeDate}, ${refs.purchaseDate})) * 12
    + EXTRACT(MONTH FROM age(${refs.computeDate}, ${refs.purchaseDate})))`;

/** The D§5.3 expression, verbatim apart from identifier binding. Yields a
 *  NUMERIC; consumers round to 2 dp at the presentation/freeze edge. */
export const depreciationSql = (refs: DepreciationSqlRefs): string =>
  `${refs.price} - (${refs.price} - ${refs.residualUsd}) * LEAST(${refs.lifeMonths},
    ${monthsElapsedSql(refs)}) / ${refs.lifeMonths}`;

/** Percent residuals convert against the asset's own price (D§5.5). */
export const residualUsdSql = (refs: {
  price: string;
  residualType: string;
  residualValue: string;
}): string =>
  `CASE ${refs.residualType}
     WHEN 'PERCENT' THEN ${refs.price} * ${refs.residualValue} / 100
     ELSE ${refs.residualValue}
   END`;

/** Lifecycle end date is schedule-independent (DEC-07): always the global
 *  `lifecycle_months` setting — never a schedule's useful life. */
export const lifecycleEndSql = (refs: { purchaseDate: string; lifecycleMonths: string }): string =>
  `(${refs.purchaseDate} + make_interval(months => ${refs.lifecycleMonths}))::date`;

/**
 * The D§5.5 effective-schedule resolution join (P4-09, FR-112 #3):
 * asset schedule → category schedule → global defaults, verbatim from the
 * design apart from identifier binding. Exposes `eff.life_months`,
 * `eff.residual_usd` (percent residuals converted against the asset's own
 * price), `eff.schedule_name`, `eff.schedule_source`. Archived schedules
 * still resolve for rows that reference them (defensive property, D§5.5).
 */
export const effectiveScheduleJoinSql = (refs: {
  /** Asset-level override FK, e.g. `a.depreciation_schedule_id`. */
  scheduleFk: string;
  /** Asset category column, e.g. `a.category`. */
  category: string;
  /** NUMERIC purchase price, e.g. `p.price`. */
  price: string;
  /** Global lifecycle_months placeholder, e.g. `$2::int` (FR-180 #5). */
  globalLifeMonths: string;
  /** Global residual_value placeholder, e.g. `$3::numeric` (FR-180 #5). */
  globalResidual: string;
}): string => `
  LEFT JOIN depreciation_schedules ds_asset
         ON ds_asset.id = ${refs.scheduleFk}
  LEFT JOIN category_schedule_assignments csa ON csa.category = ${refs.category}
  LEFT JOIN depreciation_schedules ds_cat ON ds_cat.id = csa.schedule_id
  CROSS JOIN LATERAL (
    SELECT
      COALESCE(ds_asset.useful_life_months, ds_cat.useful_life_months, ${refs.globalLifeMonths}) AS life_months,
      CASE COALESCE(ds_asset.residual_type, ds_cat.residual_type, 'FIXED_USD')
        WHEN 'PERCENT' THEN ${refs.price} *
          COALESCE(ds_asset.residual_value, ds_cat.residual_value, 0) / 100
        ELSE COALESCE(ds_asset.residual_value, ds_cat.residual_value, ${refs.globalResidual})
      END AS residual_usd,
      COALESCE(ds_asset.name, ds_cat.name, 'Global default') AS schedule_name,
      CASE WHEN ds_asset.id IS NOT NULL THEN 'ASSET'
           WHEN ds_cat.id   IS NOT NULL THEN 'CATEGORY'
           ELSE 'GLOBAL' END AS schedule_source
  ) eff`;
