/**
 * P7-04 AC (FR-135/136/137, D§11.4): report pages share the DataTable + one
 * chart; filter + sort + CSV export are covered on two representative
 * reports (value, decommission); filter/sort state lives in URL params and
 * survives navigate-away-and-back (FR-137). Report figures themselves are
 * integration-tested (P7-03) — this layer covers the UI wiring (AGENTS §6).
 */
import { test, expect, type Page } from '@playwright/test';

const HR_ME = {
  id: 'user-1',
  email: 'hr@example.com',
  displayName: 'HR Admin',
  role: 'HR_ADMIN',
  preferences: { theme: 'system', emailNotifications: true },
};

const VALUE_REPORT = {
  rows: [
    {
      id: '00000000-0000-7000-8000-000000000001',
      assetTag: 'AST-000001',
      category: 'LAPTOP',
      model: 'ThinkPad T14',
      purchaseDate: '2025-01-15',
      price: '1500.00',
      currentValue: '875.00',
    },
    {
      id: '00000000-0000-7000-8000-000000000002',
      assetTag: 'AST-000002',
      category: 'SMARTPHONE',
      model: 'Pixel 9',
      purchaseDate: '2025-06-01',
      price: '800.00',
      currentValue: '511.11',
    },
  ],
  categoryTotals: [
    { category: 'SMARTPHONE', count: 1, originalValue: '800.00', currentValue: '511.11' },
    { category: 'LAPTOP', count: 1, originalValue: '1500.00', currentValue: '875.00' },
  ],
  grandTotal: { count: 2, originalValue: '2300.00', currentValue: '1386.11' },
};

const DECOMMISSION_REPORT = {
  rows: [
    {
      id: '00000000-0000-7000-8000-00000000000a',
      assetTag: 'AST-000010',
      category: 'LAPTOP',
      model: 'ThinkPad X1',
      decommissionType: 'SOLD',
      decommissionDate: '2026-05-01',
      eventDate: '2026-05-01',
      bookValueAtDecommission: '400.00',
      salePrice: '500.00',
      gainLoss: '100.00',
      disposalCost: null,
      totalLoss: null,
      writeoffLoss: null,
      buyerName: 'Bob Buyer',
      buyerEmail: 'bob@example.com',
      buyerPhone: null,
      buyerAddress: null,
      disposalCompany: null,
      dataDestruction: null,
    },
    {
      id: '00000000-0000-7000-8000-00000000000b',
      assetTag: 'AST-000011',
      category: 'TABLET',
      model: 'iPad Air',
      decommissionType: 'WRITTEN_OFF',
      decommissionDate: '2026-04-01',
      eventDate: '2026-03-28',
      bookValueAtDecommission: '250.00',
      salePrice: null,
      gainLoss: null,
      disposalCost: null,
      totalLoss: null,
      writeoffLoss: '250.00',
      buyerName: null,
      buyerEmail: null,
      buyerPhone: null,
      buyerAddress: null,
      disposalCompany: null,
      dataDestruction: null,
    },
  ],
  total: 2,
};

const EMPTY_SUMMARY = {
  totals: { assetCount: 0, originalValue: '0.00', currentValue: '0.00' },
  byCategory: [],
  byStatus: [],
  inactiveAssignees: { count: 0, assets: [] },
};
const EMPTY_CHARTS = { valueOverTime: [], byCategory: [], ageHistogram: [], expirations: [] };

const CSV_HEADERS = {
  'content-type': 'text/csv; charset=utf-8',
  'content-disposition': 'attachment; filename="report.csv"',
};

async function mockApi(page: Page): Promise<{
  lastQuery: (key: string) => URLSearchParams | undefined;
}> {
  const queries = new Map<string, URLSearchParams>();
  await page.route('**/api/v1/me', (route) => route.fulfill({ json: HR_ME }));
  await page.route('**/healthz', (route) => route.fulfill({ json: { status: 'ok' } }));
  await page.route('**/api/v1/notifications**', (route) =>
    route.fulfill({ json: { items: [], total: 0, page: 1, pageSize: 100, openCount: 0 } }),
  );
  await page.route('**/api/v1/dashboard/summary', (route) =>
    route.fulfill({ json: EMPTY_SUMMARY }),
  );
  await page.route('**/api/v1/dashboard/charts', (route) => route.fulfill({ json: EMPTY_CHARTS }));
  await page.route('**/api/v1/manufacturers', (route) => route.fulfill({ json: { items: [] } }));
  await page.route('**/api/v1/assets?*', (route) =>
    route.fulfill({ json: { items: [], page: 1, pageSize: 25, totalItems: 0, totalPages: 0 } }),
  );
  for (const [key, body] of [
    ['value', VALUE_REPORT],
    ['decommission', DECOMMISSION_REPORT],
  ] as const) {
    await page.route(`**/api/v1/reports/${key}*`, (route) => {
      const params = new URL(route.request().url()).searchParams;
      queries.set(key, params);
      if (params.get('format') === 'csv') {
        void route.fulfill({ headers: CSV_HEADERS, body: 'assetTag\r\nAST-000001\r\n' });
      } else {
        void route.fulfill({ json: body });
      }
    });
  }
  return { lastQuery: (key) => queries.get(key) };
}

test('reports index lists all eight reports and links through (FR-135)', async ({ page }) => {
  await mockApi(page);
  await page.goto('/reports');

  for (const key of [
    'inventory',
    'value',
    'age',
    'depreciation',
    'warranty',
    'lifecycle',
    'assignment',
    'decommission',
  ]) {
    await expect(page.getByTestId(`report-card-${key}`)).toBeVisible();
  }

  await page.getByTestId('report-card-value').click();
  await expect(page).toHaveURL(/\/reports\/value$/);
  await expect(page.getByRole('heading', { name: 'Asset value report' })).toBeVisible();
});

test('value report: table, chart, totals, filter, sort, export (FR-135/136, P7-04 AC)', async ({
  page,
}) => {
  const api = await mockApi(page);
  await page.goto('/reports/value');

  // Shared shell: DataTable rows, one chart (FR-136), totals section.
  await expect(page.getByRole('table').first()).toContainText('AST-000001');
  await expect(page.getByTestId('report-chart').locator('svg').first()).toBeVisible({
    timeout: 10_000,
  });
  await expect(page.getByTestId('value-totals')).toContainText('Grand total');
  await expect(page.getByTestId('value-totals')).toContainText('$1,386.11');

  // Filter: category select serializes to the URL and the API query (D§11.4).
  await page.getByLabel('Category').selectOption('LAPTOP');
  await expect(page).toHaveURL(/category=LAPTOP/);
  await expect.poll(() => api.lastQuery('value')?.get('category')).toBe('LAPTOP');

  // Sort: clicking a whitelisted column header updates URL + API sort param.
  await page.getByRole('button', { name: /Current value/ }).click();
  await expect(page).toHaveURL(/sort=currentValue%3Aasc|sort=currentValue:asc/);
  await expect.poll(() => api.lastQuery('value')?.get('sort')).toBe('currentValue:asc');

  // Export: the CSV link carries the current filter/sort state + format=csv
  // (anchor downloads bypass route interception, so assert the href).
  const href = await page.getByTestId('export-csv').getAttribute('href');
  const csvQuery = new URLSearchParams(href?.split('?')[1]);
  expect(href).toContain('/api/v1/reports/value?');
  expect(csvQuery.get('format')).toBe('csv');
  expect(csvQuery.get('category')).toBe('LAPTOP');
  expect(csvQuery.get('sort')).toBe('currentValue:asc');
  const downloadPromise = page.waitForEvent('download');
  await page.getByTestId('export-csv').click();
  await downloadPromise;
});

test('decommission report: filter, sort, export, gain/loss columns (FR-135 #8)', async ({
  page,
}) => {
  const api = await mockApi(page);
  await page.goto('/reports/decommission');

  // Gain/loss figures rendered from decimal strings (FR-155/156).
  const table = page.getByRole('table').first();
  await expect(table).toContainText('$100.00');
  await expect(table).toContainText('Bob Buyer');
  await expect(table).toContainText('Written off');

  // Report-specific filter whitelist: decommission type.
  await page.getByLabel('Type').selectOption('WRITTEN_OFF');
  await expect(page).toHaveURL(/decommissionType=WRITTEN_OFF/);
  await expect
    .poll(() => api.lastQuery('decommission')?.get('decommissionType'))
    .toBe('WRITTEN_OFF');

  // Sort toggle: default decommissionDate:desc → clicking flips to asc.
  await page.getByRole('button', { name: /Date/ }).click();
  await expect.poll(() => api.lastQuery('decommission')?.get('sort')).toBe('decommissionDate:asc');

  // Export carries the filter (href assertion; downloads bypass routes).
  const href = await page.getByTestId('export-csv').getAttribute('href');
  const csvQuery = new URLSearchParams(href?.split('?')[1]);
  expect(href).toContain('/api/v1/reports/decommission?');
  expect(csvQuery.get('format')).toBe('csv');
  expect(csvQuery.get('decommissionType')).toBe('WRITTEN_OFF');
  const downloadPromise = page.waitForEvent('download');
  await page.getByTestId('export-csv').click();
  await downloadPromise;
});

test('report filter/sort state survives navigate-away-and-back (FR-137)', async ({ page }) => {
  await mockApi(page);
  await page.goto('/reports/value');

  await page.getByLabel('Category').selectOption('LAPTOP');
  await page.getByRole('button', { name: /Current value/ }).click();
  await expect(page).toHaveURL(/category=LAPTOP/);

  // Navigate away within the session, then back.
  await page.getByRole('link', { name: 'Assets' }).click();
  await expect(page).toHaveURL(/\/assets/);
  await page.goBack();

  // URL params, filter control, and sort indicator are all restored.
  await expect(page).toHaveURL(/category=LAPTOP/);
  await expect(page).toHaveURL(/sort=currentValue%3Aasc|sort=currentValue:asc/);
  await expect(page.getByLabel('Category')).toHaveValue('LAPTOP');
  await expect(page.getByRole('button', { name: /Current value/ })).toHaveAttribute(
    'aria-sort',
    'ascending',
  );
});
