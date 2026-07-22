/**
 * P3-05 AC (NFR-202, D§7.3): warn-and-extend and timeout-redirect paths in a
 * real browser. The API is mocked with page.route and the browser clock is
 * virtualized, so 55 minutes of idle time runs in milliseconds.
 */
import { test, expect, type Page } from '@playwright/test';

const ME = {
  id: 'user-1',
  email: 'user@example.com',
  displayName: 'Example User',
  role: 'VIEW_ONLY',
  preferences: { theme: 'system', emailNotifications: true },
};

async function mockApi(page: Page): Promise<{ meCalls: () => number }> {
  let calls = 0;
  await page.route('**/api/v1/me', (route) => {
    calls += 1;
    return route.fulfill({ json: ME });
  });
  await page.route('**/healthz', (route) => route.fulfill({ json: { status: 'ok' } }));
  // The P6-04 header bell polls notifications on every page.
  await page.route('**/api/v1/notifications**', (route) =>
    route.fulfill({ json: { items: [], total: 0, page: 1, pageSize: 1, openCount: 0 } }),
  );
  // The P7-02 dashboard fetches aggregates on the landing page.
  await page.route('**/api/v1/dashboard/summary', (route) =>
    route.fulfill({
      json: {
        totals: { assetCount: 0, originalValue: '0.00', currentValue: '0.00' },
        byCategory: [],
        byStatus: [],
        inactiveAssignees: { count: 0, assets: [] },
      },
    }),
  );
  await page.route('**/api/v1/dashboard/charts', (route) =>
    route.fulfill({
      json: { valueOverTime: [], byCategory: [], ageHistogram: [], expirations: [] },
    }),
  );
  return { meCalls: () => calls };
}

test('warn at 55 min idle; "Stay signed in" calls /me and dismisses the modal', async ({
  page,
}) => {
  await page.clock.install();
  const api = await mockApi(page);

  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  const callsAfterLoad = api.meCalls();
  expect(callsAfterLoad).toBeGreaterThan(0);

  // 54 minutes of silence: no warning yet.
  await page.clock.fastForward('54:00');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Cross the 55-minute mark.
  await page.clock.fastForward('01:30');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(/signed out in 5 minutes/i)).toBeVisible();

  await dialog.getByRole('button', { name: /stay signed in/i }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(api.meCalls()).toBeGreaterThan(callsAfterLoad); // keep-alive hit /me

  // The rolling window restarted: another 54 minutes stays quiet.
  await page.clock.fastForward('54:00');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('ignoring the warning until 60 min redirects to the login page', async ({ page }) => {
  await page.clock.install();
  await mockApi(page);

  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();

  await page.clock.fastForward('56:00');
  await expect(page.getByRole('dialog')).toBeVisible();

  // No interaction: cross the 60-minute hard limit.
  await page.clock.fastForward('05:00');
  await page.waitForURL('**/login?reason=timeout');
  await expect(page.getByRole('link', { name: /sign in with google/i })).toBeVisible();
  await expect(page.getByRole('alert')).toContainText(/inactivity/i);
});

test('a 401 from the API redirects to login (global handler)', async ({ page }) => {
  await page.route('**/api/v1/me', (route) =>
    route.fulfill({
      status: 401,
      contentType: 'application/problem+json',
      json: { type: 'auth/unauthorized', title: 'Not signed in', status: 401 },
    }),
  );
  // The login redirect can abort the initial navigation — that is the
  // expected behavior, not a failure.
  await page.goto('/').catch(() => undefined);
  await expect(page).toHaveURL(/\/login\?reason=expired/);
  await expect(page.getByRole('alert')).toContainText(/session has ended/i);
});

test('login page renders OIDC error slugs from the catalog', async ({ page }) => {
  await page.goto('/login?error=account-deactivated');
  await expect(page.getByRole('alert')).toContainText(/deactivated/i);
  await expect(page.getByRole('link', { name: /sign in with microsoft/i })).toBeVisible();
});
