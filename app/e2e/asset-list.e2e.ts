/**
 * P4-06 AC (FR-112 #2, FR-137, D§11.4/11.5): filter state survives
 * navigate-away-and-back via URL params; badge colors follow the D§11.5
 * boundaries; bulk apply over a mixed selection surfaces skipped
 * decommissioned assets. API mocked with page.route (client-behavior spec;
 * server behavior is covered by the P4-04/P4-09 integration suites).
 */
import { test, expect, type Page } from '@playwright/test';

const HR_ME = {
  id: 'user-1',
  email: 'hr@example.com',
  displayName: 'HR Admin',
  role: 'HR_ADMIN',
  preferences: { theme: 'system', emailNotifications: true },
};

const iso = (offsetDays: number): string =>
  new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);

const asset = (n: number, overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: `00000000-0000-7000-8000-00000000000${n}`,
  assetTag: `AST-00000${n}`,
  category: 'LAPTOP',
  manufacturer: { id: '00000000-0000-7000-8000-0000000000aa', name: 'Lenovo' },
  manufacturerOther: null,
  model: `ThinkPad ${n}`,
  serialNumber: `SN-${n}`,
  status: 'IN_STOCK',
  currentCondition: 'GOOD',
  assignedTo: null,
  purchaseDate: '2025-01-15',
  price: '1200.00',
  warrantyType: 'MANUFACTURER',
  warrantyEndDate: iso(400), // green
  lifecycleEndDate: iso(400),
  createdAt: '2025-01-15T00:00:00.000Z',
  updatedAt: '2025-01-15T00:00:00.000Z',
  ...overrides,
});

const ASSETS = [
  asset(1),
  asset(2, {
    assetTag: 'AST-000002',
    warrantyEndDate: iso(-10), // expired → red
    lifecycleEndDate: iso(30), // within 90 d → amber
  }),
  asset(3, { status: 'DECOMMISSIONED', warrantyType: 'NONE', warrantyEndDate: null }),
];

async function mockApi(page: Page): Promise<{ lastListQuery: () => URLSearchParams }> {
  let lastQuery = new URLSearchParams();
  await page.route('**/api/v1/me', (route) => route.fulfill({ json: HR_ME }));
  await page.route('**/healthz', (route) => route.fulfill({ json: { status: 'ok' } }));
  // The P6-04 header bell polls notifications on every page.
  await page.route('**/api/v1/notifications**', (route) =>
    route.fulfill({ json: { items: [], total: 0, page: 1, pageSize: 1, openCount: 0 } }),
  );
  await page.route('**/api/v1/manufacturers', (route) =>
    route.fulfill({
      json: {
        items: [
          {
            id: '00000000-0000-7000-8000-0000000000aa',
            name: 'Lenovo',
            categories: ['LAPTOP', 'DESKTOP'],
          },
        ],
      },
    }),
  );
  await page.route('**/api/v1/schedules', (route) =>
    route.fulfill({
      json: {
        items: [
          {
            id: '00000000-0000-7000-8000-0000000000bb',
            name: 'Laptops 24mo',
            usefulLifeMonths: 24,
            archived: false,
          },
        ],
      },
    }),
  );
  await page.route('**/api/v1/assets?*', (route) => {
    const url = new URL(route.request().url());
    lastQuery = url.searchParams;
    const category = url.searchParams.get('category');
    const items = category ? ASSETS.filter((a) => a.category === category) : ASSETS;
    return route.fulfill({
      json: { items, page: 1, pageSize: 25, totalItems: items.length },
    });
  });
  await page.route('**/api/v1/assets/bulk/schedule', (route) => {
    const body = route.request().postDataJSON() as { assetIds: string[] };
    const results = body.assetIds.map((assetId) => ({
      assetId,
      outcome: assetId.endsWith('3') ? 'SKIPPED_DECOMMISSIONED' : 'APPLIED',
    }));
    return route.fulfill({
      json: {
        applied: results.filter((r) => r.outcome === 'APPLIED').length,
        skippedDecommissioned: results.filter((r) => r.outcome === 'SKIPPED_DECOMMISSIONED').length,
        results,
      },
    });
  });
  return { lastListQuery: () => lastQuery };
}

test('filter state serializes to the URL and survives navigate-away-and-back (FR-137)', async ({
  page,
}) => {
  const api = await mockApi(page);
  await page.goto('/assets');
  await expect(page.getByRole('link', { name: 'AST-000001' })).toBeVisible();

  await page.getByLabel('Category').selectOption('LAPTOP');
  await expect(page).toHaveURL(/category=LAPTOP/);
  await page.getByLabel('Status').selectOption('IN_STOCK');
  await expect(page).toHaveURL(/status=IN_STOCK/);
  expect(api.lastListQuery().get('category')).toBe('LAPTOP');

  // Navigate away…
  await page.getByRole('link', { name: 'Dashboard' }).click();
  await expect(page).toHaveURL(/\/$/);
  // …and back: browser history restores the filtered URL and the controls.
  await page.goBack();
  await expect(page).toHaveURL(/category=LAPTOP.*status=IN_STOCK|status=IN_STOCK.*category=LAPTOP/);
  await expect(page.getByLabel('Category')).toHaveValue('LAPTOP');
  await expect(page.getByLabel('Status')).toHaveValue('IN_STOCK');
});

test('badges follow the D§11.5 severity boundaries', async ({ page }) => {
  await mockApi(page);
  await page.goto('/assets');

  const rows = page.locator('tbody tr');
  await expect(rows).toHaveCount(3);
  // Asset 1: warranty + lifecycle far out → green.
  await expect(rows.nth(0).locator('[data-severity=green]')).toHaveCount(2);
  // Asset 2: expired warranty → red "Expired"; lifecycle within 90 d → amber.
  await expect(rows.nth(1).locator('[data-severity=red]')).toContainText('Expired');
  await expect(rows.nth(1).locator('[data-severity=amber]')).toHaveCount(1);
  // Asset 3: warranty None → neutral badge; decommissioned status chip red.
  await expect(rows.nth(2).locator('[data-severity=neutral]')).toContainText('None');
  await expect(rows.nth(2).locator('[data-severity=red]')).toContainText('Decommissioned');
});

test('bulk apply over a mixed selection surfaces skipped decommissioned assets (FR-112 #2)', async ({
  page,
}) => {
  await mockApi(page);
  await page.goto('/assets');

  await page.getByLabel('Select AST-000001').check();
  await page.getByLabel('Select AST-000002').check();
  await page.getByLabel('Select AST-000003').check();
  const toolbar = page.getByRole('toolbar', { name: 'Bulk actions' });
  await expect(toolbar).toContainText('3 selected');

  await toolbar.getByLabel('Depreciation schedule').selectOption({ label: 'Laptops 24mo (24 mo)' });
  await toolbar.getByRole('button', { name: 'Apply schedule' }).click();

  const status = page.getByRole('status');
  await expect(status).toContainText('2 assets updated');
  await expect(status).toContainText('1 decommissioned asset skipped');
});
