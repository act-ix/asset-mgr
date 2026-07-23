/**
 * P8-04 UI slice (FR-180/182, D§13): the System Settings integrations page
 * renders all five sections for an App Admin (and only for an App Admin),
 * secret fields are write-only (masked state, never pre-filled), saves
 * dispatch the right payloads, "Test connection" surfaces clean results,
 * and the last-enabled-IdP rejection renders the catalog message. Server
 * behavior (masking, audit, 409) is integration-tested — this layer covers
 * the UI wiring (AGENTS §6).
 */
import { test, expect, type Page } from '@playwright/test';

const ADMIN_ME = {
  id: 'user-1',
  email: 'admin@example.com',
  displayName: 'App Admin',
  role: 'APP_ADMIN',
  preferences: { theme: 'system', emailNotifications: true },
};

const META_UNSET = { configured: false, lastFour: null, updatedAt: null };
const META_SET = { configured: true, lastFour: 'a1b2', updatedAt: '2026-07-20T10:00:00.000Z' };

const INTEGRATIONS = {
  ai: { openai: META_SET, anthropic: META_UNSET, gemini: META_UNSET },
  database: {
    host: 'db.internal',
    port: 5432,
    database: 'assetmgr',
    username: 'app',
    sslMode: 'require',
    poolSize: 10,
    password: META_SET,
  },
  workspace: {
    domain: 'example.com',
    delegatedAdmin: 'it@example.com',
    syncHourUtc: 1,
    serviceAccountKey: META_UNSET,
    syncStatus: {
      lastSuccessAt: '2026-07-21T01:00:05.000Z',
      lastError: null,
      lastErrorAt: null,
      consecutiveFailures: 0,
    },
  },
  idps: {
    google: {
      enabled: true,
      clientId: 'google-client-1',
      hd: 'example.com',
      clientSecret: META_SET,
    },
    microsoft: { enabled: false, clientId: null, tenantId: null, clientSecret: META_UNSET },
  },
  logging: {
    destination: 'CLOUDWATCH',
    retentionDays: 90,
    smb: null,
    s3: null,
    smbPassword: META_UNSET,
    s3SecretAccessKey: META_UNSET,
    lastExport: null,
  },
};

interface Captured {
  aiPuts: unknown[];
  idpPuts: { idp: string; body: unknown }[];
  loggingTests: unknown[];
  syncCalls: number;
}

async function mockApi(
  page: Page,
  opts: { me?: typeof ADMIN_ME; rejectIdpDisable?: boolean } = {},
): Promise<Captured> {
  const captured: Captured = { aiPuts: [], idpPuts: [], loggingTests: [], syncCalls: 0 };
  await page.route('**/api/v1/me', (route) => route.fulfill({ json: opts.me ?? ADMIN_ME }));
  await page.route('**/healthz', (route) => route.fulfill({ json: { status: 'ok' } }));
  await page.route('**/api/v1/notifications**', (route) =>
    route.fulfill({ json: { items: [], total: 0, page: 1, pageSize: 100, openCount: 0 } }),
  );
  await page.route('**/api/v1/settings/integrations', (route) =>
    route.fulfill({ json: INTEGRATIONS }),
  );
  await page.route('**/api/v1/settings/ai/*', (route) => {
    captured.aiPuts.push(route.request().postDataJSON());
    void route.fulfill({
      json: { configured: true, lastFour: 'z9y8', updatedAt: new Date().toISOString() },
    });
  });
  await page.route('**/api/v1/settings/ai/*/test', (route) =>
    route.fulfill({ json: { ok: false, message: 'the API key was rejected by the provider' } }),
  );
  await page.route('**/api/v1/settings/idps/*', (route) => {
    const idp = route.request().url().split('/').pop() ?? '';
    captured.idpPuts.push({ idp, body: route.request().postDataJSON() });
    if (opts.rejectIdpDisable) {
      void route.fulfill({
        status: 409,
        json: {
          type: 'settings/last-idp-enabled',
          title: 'At least one identity provider must remain enabled',
          status: 409,
        },
      });
      return;
    }
    void route.fulfill({ json: INTEGRATIONS.idps });
  });
  await page.route('**/api/v1/settings/logging/test', (route) => {
    captured.loggingTests.push(route.request().postDataJSON());
    void route.fulfill({ json: { ok: false, message: 'SMB probe failed: host not found' } });
  });
  await page.route('**/api/v1/settings/workspace/sync', (route) => {
    captured.syncCalls += 1;
    void route.fulfill({
      json: { started: true, result: { upserted: 12, deactivated: 1, flaggedAssets: 2 } },
    });
  });
  return captured;
}

test('renders all integration sections with masked secret state (FR-180)', async ({ page }) => {
  await mockApi(page);
  await page.goto('/settings');

  await expect(page.getByRole('heading', { name: 'System Settings' })).toBeVisible();
  for (const section of [
    'AI Integrations',
    'Database',
    'Google Workspace Integration',
    'Identity Providers',
    'Logging',
  ]) {
    await expect(page.getByRole('heading', { name: section, exact: false })).toBeVisible();
  }

  // Configured OpenAI key shows masked lastFour, never a value.
  await expect(page.getByText('Configured (…a1b2)').first()).toBeVisible();
  // Write-only inputs are empty with a masked placeholder.
  const dbPassword = page.getByLabel('Database password');
  await expect(dbPassword).toHaveValue('');
  await expect(dbPassword).toHaveAttribute('placeholder', /Configured .*enter to replace/);
});

test('saving an AI key dispatches the write-only payload and clears the input (FR-180 #1)', async ({
  page,
}) => {
  const captured = await mockApi(page);
  await page.goto('/settings');

  const keyInput = page.getByLabel('Anthropic API key');
  await keyInput.fill('fixture-anthropic-key-material');
  await page.getByRole('button', { name: 'Save key' }).nth(1).click();

  await expect(
    page.getByText('Key saved. It is stored write-only and shown masked.'),
  ).toBeVisible();
  expect(captured.aiPuts).toEqual([{ apiKey: 'fixture-anthropic-key-material' }]);
  await expect(keyInput).toHaveValue('');
});

test('AI "Test connection" surfaces a clean failure message (D§13)', async ({ page }) => {
  await mockApi(page);
  await page.goto('/settings');

  // OpenAI is configured, so its Test button is enabled without input.
  await page.getByRole('button', { name: 'Test connection' }).first().click();
  await expect(page.getByText('the API key was rejected by the provider')).toBeVisible();
});

test('disabling the last enabled IdP shows the catalog message (P8-04 AC, FR-180 #6)', async ({
  page,
}) => {
  await mockApi(page, { rejectIdpDisable: true });
  await page.goto('/settings');

  // Google is the only enabled provider in the fixture; uncheck + save.
  await page.locator('#idps input[type="checkbox"]').first().uncheck();
  await page.getByRole('button', { name: 'Save Google settings' }).click();
  await expect(
    page.getByText('At least one identity provider must stay enabled', { exact: false }),
  ).toBeVisible();
});

test('logging SMB test dispatches the candidate config and shows the clean failure (FR-182 #3/#6)', async ({
  page,
}) => {
  const captured = await mockApi(page);
  await page.goto('/settings');

  const logging = page.locator('#logging');
  await logging.locator('select').first().selectOption('SMB');
  await logging.getByLabel('Host', { exact: true }).fill('files.internal');
  await logging.getByLabel('Share name').fill('logs');
  await logging.getByLabel('Username').fill('svc-logs');
  await logging.getByLabel('SMB password').fill('fixture-smb-pass');
  await page.locator('#logging').getByRole('button', { name: 'Test connection' }).click();

  await expect(page.getByText('SMB probe failed: host not found')).toBeVisible();
  expect(captured.loggingTests).toEqual([
    {
      destination: 'SMB',
      retentionDays: 90,
      smb: {
        host: 'files.internal',
        share: 'logs',
        username: 'svc-logs',
        password: 'fixture-smb-pass',
      },
    },
  ]);
});

test('"Sync now" reports the sync result (FR-180 #3)', async ({ page }) => {
  const captured = await mockApi(page);
  await page.goto('/settings');

  await page.getByRole('button', { name: 'Sync now' }).click();
  await expect(
    page.getByText(
      'Sync complete: 12 imported/updated, 1 deactivated, 2 assets assigned to inactive employees.',
    ),
  ).toBeVisible();
  expect(captured.syncCalls).toBe(1);
});

test('non-admin users see the access notice and no Settings nav link (FR-165)', async ({
  page,
}) => {
  await mockApi(page, { me: { ...ADMIN_ME, role: 'HR_ADMIN' } });
  await page.goto('/settings');

  await expect(page.getByText('System Settings are available to App Admins only.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Settings' })).toHaveCount(0);
});
