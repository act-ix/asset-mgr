/**
 * P4-05 boundary unit tests (FR-111, DEC-01/02, AC-02/AC-12/AC-13).
 * Cases derive from the FR-111 Verify line: months 0 / L−1 / L / L+1 for
 * default and changed settings, nonzero residuals (fixed and percent per
 * parameter source), month arithmetic edge cases. SQL parity is proven
 * separately in test/integration/depreciation-parity.integration.ts.
 */
import {
  depreciatedValue,
  depreciatedValueAt,
  EffectiveParams,
  lifecycleEndDate,
  monthsElapsed,
} from './depreciation';

const global36: EffectiveParams = {
  lifeMonths: 36,
  residualType: 'FIXED_USD',
  residualValue: '0.00',
};

describe('depreciatedValue (P4-05, FR-111 / D§5.3)', () => {
  describe('boundary months 0 / L−1 / L / L+1 — default settings (L=36, R=$0, DEC-01/02)', () => {
    const price = '3600.00';
    it.each([
      [0, '3600.00'], // untouched at purchase
      [35, '100.00'], // one month of value left
      [36, '0.00'], // fully depreciated at L
      [37, '0.00'], // floors at residual past L
      [400, '0.00'],
    ])('month %i → %s', (months, expected) => {
      expect(depreciatedValue(price, global36, months)).toBe(expected);
    });

    it('reduces to the v1.0 formula max(0, price × (36 − m) / 36) for defaults', () => {
      for (const m of [0, 1, 12, 18, 35, 36, 48]) {
        const v10 = Math.max(0, (3600 * (36 - m)) / 36).toFixed(2);
        expect(depreciatedValue(price, global36, m)).toBe(v10);
      }
    });
  });

  describe('changed settings (AC-12: parameters, never hard-coded 36/$0)', () => {
    const l24: EffectiveParams = {
      lifeMonths: 24,
      residualType: 'FIXED_USD',
      residualValue: '0.00',
    };
    it.each([
      [0, '1200.00'],
      [23, '50.00'],
      [24, '0.00'],
      [25, '0.00'],
    ])('L=24: month %i → %s', (months, expected) => {
      expect(depreciatedValue('1200.00', l24, months)).toBe(expected);
    });
  });

  describe('nonzero residuals per parameter source (AC-13)', () => {
    it('fixed USD residual floors the value at R', () => {
      const params: EffectiveParams = {
        lifeMonths: 36,
        residualType: 'FIXED_USD',
        residualValue: '150.00',
      };
      expect(depreciatedValue('1230.00', params, 0)).toBe('1230.00');
      expect(depreciatedValue('1230.00', params, 35)).toBe('180.00'); // 1230 − 1080×35/36
      expect(depreciatedValue('1230.00', params, 36)).toBe('150.00');
      expect(depreciatedValue('1230.00', params, 37)).toBe('150.00');
    });

    it('percent residual converts against the asset price (D§5.5) — differs per asset', () => {
      const pct10: EffectiveParams = {
        lifeMonths: 36,
        residualType: 'PERCENT',
        residualValue: '10',
      };
      expect(depreciatedValue('2000.00', pct10, 36)).toBe('200.00');
      expect(depreciatedValue('500.00', pct10, 36)).toBe('50.00');
      // Fractional percent stays exact: 12.5% of 999.99 = 124.99875 → 125.00
      const pctFrac: EffectiveParams = {
        lifeMonths: 36,
        residualType: 'PERCENT',
        residualValue: '12.5',
      };
      expect(depreciatedValue('999.99', pctFrac, 36)).toBe('125.00');
    });

    it('the same formula serves every parameter source — only L/R differ (AC-13)', () => {
      // Asset-level schedule beats category beats global: the resolution
      // (P4-09) picks WHICH params arrive here; value depends only on them.
      const asset: EffectiveParams = {
        lifeMonths: 48,
        residualType: 'FIXED_USD',
        residualValue: '100.00',
      };
      const category: EffectiveParams = {
        lifeMonths: 24,
        residualType: 'PERCENT',
        residualValue: '5',
      };
      expect(depreciatedValue('1000.00', asset, 24)).toBe('550.00'); // 1000 − 900×24/48
      expect(depreciatedValue('1000.00', category, 24)).toBe('50.00'); // at L → 5%
      expect(depreciatedValue('1000.00', global36, 24)).toBe('333.33'); // 1000×12/36
    });
  });

  describe('numeric edges', () => {
    it('rounds half away from zero to cents (NUMERIC semantics)', () => {
      // 100 − 100×1/3 = 66.666… → 66.67; 100×1/32 steps: 0.03125 → 0.03
      expect(
        depreciatedValue(
          '100.00',
          { lifeMonths: 3, residualType: 'FIXED_USD', residualValue: '0.00' },
          1,
        ),
      ).toBe('66.67');
      expect(
        depreciatedValue(
          '0.05',
          { lifeMonths: 2, residualType: 'FIXED_USD', residualValue: '0.00' },
          1,
        ),
      ).toBe('0.03'); // 0.025 rounds away from zero
    });

    it('a fixed residual above price appreciates toward R — formula verbatim, no clamp (parity)', () => {
      const params: EffectiveParams = {
        lifeMonths: 10,
        residualType: 'FIXED_USD',
        residualValue: '200.00',
      };
      expect(depreciatedValue('100.00', params, 10)).toBe('200.00');
    });

    it('rejects invalid useful life and malformed money', () => {
      expect(() =>
        depreciatedValue(
          '100.00',
          { lifeMonths: 0, residualType: 'FIXED_USD', residualValue: '0' },
          1,
        ),
      ).toThrow(/useful life/);
      expect(() => depreciatedValue('1,000.00', global36, 1)).toThrow(/decimal/);
      expect(() => depreciatedValue('100.999', global36, 1)).toThrow(/decimal places/);
    });
  });
});

describe('monthsElapsed — Postgres age() calendar semantics', () => {
  it.each([
    ['2025-01-15', '2025-01-15', 0],
    ['2025-01-15', '2025-02-14', 0], // one day short of a month
    ['2025-01-15', '2025-02-15', 1],
    ['2025-01-31', '2025-02-28', 0], // Feb has no 31st: 28 < 31 borrows
    ['2025-01-31', '2025-03-01', 1], // age() = 1 mon 1 day
    ['2025-03-31', '2025-04-30', 0], // 30 < 31 borrows (age() = 30 days)
    ['2024-02-29', '2025-02-28', 11], // leap anniversary not yet reached
    ['2024-02-29', '2025-03-01', 12],
    ['2022-06-15', '2025-06-15', 36],
    ['2025-06-15', '2025-06-14', -1], // future purchase → negative (API rejects upstream)
  ])('%s → %s = %i months', (purchase, compute, expected) => {
    expect(monthsElapsed(purchase, compute)).toBe(expected);
  });

  it('drives depreciatedValueAt with an injectable compute date (live/freeze/horizon)', () => {
    // Refurbished purchase: condition never enters the formula (FR-111).
    expect(depreciatedValueAt('3600.00', global36, '2022-06-15', '2025-06-14')).toBe('100.00');
    expect(depreciatedValueAt('3600.00', global36, '2022-06-15', '2025-06-15')).toBe('0.00');
  });
});

describe('lifecycleEndDate (DEC-07: schedule-independent)', () => {
  it.each([
    ['2025-06-15', 36, '2028-06-15'],
    ['2025-01-31', 1, '2025-02-28'], // clamps to month end
    ['2024-11-30', 3, '2025-02-28'],
    ['2023-11-30', 3, '2024-02-29'], // leap February
    ['2025-01-15', 24, '2027-01-15'],
  ])('%s + %i months → %s', (purchase, months, expected) => {
    expect(lifecycleEndDate(purchase, months)).toBe(expected);
  });
});
