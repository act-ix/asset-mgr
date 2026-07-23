/**
 * P8-09 (FR-183, D§13a) — setup wizard UI, guided mode, against a mocked
 * setup API state machine: token gate accept/reject, Let's Get Started
 * prerequisites + mode choice, step progression with per-step status chips,
 * database consent-initialize checkbox, SSO provider pages with copyable
 * redirect URL/origin, deferrable skips, review gating, and completion.
 * The server-side halves (token verify, provisioners, App Admin grant) are
 * integration-covered by `setup-wizard.integration.ts`.
 */
import { test, expect, type Page } from '@playwright/test';

const REQUIRED = [
  'lets-get-started',
  'environment-check',
  'database',
  'object-storage',
  'logging',
  'sso',
];
const DEFERRABLE = ['workspace', 'email', 'ai'];
const FIXTURE_TOKEN = 'fixture-e2e-setup-token';

interface ServerState {
  setupMode: boolean;
  authorized: boolean;
  mode: string | null;
  steps: Record<string, { status: string; summary?: string; output?: string }>;
  boundUserId: string | null;
  completedAt: string | null;
  migrationsPending: string[];
}

function freshState(overrides: Partial<ServerState> = {}): ServerState {
  return {
    setupMode: true,
    authorized: false,
    mode: null,
    steps: {},
    boundUserId: null,
    completedAt: null,
    migrationsPending: [],
    ...overrides,
  };
}

function describeBody(s: ServerState): Record<string, unknown> {
  return {
    setupMode: s.setupMode,
    mode: s.mode,
    requiredSteps: REQUIRED,
    deferrableSteps: DEFERRABLE,
    steps: Object.fromEntries(
      Object.entries(s.steps).map(([k, v]) => [
        k,
        { actor: 'administrator', updatedAt: new Date().toISOString(), ...v },
      ]),
    ),
    boundUserId: s.boundUserId,
    completedAt: s.completedAt,
    prerequisites: [
      {
        id: 'database',
        label: 'Database reachable',
        status: 'ok',
        detail: 'connected; schema current (12 migrations applied)',
      },
      {
        id: 'secrets-manager',
        label: 'Secrets Manager access',
        status: 'skipped',
        detail: 'verified in AWS deployments only (local development)',
      },
      {
        id: 'object-storage',
        label: 'Object storage (S3) reachable',
        status: 'failed',
        detail: 'bucket missing — the Object Storage step can create it',
      },
    ],
    migrations: {
      applied: 12,
      available: 12 + s.migrationsPending.length,
      pending: s.migrationsPending,
      current: s.migrationsPending.length === 0,
    },
  };
}

const problem = (
  status: number,
  type: string,
  title: string,
): { status: number; json: object } => ({
  status,
  json: { type: `https://assetmgr.example/problems/${type}`, title, status, traceId: 't-1' },
});

async function mockSetupApi(page: Page, state: ServerState): Promise<void> {
  await page.route('**/api/v1/setup/status', (route) =>
    route.fulfill({ json: { setupMode: state.setupMode } }),
  );
  await page.route('**/api/v1/setup/session', (route) => {
    const body = route.request().postDataJSON() as { token: string };
    if (body.token !== FIXTURE_TOKEN) {
      return route.fulfill(problem(401, 'setup/token-invalid', 'Setup token rejected'));
    }
    state.authorized = true;
    return route.fulfill({ json: { ok: true } });
  });
  await page.route('**/api/v1/setup/state', (route) => {
    if (!state.authorized) {
      return route.fulfill(problem(401, 'setup/unauthorized', 'Setup session required'));
    }
    return route.fulfill({ json: describeBody(state) });
  });
  await page.route('**/api/v1/setup/mode', (route) => {
    const body = route.request().postDataJSON() as { mode: string };
    state.mode = body.mode;
    state.steps['lets-get-started'] = {
      status: 'passed',
      summary: `mode: ${body.mode.toLowerCase()}`,
    };
    return route.fulfill({ json: describeBody(state) });
  });
  await page.route('**/api/v1/setup/steps/environment-check/run', (route) => {
    state.steps['environment-check'] = { status: 'passed', summary: 'all checks passed' };
    return route.fulfill({ json: describeBody(state) });
  });
  await page.route('**/api/v1/setup/steps/database', (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    if (state.migrationsPending.length > 0 && body.initializeSchema !== true) {
      state.steps.database = {
        status: 'failed',
        summary: `${String(body.host)}:${String(body.port)}/${String(body.database)}`,
        output: 'schema is not current (1 pending: 013_example)',
      };
    } else {
      state.migrationsPending = [];
      state.steps.database = {
        status: 'passed',
        summary: `${String(body.host)}:${String(body.port)}/${String(body.database)}`,
        output: 'connected successfully; schema current',
      };
    }
    return route.fulfill({ json: describeBody(state) });
  });
  await page.route('**/api/v1/setup/steps/object-storage', (route) => {
    const body = route.request().postDataJSON() as { bucket: string };
    state.steps['object-storage'] = {
      status: 'passed',
      summary: `existing: ${body.bucket}`,
      output: `bucket ${body.bucket} verified; probe passed`,
    };
    return route.fulfill({ json: describeBody(state) });
  });
  await page.route('**/api/v1/setup/steps/logging', (route) => {
    const body = route.request().postDataJSON() as { destination: string };
    state.steps.logging = {
      status: 'passed',
      summary: `destination: ${body.destination}`,
      output: 'log groups verified',
    };
    return route.fulfill({ json: describeBody(state) });
  });
  await page.route('**/api/v1/setup/steps/sso/*', (route) => {
    state.steps.sso = { status: 'in_progress', summary: 'configured — validate, then sign in' };
    return route.fulfill({ json: describeBody(state) });
  });
  await page.route('**/api/v1/setup/bind', (route) => {
    state.boundUserId = 'user-bound-1';
    state.steps.sso = { status: 'passed', summary: 'administrator account bound' };
    return route.fulfill({ json: describeBody(state) });
  });
  await page.route('**/api/v1/setup/steps/*/skip', (route) => {
    const step =
      route
        .request()
        .url()
        .match(/steps\/([a-z]+)\/skip/)?.[1] ?? '';
    state.steps[step] = { status: 'skipped', summary: 'deferred' };
    return route.fulfill({ json: describeBody(state) });
  });
  await page.route('**/api/v1/setup/complete', (route) => {
    const ready =
      REQUIRED.every((s) => state.steps[s]?.status === 'passed') && state.boundUserId !== null;
    if (!ready) {
      return route.fulfill(problem(409, 'setup/step-invalid', 'Required steps incomplete'));
    }
    state.completedAt = new Date().toISOString();
    state.setupMode = false;
    return route.fulfill({ json: describeBody(state) });
  });
}

async function enterWizard(page: Page): Promise<void> {
  await page.goto('/setup');
  await page.getByLabel('Setup token').fill(FIXTURE_TOKEN);
  await page.getByRole('button', { name: 'Begin setup' }).click();
  await expect(page.getByRole('heading', { name: "Let's Get Started" })).toBeVisible();
}

test('token gate rejects a bad token and accepts the fixture token (FR-183 #2)', async ({
  page,
}) => {
  await mockSetupApi(page, freshState());
  await page.goto('/setup');
  await expect(page.getByRole('heading', { name: 'First-run setup' })).toBeVisible();

  await page.getByLabel('Setup token').fill('wrong-token');
  await page.getByRole('button', { name: 'Begin setup' }).click();
  await expect(page.getByText('Setup token rejected')).toBeVisible();

  await page.getByLabel('Setup token').fill(FIXTURE_TOKEN);
  await page.getByRole('button', { name: 'Begin setup' }).click();
  await expect(page.getByRole('heading', { name: "Let's Get Started" })).toBeVisible();
});

test("Let's Get Started shows live prerequisite detection and records the mode choice", async ({
  page,
}) => {
  await mockSetupApi(page, freshState());
  await enterWizard(page);

  // Live detection list with mixed outcomes.
  const prereqs = page.getByRole('list', { name: 'Prerequisites' });
  await expect(prereqs.getByText('Database reachable')).toBeVisible();
  await expect(prereqs.getByText(/schema current/)).toBeVisible();
  await expect(prereqs.getByText(/bucket missing/)).toBeVisible();

  // Automatic mode is visible but not selectable in this build.
  await expect(page.getByText('Automatic')).toBeVisible();

  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Environment Check' })).toBeVisible();
  // Sidebar chip for the completed first step.
  const nav = page.getByRole('navigation', { name: 'Setup steps' });
  await expect(nav.locator('[data-status="passed"]')).toHaveCount(1);
});

test('database step: consent checkbox appears when migrations are pending; passing requires it (FR-184 #3)', async ({
  page,
}) => {
  await mockSetupApi(page, freshState({ migrationsPending: ['013_example'] }));
  await enterWizard(page);
  await page.getByRole('navigation', { name: 'Setup steps' }).getByText('Database').click();

  await page.getByLabel('Host').fill('db.internal.test');
  await page.getByLabel('Database', { exact: true }).fill('assetmgr');
  await page.getByLabel('Username').fill('app');
  await page.getByLabel('Password').fill('fixture-not-a-real-password');

  // Without consent: the wizard reports the pending migrations.
  await page.getByRole('button', { name: 'Validate & save' }).click();
  await expect(page.getByText(/schema is not current/)).toBeVisible();

  // With consent: passes and offers Continue.
  await page.getByText(/Initialize or upgrade the schema/).click();
  await page.getByRole('button', { name: 'Validate & save' }).click();
  await expect(page.getByText('connected successfully; schema current')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Continue' })).toBeVisible();
});

test('SSO page shows copyable redirect URL and origin per provider (FR-183 #3)', async ({
  page,
}) => {
  await mockSetupApi(page, freshState());
  await enterWizard(page);
  await page.getByRole('navigation', { name: 'Setup steps' }).getByText('Single Sign-On').click();

  // Google card: redirect URL carries the provider callback path.
  await expect(page.getByText('/api/v1/auth/callback/google')).toBeVisible();
  await expect(page.getByText('/api/v1/auth/callback/microsoft')).toBeVisible();

  // Save Google config → step goes in_progress.
  const googleCard = page
    .locator('div')
    .filter({ has: page.getByRole('heading', { name: 'Google' }) })
    .last();
  await googleCard.getByLabel('Client ID').fill('fixture-client-id.apps.googleusercontent.com');
  await googleCard.getByLabel('Client secret').fill('fixture-not-a-real-secret');
  await page.getByRole('button', { name: 'Save Google settings' }).click();
  await expect(page.getByText(/validate, then sign in/)).toBeVisible();

  // Bind (simulates returning from the in-wizard sign-in).
  await page.getByRole('button', { name: 'Bind this account' }).click();
  await expect(page.getByText('administrator account bound')).toBeVisible();
});

test('deferrable steps skip and the review page gates completion until ready (FR-183 #4/#6)', async ({
  page,
}) => {
  const state = freshState();
  await mockSetupApi(page, state);
  await enterWizard(page);

  // Walk the guided flow through the mocked API.
  await page.getByRole('button', { name: 'Continue' }).click(); // mode → environment
  await page.getByRole('button', { name: 'Run checks' }).click();
  await page.getByRole('button', { name: 'Continue' }).click(); // → database
  await page.getByLabel('Host').fill('db.internal.test');
  await page.getByLabel('Database', { exact: true }).fill('assetmgr');
  await page.getByLabel('Username').fill('app');
  await page.getByRole('button', { name: 'Validate & save' }).click();
  await page.getByRole('button', { name: 'Continue' }).click(); // → object storage
  await page.getByLabel('Bucket name').fill('fixture-assets');
  await page.getByRole('button', { name: 'Verify bucket' }).click();
  await page.getByRole('button', { name: 'Continue' }).click(); // → logging
  await page.getByRole('button', { name: 'Validate & provision' }).click();
  await page.getByRole('button', { name: 'Continue' }).click(); // → sso

  // Review before SSO is done: complete is gated.
  await page
    .getByRole('navigation', { name: 'Setup steps' })
    .getByText('Review & Complete')
    .click();
  await expect(page.getByText(/No administrator account is bound yet/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Complete setup' })).toBeDisabled();

  // Finish SSO + skip the deferrables.
  await page.getByRole('navigation', { name: 'Setup steps' }).getByText('Single Sign-On').click();
  await page.getByRole('button', { name: 'Bind this account' }).click();
  await expect(page.getByText('administrator account bound')).toBeVisible();
  for (const label of ['Google Workspace', 'Email (SES)', 'AI Providers']) {
    await page.getByRole('navigation', { name: 'Setup steps' }).getByText(label).click();
    await page.getByRole('button', { name: 'Skip for now' }).click();
    await expect(page.getByRole('main').locator('[data-status="skipped"]')).toBeVisible();
  }

  // Review now completes.
  await page
    .getByRole('navigation', { name: 'Setup steps' })
    .getByText('Review & Complete')
    .click();
  const review = page.getByRole('list', { name: 'Step review' });
  await expect(review.locator('[data-status="passed"]')).toHaveCount(6);
  await expect(review.locator('[data-status="skipped"]')).toHaveCount(3);
  await page.getByRole('button', { name: 'Complete setup' }).click();
  await expect(page.getByRole('heading', { name: 'Setup is complete' })).toBeVisible();
});

test('visiting /setup when setup is not required shows the redirect notice', async ({ page }) => {
  await mockSetupApi(page, freshState({ setupMode: false }));
  await page.goto('/setup');
  await expect(page.getByRole('heading', { name: 'Setup is not required' })).toBeVisible();
});
