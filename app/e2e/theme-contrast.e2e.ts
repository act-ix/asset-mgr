/**
 * P8-07 AC (NFR-211, D§11.3): axe-core contrast scan on the dashboard,
 * asset list, asset form, and one report page, in both themes — zero
 * color-contrast violations. Fixtures render every visual state that
 * carries text: status chips, red/amber/green badges, the inactive-assignee
 * warning, charts with axis labels, and table severity colors.
 */
import AxeBuilder from '@axe-core/playwright';
import { test, expect, type Page } from '@playwright/test';

const HR_ME = {
  id: 'user-1',
  email: 'hr@example.com',
  displayName: 'HR Admin',
  role: 'HR_ADMIN',
  preferences: { theme: 'system', emailNotifications: true },
};

const iso = (daysFromNow: number): string =>
  new Date(Date.now() + daysFromNow * 86_400_000).toISOString().slice(0, 10);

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
    { status: 'LOST_STOLEN', count: 1 },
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
  ],
  expirations: [
    { month: '2026-07', warrantyExpirations: 1, lifecycleCompletions: 0 },
    { month: '2026-08', warrantyExpirations: 2, lifecycleCompletions: 1 },
    { month: '2026-09', warrantyExpirations: 0, lifecycleCompletions: 2 },
  ],
};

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
  warrantyEndDate: iso(400), // green badge
  lifecycleEndDate: iso(400),
  createdAt: '2025-01-15T00:00:00.000Z',
  updatedAt: '2025-01-15T00:00:00.000Z',
  ...overrides,
});

// One asset per badge severity so the scan sees red, amber, and green text.
const ASSETS = [
  asset(1),
  asset(2, { warrantyEndDate: iso(-10), lifecycleEndDate: iso(30), status: 'ASSIGNED' }),
  asset(3, { status: 'DECOMMISSIONED', warrantyType: 'NONE', warrantyEndDate: null }),
];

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

const NOTIFICATIONS = {
  items: [
    {
      id: '00000000-0000-7000-8000-0000000000n1',
      assetId: '00000000-0000-7000-8000-000000000001',
      assetTag: 'AST-000001',
      model: 'ThinkPad T14',
      eventType: 'WARRANTY_EXPIRATION',
      intervalLabel: 'M1',
      eventDate: iso(30),
      status: 'OPEN',
      acknowledgedBy: null,
      acknowledgedAt: null,
      createdAt: new Date().toISOString(),
    },
  ],
  total: 1,
  page: 1,
  pageSize: 100,
  openCount: 1,
};

async function mockApi(page: Page, theme: 'light' | 'dark'): Promise<void> {
  const me = { ...HR_ME, preferences: { theme, emailNotifications: true } };
  await page.route('**/api/v1/me', (route) => route.fulfill({ json: me }));
  await page.route('**/healthz', (route) => route.fulfill({ json: { status: 'ok' } }));
  await page.route('**/api/v1/notifications**', (route) => route.fulfill({ json: NOTIFICATIONS }));
  await page.route('**/api/v1/dashboard/summary', (route) => route.fulfill({ json: SUMMARY }));
  await page.route('**/api/v1/dashboard/charts', (route) => route.fulfill({ json: CHARTS }));
  await page.route('**/api/v1/manufacturers**', (route) =>
    route.fulfill({
      json: {
        items: [
          {
            id: '00000000-0000-7000-8000-0000000000aa',
            name: 'Lenovo',
            categories: ['LAPTOP', 'DESKTOP'],
            active: true,
            sortOrder: 0,
          },
        ],
      },
    }),
  );
  await page.route('**/api/v1/schedules', (route) => route.fulfill({ json: { items: [] } }));
  await page.route('**/api/v1/assets?*', (route) =>
    route.fulfill({ json: { items: ASSETS, page: 1, pageSize: 25, totalItems: 3, totalPages: 1 } }),
  );
  await page.route('**/api/v1/reports/value*', (route) => route.fulfill({ json: VALUE_REPORT }));
  await page.addInitScript((t) => localStorage.setItem('theme', t), theme);
}

interface PageTarget {
  name: string;
  path: string;
  ready: (page: Page) => Promise<void>;
}

const TARGETS: PageTarget[] = [
  {
    name: 'dashboard',
    path: '/',
    ready: async (page) => {
      await expect(page.getByText('AST-000003')).toBeVisible(); // warning card
      await expect(page.locator('svg.recharts-surface').first()).toBeVisible();
    },
  },
  {
    name: 'asset list',
    path: '/assets',
    ready: async (page) => {
      await expect(page.getByText('AST-000002')).toBeVisible(); // red/amber badges
    },
  },
  {
    name: 'asset form',
    path: '/assets/new',
    ready: async (page) => {
      await expect(page.getByRole('heading', { name: 'Add asset' })).toBeVisible();
    },
  },
  {
    name: 'value report',
    path: '/reports/value',
    ready: async (page) => {
      await expect(page.getByText('AST-000001').first()).toBeVisible();
      await expect(page.locator('svg.recharts-surface').first()).toBeVisible();
    },
  },
];

for (const theme of ['light', 'dark'] as const) {
  for (const target of TARGETS) {
    test(`${target.name} has no color-contrast violations in ${theme} mode (NFR-211)`, async ({
      page,
    }) => {
      await mockApi(page, theme);
      await page.goto(target.path);
      await target.ready(page);
      await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^((?!dark).)*$/);

      const results = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze();
      const violations = results.violations.map((v) => ({
        id: v.id,
        nodes: v.nodes.map((n) => n.html),
      }));
      expect(violations).toEqual([]);
    });
  }
}
