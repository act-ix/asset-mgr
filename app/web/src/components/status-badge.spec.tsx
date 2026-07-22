/**
 * D§11.5 severity boundaries (P4-06 AC): red = expired/complete (strictly
 * before today), amber = within 90 days inclusive, green = otherwise.
 */
import { describe, expect, it } from 'vitest';
import { dateSeverity } from './status-badge';

const TODAY = '2026-07-21';

describe('dateSeverity (D§11.5)', () => {
  it('yesterday is red; today is amber (expiring, not yet expired)', () => {
    expect(dateSeverity('2026-07-20', TODAY)).toBe('red');
    expect(dateSeverity(TODAY, TODAY)).toBe('amber');
  });

  it('the 90-day boundary is amber; day 91 is green', () => {
    expect(dateSeverity('2026-10-19', TODAY)).toBe('amber'); // +90
    expect(dateSeverity('2026-10-20', TODAY)).toBe('green'); // +91
  });

  it('far dates are green; missing dates are neutral', () => {
    expect(dateSeverity('2030-01-01', TODAY)).toBe('green');
    expect(dateSeverity(null, TODAY)).toBe('neutral');
  });
});
