/**
 * TypeScript mirror of the depreciation SQL (P4-05, FR-111, D§5.3). Exists
 * solely for unit-test parity (AC-02/12/13) — the SQL in
 * `depreciation-sql.ts` is authoritative. Mirrors Postgres exactly:
 *
 * - `monthsElapsed` reproduces `age()` calendar semantics (complete
 *   months; a day-of-month borrow drops the partial month).
 * - All arithmetic is exact rational over bigints — never floats
 *   (AGENTS §4) — with one round at the end: half away from zero to
 *   cents, matching NUMERIC(12,2) `ROUND(x, 2)`.
 */

export interface EffectiveParams {
  /** Useful life in months (FR-112: 1–120; global default 36, DEC-01). */
  lifeMonths: number;
  /** 'FIXED_USD' value ≥ 0, or 'PERCENT' of purchase price 0–100. */
  residualType: 'FIXED_USD' | 'PERCENT';
  /** Decimal string, e.g. "150.00" or "12.5" (percent). */
  residualValue: string;
}

/** Parse a non-negative decimal string to an exact scaled bigint. */
function toScaled(decimal: string, scale: number): bigint {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(decimal);
  if (!match) throw new Error(`not a non-negative decimal: ${decimal}`);
  const [, whole, frac = ''] = match;
  if (frac.length > scale) throw new Error(`more than ${scale} decimal places: ${decimal}`);
  return BigInt(whole + frac.padEnd(scale, '0'));
}

/** Round an exact rational n/d (d > 0) half away from zero to an integer —
 *  Postgres NUMERIC rounding semantics. */
function roundHalfAwayFromZero(n: bigint, d: bigint): bigint {
  const sign = n < 0n ? -1n : 1n;
  const abs = n < 0n ? -n : n;
  return (sign * (2n * abs + d)) / (2n * d);
}

/**
 * Complete months between purchase and compute date, matching Postgres
 * `EXTRACT(YEAR FROM age(c, p)) * 12 + EXTRACT(MONTH FROM age(c, p))`:
 * the calendar month difference, minus one when the compute day-of-month
 * is before the purchase day-of-month (age() borrows days).
 */
export function monthsElapsed(purchaseDate: string, computeDate: string): number {
  const [py, pm, pd] = purchaseDate.split('-').map(Number);
  const [cy, cm, cd] = computeDate.split('-').map(Number);
  let months = (cy - py) * 12 + (cm - pm);
  if (cd < pd) months -= 1;
  return months;
}

/**
 * FR-111 straight-line value at `monthsElapsedCount` months, as a 2-dp
 * decimal string. Callers guarantee months ≥ 0 (future purchase dates are
 * rejected at the API boundary, FR-110) — negative input mirrors the SQL
 * (no clamp) so parity holds on the full domain.
 */
export function depreciatedValue(
  price: string,
  params: EffectiveParams,
  monthsElapsedCount: number,
): string {
  if (!Number.isInteger(params.lifeMonths) || params.lifeMonths < 1) {
    throw new Error(`useful life must be a positive integer, got ${params.lifeMonths}`);
  }
  const priceCents = toScaled(price, 2);
  // Residual as an exact rational in cents: fixed → value; percent →
  // price × pct / 100 against this asset's price (D§5.5). Percent carries
  // up to 2 dp, so scale by 10^4 and divide by 10^6 total.
  const residualScaled = toScaled(params.residualValue, 4); // ×10^4
  const [resNum, resDen] =
    params.residualType === 'PERCENT'
      ? [priceCents * residualScaled, 1_000_000n] // cents × pct×10^4 / (100 × 10^4)
      : [residualScaled, 100n]; // ×10^4 → cents = /100

  const L = BigInt(params.lifeMonths);
  const m = BigInt(Math.min(monthsElapsedCount, params.lifeMonths));

  // value = price − (price − R) × m / L, over common denominator resDen × L.
  const numerator = priceCents * resDen * L - (priceCents * resDen - resNum) * m;
  const denominator = resDen * L;
  const cents = roundHalfAwayFromZero(numerator, denominator);

  const abs = cents < 0n ? -cents : cents;
  const sign = cents < 0n ? '-' : '';
  return `${sign}${abs / 100n}.${(abs % 100n).toString().padStart(2, '0')}`;
}

/** Convenience: value as of a compute date (live views, freezes, horizons). */
export function depreciatedValueAt(
  price: string,
  params: EffectiveParams,
  purchaseDate: string,
  computeDate: string,
): string {
  return depreciatedValue(price, params, monthsElapsed(purchaseDate, computeDate));
}

/** Lifecycle end date (DEC-07): purchase date + global lifecycle months,
 *  schedule-independent. Matches Postgres `date + make_interval(months)`
 *  (month arithmetic clamps to the target month's last day). */
export function lifecycleEndDate(purchaseDate: string, lifecycleMonths: number): string {
  const [y, m, d] = purchaseDate.split('-').map(Number);
  const totalMonths = y * 12 + (m - 1) + lifecycleMonths;
  const ty = Math.floor(totalMonths / 12);
  const tm = totalMonths % 12; // 0-based
  const lastDay = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate();
  const td = Math.min(d, lastDay);
  return `${String(ty).padStart(4, '0')}-${String(tm + 1).padStart(2, '0')}-${String(td).padStart(2, '0')}`;
}
