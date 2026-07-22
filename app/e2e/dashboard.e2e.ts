/**
 * P7-02 AC (FR-130/131/132, D§11.2): dashboard renders summary cards, the
 * four visualizations, status chips, the FR-171 inactive-assignee warning,
 * and the notification panel; clicking a category card opens `/assets`
 * with the category filter applied (FR-132). Aggregate correctness is
 * integration-tested (P7-01) — this layer covers the UI wiring (AGENTS §6).
 */
import { test, expect, type Page } from '@playwright/test';

const HR_ME = {
  id: 'user-1',
  email: 'hr@example.com',
  displayName: 'HR Admin',
  role: 'HR_ADMIN',
  preferences: { theme: 'system', emailNotifications: true },
};

const SUMMARY = {
  totals: { assetCount: 42, originalValue: '61250.00', currentValue: '38900.25' },
  byCategory: [
    { category: 'SMARTPHONE', count: 10, originalValue: '8000.00', currentValue: '5100.00' },
    { category: 'TABLET', count: 4, originalValue: '3250.00', currentValue: '2400.25' },
    { category: 'LAPTOP', count: 25, originalValue: '45000.00', currentValue: '28400.00' },
    { category: 'DESKTOP', count: 3, originalValue: '5000.00', currentValue: '3000.00' },
  ],
  byStatus: [
    { status: 'IN_STOCK', count: 12 },
    { status: 'ASSIGNED', count: 28 },
    { status: 'IN_REPAIR', count: 2 },
    { status: 'LOST_STOLEN', count: 0 },
    { status: 'DECOMMISSIONED', count: 5 },
  ],
  inactiveAssignees: {
    count: 1,
    assets: [
      {
        id: '00000000-0000-7000-8000-000000000003',
        assetTag: 'AST-000003',
        model: 'ThinkPad T14',
        assigneeName: 'Ida Inactive',
      },
    ],
  },
};

const CHARTS = {
  valueOverTime: [
    { month: '2026-05', originalValue: '60000.00', currentValue: '40100.00' },
    { month: '2026-06', originalValue: '61250.00', currentValue: '39500.00' },
    { month: '2026-07', originalValue: '61250.00', currentValue: '38900.25' },
  ],
  byCategory: [
    { category: 'SMARTPHONE', count: 10, currentValue: '5100.00' },
    { category: 'TABLET', count: 4, currentValue: '2400.25' },
    { category: 'LAPTOP', count: 25, currentValue: '28400.00' },
    { category: 'DESKTOP', count: 3, currentValue: '3000.00' },
  ],
  ageHistogram: [
    { bucket: '0-6', count: 8 },
    { bucket: '6-12', count: 10 },
    { bucket: '12-24', count: 14 },
    { bucket: '24-36', count: 7 },
    { bucket: '36+', count: 3 },
  ],
  expirations: [
    { month: '2026-07', warrantyExpirations: 1, lifecycleCompletions: 0 },
    { month: '2026-08', warrantyExpirations: 2, lifecycleCompletions: 1 },
    { month: '2026-09', warrantyExpirations: 0, lifecycleCompletions: 0 },
    { month: '2026-10', warrantyExpirations: 3, lifecycleCompletions: 2 },
    { month: '2026-11', warrantyExpirations: 0, lifecycleCompletions: 1 },
    { month: '2026-12', warrantyExpirations: 1, lifecycleCompletions: 0 },
  ],
};

async function mockApi(page: Page): Promise<{ lastListQuery: () => URLSearchParams }> {
  let lastQuery = new URLSearchParams();
  await page.route('**/api/v1/me', (route) => route.fulfill({ json: HR_ME }));
  await page.route('**/healthz', (route) => route.fulfill({ json: { status: 'ok' } }));
  await page.route('**/api/v1/notifications**', (route) =>
    route.fulfill({ json: { items: [], total: 0, page: 1, pageSize: 100, openCount: 0 } }),
  );
  await page.route('**/api/v1/dashboard/summary', (route) => route.fulfill({ json: SUMMARY }));
  await page.route('**/api/v1/dashboard/charts', (route) => route.fulfill({ json: CHARTS }));
  await page.route('**/api/v1/manufacturers', (route) => route.fulfill({ json: { items: [] } }));
  await page.route('**/api/v1/schedules', (route) => route.fulfill({ json: { items: [] } }));
  await page.route('**/api/v1/assets?*', (route) => {
    lastQuery = new URL(route.request().url()).searchParams;
    void route.fulfill({
      json: { items: [], page: 1, pageSize: 25, totalItems: 0, totalPages: 0 },
    });
  });
  return { lastListQuery: () => lastQuery };
}

test('dashboard renders cards, charts, warning, and notification panel (FR-130/131)', async ({
  page,
}) => {
  await mockApi(page);
  await page.goto('/');

  // Summary cards (FR-130): totals formatted from decimal strings.
  await expect(page.getByTestId('summary-cards')).toContainText('42');
  await expect(page.getByTestId('summary-cards')).toContainText('$38,900.25');
  await expect(page.getByTestId('summary-cards')).toContainText('$61,250.00');
  await expect(page.getByTestId('category-card-LAPTOP')).toContainText('25');

  // Status chips include decommissioned; zero-count chips are hidden.
  await expect(page.getByTestId('status-chip-DECOMMISSIONED')).toContainText('5');
  await expect(page.getByTestId('status-chip-LOST_STOLEN')).toHaveCount(0);

  // FR-171 warning card.
  await expect(page.getByTestId('inactive-assignee-warning')).toContainText('Ida Inactive');

  // All four FR-131 visualizations mount with an SVG chart.
  for (const id of [
    'chart-value-over-time',
    'chart-by-category',
    'chart-age-histogram',
    'chart-expirations',
  ]) {
    await expect(page.getByTestId(id).locator('svg').first()).toBeVisible();
  }

  // Notification panel is embedded (FR-130).
  await expect(page.getByTestId('notifications-panel')).toBeVisible();
});

test('category card opens the pre-filtered asset list (FR-132 AC)', async ({ page }) => {
  const api = await mockApi(page);
  await page.goto('/');

  await page.getByTestId('category-card-LAPTOP').click();

  await expect(page).toHaveURL(/\/assets\?category=LAPTOP/);
  // The filter is *applied*, not just displayed: the list request carries
  // it and the filter control reflects it (D§11.4 URL-param state).
  await expect.poll(() => api.lastListQuery().get('category'), { timeout: 5_000 }).toBe('LAPTOP');
  await expect(page.getByLabel('Category')).toHaveValue('LAPTOP');
});

test('status chip opens the status-filtered asset list (FR-132)', async ({ page }) => {
  const api = await mockApi(page);
  await page.goto('/');

  await page.getByTestId('status-chip-IN_REPAIR').click();

  await expect(page).toHaveURL(/\/assets\?status=IN_REPAIR/);
  await expect.poll(() => api.lastListQuery().get('status'), { timeout: 5_000 }).toBe('IN_REPAIR');
});
