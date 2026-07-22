/**
 * Report state ↔ URL query params (FR-137, D§11.4): filter values only —
 * never tokens or other users' session IDs. Each report declares its
 * whitelisted filter fields and sort columns (mirroring the server's
 * `.strict()` query schemas, D§6.1); anything else in the URL is ignored,
 * and the same strings feed the API query unchanged.
 */

export interface SelectOption {
  value: string;
  label: string;
}

export type FilterFieldDef =
  | { key: string; label: string; kind: 'select'; options: SelectOption[] }
  | { key: string; label: string; kind: 'manufacturer' }
  | { key: string; label: string; kind: 'date' }
  | { key: string; label: string; kind: 'number'; min: number; max: number };

export interface ReportParamsConfig {
  filters: FilterFieldDef[];
  sortable: readonly string[];
  defaultSort: string;
}

export interface ReportParams {
  filters: Record<string, string>;
  sort: string;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValid(field: FilterFieldDef, value: string): boolean {
  switch (field.kind) {
    case 'select':
      return field.options.some((o) => o.value === value);
    case 'manufacturer':
      return UUID_RE.test(value);
    case 'date':
      return DATE_RE.test(value);
    case 'number': {
      const n = Number(value);
      return Number.isInteger(n) && n >= field.min && n <= field.max;
    }
  }
}

export function parseReportParams(
  config: ReportParamsConfig,
  searchParams: URLSearchParams,
): ReportParams {
  const filters: Record<string, string> = {};
  for (const field of config.filters) {
    const value = searchParams.get(field.key);
    if (value && isValid(field, value)) filters[field.key] = value;
  }
  const sortValues = new Set(config.sortable.flatMap((c) => [`${c}:asc`, `${c}:desc`]));
  const sort = searchParams.get('sort');
  return {
    filters,
    sort: sort && sortValues.has(sort) ? sort : config.defaultSort,
  };
}

/** URL form: defaults omitted so a pristine report is just its path. */
export function serializeReportParams(
  config: ReportParamsConfig,
  params: ReportParams,
): URLSearchParams {
  const searchParams = new URLSearchParams();
  for (const field of config.filters) {
    const value = params.filters[field.key];
    if (value) searchParams.set(field.key, value);
  }
  if (params.sort !== config.defaultSort) searchParams.set('sort', params.sort);
  return searchParams;
}

/** API form: sort always explicit (whitelisted enum server-side). */
export function toReportApiQuery(config: ReportParamsConfig, params: ReportParams): string {
  const query = serializeReportParams(config, params);
  if (config.sortable.length > 0) query.set('sort', params.sort);
  return query.toString();
}
