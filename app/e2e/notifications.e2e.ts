/**
 * P6-04 AC (FR-130/143/144, D§10/§11.2): acknowledge and bulk clear via a
 * stateful API mock; the header bell count updates without a page reload;
 * View Only sees the panel read-only; App Admin gets the cleared audit tab.
 * State-machine correctness itself is integration-tested (P6-03) — this
 * layer covers the UI wiring per AGENTS §6.
 */
import { test, expect, type Page } from '@playwright/test';

const HR_ME = {
  id: 'user-1',
  email: 'hr@example.com',
  displayName: 'HR Admin',
  role: 'HR_ADMIN',
  preferences: { theme: 'system', emailNotifications: true },
};
const VIEWER_ME = { ...HR_ME, id: 'user-2', email: 'viewer@example.com', role: 'VIEW_ONLY' };
const APP_ADMIN_ME = { ...HR_ME, id: 'user-3', email: 'admin@example.com', role: 'APP_ADMIN' };

interface MockNotification {
  id: string;
  assetId: string;
  assetTag: string;
  model: string;
  eventType: string;
  intervalLabel: string;
  eventDate: string;
  status: 'OPEN' | 'ACKNOWLEDGED' | 'CLEARED';
  acknowledgedBy: { id: string; displayName: string } | null;
  acknowledgedAt: string | null;
  clearedAt: string | null;
  createdAt: string;
}

const baseNotification = (n: number, status: MockNotification['status']): MockNotification => ({
  id: `00000000-0000-7000-8000-00000000n00${n}`,
  assetId: `00000000-0000-7000-8000-0000000000a${n}`,
  assetTag: `AST-00000${n}`,
  model: `ThinkPad X${n}`,
  eventType: n % 2 === 0 ? 'LIFECYCLE_COMPLETION' : 'WARRANTY_EXPIRATION',
  intervalLabel: 'M3',
  eventDate: '2026-10-22',
  status,
  acknowledgedBy: status === 'OPEN' ? null : { id: 'user-1', displayName: 'HR Admin' },
  acknowledgedAt: status === 'OPEN' ? null : '2026-07-20T10:00:00.000Z',
  clearedAt: status === 'CLEARED' ? '2026-07-21T10:00:00.000Z' : null,
  createdAt: '2026-07-19T02:00:00.000Z',
});

interface MockState {
  items: MockNotification[];
  bulkClearCalls: number;
}

const EMPTY_SUMMARY = {
  totals: { assetCount: 0, originalValue: '0.00', currentValue: '0.00' },
  byCategory: [],
  byStatus: [],
  inactiveAssignees: { count: 0, assets: [] },
};
const EMPTY_CHARTS = { valueOverTime: [], byCategory: [], ageHistogram: [], expirations: [] };

/** Stateful mock over the four notification endpoints. */
async function mockApi(page: Page, me = HR_ME): Promise<MockState> {
  const state: MockState = {
    // 1 & 3 OPEN, 2 ACKNOWLEDGED, 4 CLEARED — the panel default hides 4.
    items: [
      baseNotification(1, 'OPEN'),
      baseNotification(2, 'ACKNOWLEDGED'),
      baseNotification(3, 'OPEN'),
      baseNotification(4, 'CLEARED'),
    ],
    bulkClearCalls: 0,
  };

  await page.route('**/api/v1/me', (route) => route.fulfill({ json: me }));
  await page.route('**/healthz', (route) => route.fulfill({ json: { status: 'ok' } }));
  // The P7-02 dashboard fetches aggregates on the landing page.
  await page.route('**/api/v1/dashboard/summary', (route) =>
    route.fulfill({ json: EMPTY_SUMMARY }),
  );
  await page.route('**/api/v1/dashboard/charts', (route) => route.fulfill({ json: EMPTY_CHARTS }));

  await page.route('**/api/v1/notifications**', (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    const path = url.pathname;

    if (method === 'POST' && path.endsWith('/clear-acknowledged')) {
      state.bulkClearCalls += 1;
      let cleared = 0;
      for (const n of state.items) {
        if (n.status === 'ACKNOWLEDGED') {
          n.status = 'CLEARED';
          n.clearedAt = new Date().toISOString();
          cleared += 1;
        }
      }
      return route.fulfill({ json: { cleared } });
    }

    const action = /\/notifications\/([^/]+)\/(acknowledge|clear)$/.exec(path);
    if (method === 'POST' && action) {
      const item = state.items.find((n) => n.id === action[1]);
      if (!item) return route.fulfill({ status: 404, json: { type: 'resource/not-found' } });
      if (action[2] === 'acknowledge') {
        item.status = 'ACKNOWLEDGED';
        item.acknowledgedBy = { id: me.id, displayName: me.displayName };
        item.acknowledgedAt = new Date().toISOString();
      } else {
        item.status = 'CLEARED';
        item.clearedAt = new Date().toISOString();
      }
      return route.fulfill({ json: item });
    }

    // GET list with optional status filter.
    const status = url.searchParams.get('status');
    const items = status
      ? state.items.filter((n) => n.status === status)
      : state.items.filter((n) => n.status !== 'CLEARED');
    return route.fulfill({
      json: {
        items,
        total: items.length,
        page: 1,
        pageSize: 100,
        openCount: state.items.filter((n) => n.status === 'OPEN').length,
      },
    });
  });

  return state;
}

const bellCount = (page: Page): ReturnType<Page['getByTestId']> =>
  page.getByTestId('notification-count');
const panel = (page: Page): ReturnType<Page['getByTestId']> =>
  page.getByTestId('notifications-panel');

test('acknowledge updates the row and the bell count without reload (AC)', async ({ page }) => {
  await mockApi(page);
  await page.goto('/');

  await expect(bellCount(page)).toHaveText('2'); // two OPEN

  const row = panel(page).locator('li', { hasText: 'AST-000001' });
  await row.getByRole('button', { name: 'Acknowledge' }).click();

  // Row switches to acknowledged state (attribution appears, button gone).
  await expect(row.getByText(/Acknowledged by HR Admin/)).toBeVisible();
  await expect(row.getByRole('button', { name: 'Acknowledge' })).toHaveCount(0);

  // Bell badge drops 2 → 1 with no navigation/reload (task AC).
  await expect(bellCount(page)).toHaveText('1');

  // Bulk-clear control now counts two acknowledged rows.
  await expect(
    panel(page).getByRole('button', { name: /Clear all acknowledged \(2\)/ }),
  ).toBeVisible();
});

test('bulk clear removes acknowledged rows, leaves OPEN ones (AC)', async ({ page }) => {
  const state = await mockApi(page);
  await page.goto('/');

  await expect(panel(page).locator('li')).toHaveCount(3); // 2 OPEN + 1 ACK

  await panel(page)
    .getByRole('button', { name: /Clear all acknowledged \(1\)/ })
    .click();

  await expect(panel(page).locator('li')).toHaveCount(2);
  await expect(panel(page).locator('li', { hasText: 'AST-000002' })).toHaveCount(0);
  expect(state.bulkClearCalls).toBe(1);
  // OPEN rows untouched; bell unchanged.
  await expect(bellCount(page)).toHaveText('2');
});

test('clear works straight from OPEN and decrements the bell', async ({ page }) => {
  await mockApi(page);
  await page.goto('/');

  const row = panel(page).locator('li', { hasText: 'AST-000003' });
  await row.getByRole('button', { name: 'Clear' }).click();

  await expect(panel(page).locator('li', { hasText: 'AST-000003' })).toHaveCount(0);
  await expect(bellCount(page)).toHaveText('1');
});

test('View Only sees the panel without any action controls (FR-144/165)', async ({ page }) => {
  await mockApi(page, VIEWER_ME);
  await page.goto('/');

  await expect(panel(page).locator('li')).toHaveCount(3);
  await expect(panel(page).getByRole('button', { name: 'Acknowledge' })).toHaveCount(0);
  await expect(panel(page).getByRole('button', { name: 'Clear', exact: true })).toHaveCount(0);
  await expect(panel(page).getByRole('button', { name: /Clear all acknowledged/ })).toHaveCount(0);
  // No audit tab either (App Admin only).
  await expect(panel(page).getByRole('tab', { name: /Cleared/ })).toHaveCount(0);
  // The bell still shows the count (viewing is allowed).
  await expect(bellCount(page)).toHaveText('2');
});

test('App Admin audit tab lists cleared notifications (FR-144)', async ({ page }) => {
  await mockApi(page, APP_ADMIN_ME);
  await page.goto('/');

  await panel(page)
    .getByRole('tab', { name: /Cleared \(audit\)/ })
    .click();

  const clearedRow = panel(page).locator('li', { hasText: 'AST-000004' });
  await expect(clearedRow).toBeVisible();
  await expect(clearedRow.getByText(/Cleared .*acknowledged by HR Admin/)).toBeVisible();
  // Cleared rows expose no actions — the state is terminal.
  await expect(clearedRow.getByRole('button')).toHaveCount(0);

  await panel(page).getByRole('tab', { name: 'Active' }).click();
  await expect(panel(page).locator('li', { hasText: 'AST-000001' })).toBeVisible();
});
