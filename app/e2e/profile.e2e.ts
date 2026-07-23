/**
 * P8-06 (FR-175/176/177, NFR-211, D§11.3): bottom-left user menu contents
 * per role (View Only gets no System Settings link and the 403 notice at
 * the route), profile preference changes dispatch PATCH /me/preferences and
 * apply the theme immediately, and the pre-hydration script prevents a
 * flash of the wrong theme (localStorage mirror before /me resolves;
 * server value authoritative after — AC-06's UI half; cross-browser
 * persistence itself is server-side and integration-covered by P3-09).
 */
import { test, expect, type Page } from '@playwright/test';

const ADMIN_ME = {
  id: 'user-1',
  email: 'admin@example.com',
  displayName: 'App Admin',
  role: 'APP_ADMIN',
  preferences: { theme: 'system', emailNotifications: true },
};

interface Captured {
  prefPatches: unknown[];
}

async function mockApi(
  page: Page,
  opts: { me?: typeof ADMIN_ME; meDelayMs?: number } = {},
): Promise<Captured> {
  const captured: Captured = { prefPatches: [] };
  const me = opts.me ?? ADMIN_ME;
  await page.route('**/api/v1/me', async (route) => {
    if (opts.meDelayMs) await new Promise((r) => setTimeout(r, opts.meDelayMs));
    await route.fulfill({ json: me });
  });
  await page.route('**/healthz', (route) => route.fulfill({ json: { status: 'ok' } }));
  await page.route('**/api/v1/notifications**', (route) =>
    route.fulfill({ json: { items: [], total: 0, page: 1, pageSize: 100, openCount: 0 } }),
  );
  await page.route('**/api/v1/dashboard/**', (route) => route.fulfill({ json: {} }));
  await page.route('**/api/v1/me/preferences', (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    captured.prefPatches.push(body);
    void route.fulfill({ json: { preferences: { ...me.preferences, ...body } } });
  });
  return captured;
}

test('user menu shows Profile, System Settings, and Sign out for App Admins (FR-175)', async ({
  page,
}) => {
  await mockApi(page);
  await page.goto('/profile');

  await page.getByRole('button', { name: /App Admin/ }).click();
  const menu = page.getByRole('menu', { name: 'User menu' });
  await expect(menu.getByRole('menuitem', { name: 'Profile' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'System Settings' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Sign out' })).toBeVisible();
});

test('View Only users get no System Settings menu item and the 403 notice at the route (FR-175 AC)', async ({
  page,
}) => {
  await mockApi(page, {
    me: { ...ADMIN_ME, role: 'VIEW_ONLY', displayName: 'Vera Viewer' },
  });
  await page.goto('/profile');

  await page.getByRole('button', { name: /Vera Viewer/ }).click();
  const menu = page.getByRole('menu', { name: 'User menu' });
  await expect(menu.getByRole('menuitem', { name: 'Profile' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'System Settings' })).toHaveCount(0);

  await page.goto('/settings');
  await expect(page.getByText('System Settings are available to App Admins only.')).toBeVisible();
});

test('theme change patches preferences, applies immediately, and mirrors to localStorage (FR-176/177)', async ({
  page,
}) => {
  const captured = await mockApi(page);
  await page.goto('/profile');

  await expect(page.locator('html')).not.toHaveClass(/dark/);
  await page.getByRole('radio', { name: 'Dark' }).check();

  await expect(page.getByText('Preferences saved', { exact: false })).toBeVisible();
  expect(captured.prefPatches).toEqual([{ theme: 'dark' }]);
  await expect(page.locator('html')).toHaveClass(/dark/);
  expect(await page.evaluate(() => localStorage.getItem('theme'))).toBe('dark');
});

test('email notification opt-out dispatches the patch (FR-176)', async ({ page }) => {
  const captured = await mockApi(page);
  await page.goto('/profile');

  await page.getByRole('checkbox', { name: 'Email notifications' }).uncheck();
  await expect(page.getByText('Preferences saved', { exact: false })).toBeVisible();
  expect(captured.prefPatches).toEqual([{ emailNotifications: false }]);
});

test('no flash of the wrong theme: the pre-hydration script applies the mirror before /me resolves (D§11.3)', async ({
  page,
}) => {
  await mockApi(page, {
    me: { ...ADMIN_ME, preferences: { theme: 'dark', emailNotifications: true } },
    meDelayMs: 750,
  });
  await page.addInitScript(() => localStorage.setItem('theme', 'dark'));
  await page.goto('/profile', { waitUntil: 'domcontentloaded' });

  // The dark class is present while /me is still in flight (no flash)…
  await expect(page.locator('html')).toHaveClass(/dark/);
  await expect(page.getByText('Loading…')).toBeVisible();
  // …and stays after the server value (dark) hydrates.
  await expect(page.getByRole('heading', { name: 'Profile' })).toBeVisible();
  await expect(page.locator('html')).toHaveClass(/dark/);
});

test('the server value is authoritative: a stale localStorage mirror is corrected after /me (FR-177)', async ({
  page,
}) => {
  await mockApi(page, {
    me: { ...ADMIN_ME, preferences: { theme: 'light', emailNotifications: true } },
  });
  await page.addInitScript(() => localStorage.setItem('theme', 'dark'));
  await page.goto('/profile');

  await expect(page.getByRole('heading', { name: 'Profile' })).toBeVisible();
  await expect(page.locator('html')).not.toHaveClass(/dark/);
  expect(await page.evaluate(() => localStorage.getItem('theme'))).toBe('light');
});
