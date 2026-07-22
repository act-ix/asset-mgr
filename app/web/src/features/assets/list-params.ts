import { ASSET_CATEGORIES, ASSET_STATUSES, type AssetCategory, type AssetStatus } from './types';

/**
 * Asset-list state ↔ URL query params (FR-137, D§11.4): filter values only
 * — never tokens or other users' session IDs. Defaults are omitted from
 * the URL so a pristine list is just `/assets`; the same strings feed the
 * server's whitelisted query params (D§6.1) unchanged.
 */

export const SORTABLE_COLUMNS = [
  'assetTag',
  'model',
  'category',
  'status',
  'purchaseDate',
  'createdAt',
] as const;

export interface AssetListParams {
  page: number;
  pageSize: number;
  category?: AssetCategory;
  status?: AssetStatus;
  manufacturerId?: string;
  search?: string;
  purchasedAfter?: string;
  purchasedBefore?: string;
  sort: string;
}

export const DEFAULT_PARAMS: AssetListParams = { page: 1, pageSize: 25, sort: 'createdAt:desc' };

const SORT_VALUES = new Set(
  SORTABLE_COLUMNS.flatMap((column) => [`${column}:asc`, `${column}:desc`]),
);

export function parseListParams(searchParams: URLSearchParams): AssetListParams {
  const params: AssetListParams = { ...DEFAULT_PARAMS };

  const page = Number(searchParams.get('page'));
  if (Number.isInteger(page) && page >= 1) params.page = page;
  const pageSize = Number(searchParams.get('pageSize'));
  if (Number.isInteger(pageSize) && pageSize >= 1 && pageSize <= 100) params.pageSize = pageSize;

  const category = searchParams.get('category');
  if ((ASSET_CATEGORIES as readonly string[]).includes(category ?? '')) {
    params.category = category as AssetCategory;
  }
  const status = searchParams.get('status');
  if ((ASSET_STATUSES as readonly string[]).includes(status ?? '')) {
    params.status = status as AssetStatus;
  }
  const manufacturerId = searchParams.get('manufacturerId');
  if (manufacturerId) params.manufacturerId = manufacturerId;
  const search = searchParams.get('search');
  if (search?.trim()) params.search = search.trim().slice(0, 100);
  for (const key of ['purchasedAfter', 'purchasedBefore'] as const) {
    const value = searchParams.get(key);
    if (value && /^\d{4}-\d{2}-\d{2}$/.test(value)) params[key] = value;
  }
  const sort = searchParams.get('sort');
  if (sort && SORT_VALUES.has(sort)) params.sort = sort;

  return params;
}

export function serializeListParams(params: AssetListParams): URLSearchParams {
  const searchParams = new URLSearchParams();
  if (params.page !== DEFAULT_PARAMS.page) searchParams.set('page', String(params.page));
  if (params.pageSize !== DEFAULT_PARAMS.pageSize) {
    searchParams.set('pageSize', String(params.pageSize));
  }
  for (const key of [
    'category',
    'status',
    'manufacturerId',
    'search',
    'purchasedAfter',
    'purchasedBefore',
  ] as const) {
    const value = params[key];
    if (value) searchParams.set(key, value);
  }
  if (params.sort !== DEFAULT_PARAMS.sort) searchParams.set('sort', params.sort);
  return searchParams;
}

/** The API query string for a given list state (whitelisted params only). */
export function toApiQuery(params: AssetListParams): string {
  const query = serializeListParams(params);
  // The API wants explicit paging even when the URL omits defaults.
  query.set('page', String(params.page));
  query.set('pageSize', String(params.pageSize));
  query.set('sort', params.sort);
  return query.toString();
}
