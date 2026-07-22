/**
 * FR-137/D§11.4: list state round-trips through URL params; defaults are
 * omitted; unknown or invalid values fall back to defaults (never crash a
 * shared link).
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_PARAMS, parseListParams, serializeListParams, toApiQuery } from './list-params';

describe('asset list URL state (FR-137)', () => {
  it('round-trips a full filter set', () => {
    const params = {
      page: 3,
      pageSize: 50,
      category: 'LAPTOP' as const,
      status: 'ASSIGNED' as const,
      manufacturerId: 'f3b0f1a0-0000-7000-8000-000000000000',
      search: 'thinkpad',
      purchasedAfter: '2025-01-01',
      purchasedBefore: '2025-12-31',
      sort: 'model:asc',
    };
    expect(parseListParams(serializeListParams(params))).toEqual(params);
  });

  it('omits defaults from the URL — a pristine list is just /assets', () => {
    expect(serializeListParams({ ...DEFAULT_PARAMS }).toString()).toBe('');
  });

  it('ignores unknown or invalid values instead of crashing shared links', () => {
    const dirty = new URLSearchParams(
      'category=TOASTER&status=BROKEN&page=-2&pageSize=9999&sort=price:asc&purchasedAfter=nonsense',
    );
    expect(parseListParams(dirty)).toEqual(DEFAULT_PARAMS);
  });

  it('the API query always carries explicit paging and sort', () => {
    const query = new URLSearchParams(toApiQuery({ ...DEFAULT_PARAMS }));
    expect(query.get('page')).toBe('1');
    expect(query.get('pageSize')).toBe('25');
    expect(query.get('sort')).toBe('createdAt:desc');
  });
});
