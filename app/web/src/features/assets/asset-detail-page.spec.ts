import { describe, expect, it } from 'vitest';
import { formatAge } from './asset-detail-page';

describe('formatAge (FR-111 computed age display)', () => {
  it('renders plain months under a year', () => {
    expect(formatAge(0)).toBe('0 months');
    expect(formatAge(1)).toBe('1 month');
    expect(formatAge(11)).toBe('11 months');
  });

  it('adds the year breakdown from 12 months up', () => {
    expect(formatAge(12)).toBe('12 months (1 yr)');
    expect(formatAge(14)).toBe('14 months (1 yr 2 mo)');
    expect(formatAge(36)).toBe('36 months (3 yr)');
    expect(formatAge(37)).toBe('37 months (3 yr 1 mo)');
  });
});
