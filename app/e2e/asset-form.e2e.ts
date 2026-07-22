/**
 * P4-07 AC (FR-104, NFR-212): create + edit for all four categories;
 * switching category swaps spec fields without losing common-field input;
 * unsaved-changes warning. API mocked with page.route — server-side
 * validation is covered by the P4-04 integration suite.
 */
import { test, expect, type Page } from '@playwright/test';

const HR_ME = {
  id: 'user-1',
  email: 'hr@example.com',
  displayName: 'HR Admin',
  role: 'HR_ADMIN',
  preferences: { theme: 'system', emailNotifications: true },
};

const MANUFACTURERS = [
  {
    id: '00000000-0000-7000-8000-0000000000a1',
    name: 'Samsung',
    categories: ['SMARTPHONE', 'TABLET', 'LAPTOP', 'DESKTOP'],
  },
  {
    id: '00000000-0000-7000-8000-0000000000a2',
    name: 'Other',
    categories: ['SMARTPHONE', 'TABLET', 'LAPTOP', 'DESKTOP'],
  },
];

const DETAIL = {
  id: '00000000-0000-7000-8000-000000000001',
  assetTag: 'AST-000001',
  category: 'LAPTOP',
  manufacturer: { id: MANUFACTURERS[0].id, name: 'Samsung' },
  manufacturerOther: null,
  model: 'Galaxy Book4',
  modelNumber: null,
  serialNumber: 'SN-EDIT-1',
  physicalAssetTag: null,
  status: 'IN_STOCK',
  currentCondition: 'GOOD',
  notes: null,
  specs: { os: 'Windows', ramGb: 16 },
  assignedTo: null,
  purchase: {
    price: '1500.00',
    purchaseDate: '2025-05-01',
    vendor: 'CDW',
    poInvoiceNumber: null,
    paymentMethod: null,
    conditionAtPurchase: 'NEW',
  },
  warranty: {
    warrantyType: 'MANUFACTURER',
    startDate: '2025-05-01',
    endDate: '2027-05-01',
    providerContact: null,
    termsNotes: null,
  },
  depreciationScheduleId: null,
  computed: {
    monthsElapsed: 14,
    lifecycleEndDate: '2028-05-01',
    currentValue: '916.67',
    schedule: { name: 'Global default', source: 'GLOBAL', lifeMonths: 36 },
  },
  createdAt: '2025-05-01T00:00:00.000Z',
  updatedAt: '2025-05-01T00:00:00.000Z',
};

async function mockApi(page: Page): Promise<{
  lastCreateBody: () => Record<string, unknown> | null;
  lastPatchBody: () => Record<string, unknown> | null;
}> {
  let createBody: Record<string, unknown> | null = null;
  let patchBody: Record<string, unknown> | null = null;
  await page.route('**/api/v1/me', (route) => route.fulfill({ json: HR_ME }));
  await page.route('**/healthz', (route) => route.fulfill({ json: { status: 'ok' } }));
  // The P6-04 header bell polls notifications on every page.
  await page.route('**/api/v1/notifications**', (route) =>
    route.fulfill({ json: { items: [], total: 0, page: 1, pageSize: 1, openCount: 0 } }),
  );
  await page.route('**/api/v1/manufacturers', (route) =>
    route.fulfill({ json: { items: MANUFACTURERS } }),
  );
  await page.route('**/api/v1/schedules', (route) => route.fulfill({ json: { items: [] } }));
  await page.route('**/api/v1/assets?*', (route) =>
    route.fulfill({ json: { items: [], page: 1, pageSize: 25, totalItems: 0 } }),
  );
  await page.route('**/api/v1/assets', (route) => {
    createBody = route.request().postDataJSON() as Record<string, unknown>;
    return route.fulfill({ status: 201, json: { ...DETAIL, ...createBody } });
  });
  await page.route(`**/api/v1/assets/${DETAIL.id}`, (route) => {
    if (route.request().method() === 'PATCH') {
      patchBody = route.request().postDataJSON() as Record<string, unknown>;
      return route.fulfill({ json: DETAIL });
    }
    return route.fulfill({ json: DETAIL });
  });
  return { lastCreateBody: () => createBody, lastPatchBody: () => patchBody };
}

async function fillDetails(
  page: Page,
  category: string,
  overrides: { model?: string; serial?: string } = {},
): Promise<void> {
  await page.getByLabel('Category').selectOption(category);
  await page
    .getByRole('combobox', { name: 'Manufacturer', exact: true })
    .selectOption({ label: 'Samsung' });
  await page
    .getByRole('textbox', { name: 'Model', exact: true })
    .fill(overrides.model ?? `Test ${category}`);
  await page.getByLabel('Serial number').fill(overrides.serial ?? `SN-${category}-1`);
}

async function fillPurchaseAndWarranty(page: Page): Promise<void> {
  await page.getByLabel('Price (USD)').fill('999.99');
  await page.getByLabel('Purchase date', { exact: true }).fill('2025-06-01');
  await page.getByLabel('Vendor').fill('CDW');
  await page.getByLabel('Warranty type').selectOption('NONE');
}

const SPEC_PROBE: Record<string, string> = {
  SMARTPHONE: 'IMEI',
  TABLET: 'Cellular capable',
  LAPTOP: 'CPU',
  DESKTOP: 'CPU',
};

for (const category of ['SMARTPHONE', 'TABLET', 'LAPTOP', 'DESKTOP']) {
  test(`create flow submits a valid ${category} payload`, async ({ page }) => {
    const api = await mockApi(page);
    await page.goto('/assets/new');

    await fillDetails(page, category);
    await page.getByRole('button', { name: 'Next' }).click();

    // Category-specific spec step (FR-104).
    await expect(page.getByText(SPEC_PROBE[category], { exact: false }).first()).toBeVisible();
    if (category === 'SMARTPHONE') {
      await page.getByLabel('IMEI', { exact: false }).first().fill('123456789012345');
    }
    await page.getByLabel('RAM (GB)').fill('16');
    await page.getByRole('button', { name: 'Next' }).click();

    await fillPurchaseAndWarranty(page);
    await page.getByRole('button', { name: 'Next' }).click();

    // Create mode: uploads need a persisted asset first (P5-05 panel is
    // edit/detail only), so the step shows the save-first note.
    await expect(page.getByText(/Attachments .* can be added once the asset exists/)).toBeVisible();
    await page.getByRole('button', { name: 'Create asset' }).click();
    await page.waitForURL('**/assets');

    const body = api.lastCreateBody();
    expect(body).not.toBeNull();
    expect(body!.category).toBe(category);
    const specs = body!.specs as Record<string, unknown>;
    expect(specs.ramGb).toBe(16);
    if (category === 'SMARTPHONE') expect(specs.imei).toBe('123456789012345');
    // Warranty None is structural: no date keys at all (FR-110/AC-11).
    expect(Object.keys(body!.warranty as object)).not.toContain('endDate');
  });
}

test('switching category swaps spec fields without losing common input (P4-07 AC)', async ({
  page,
}) => {
  await mockApi(page);
  await page.goto('/assets/new');

  await fillDetails(page, 'LAPTOP', { model: 'Kept Model', serial: 'KEPT-1' });
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByLabel('RAM (GB)').fill('32');
  await page.getByRole('textbox', { name: 'CPU', exact: true }).fill('Ryzen 7');

  // Back to details, switch LAPTOP → DESKTOP.
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByRole('textbox', { name: 'Model', exact: true })).toHaveValue('Kept Model');
  await page.getByLabel('Category').selectOption('DESKTOP');
  // Common fields keep their input…
  await expect(page.getByRole('textbox', { name: 'Model', exact: true })).toHaveValue('Kept Model');
  await expect(page.getByLabel('Serial number')).toHaveValue('KEPT-1');
  await page.getByRole('button', { name: 'Next' }).click();

  // …shared spec values survive; laptop-only fields are gone.
  await expect(page.getByLabel('RAM (GB)')).toHaveValue('32');
  await expect(page.getByRole('textbox', { name: 'CPU', exact: true })).toHaveValue('Ryzen 7');
  await expect(page.getByLabel('Screen size (inches)')).toHaveCount(0);

  // Switch to SMARTPHONE: spec set swaps to the mobile fields.
  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByLabel('Category').selectOption('SMARTPHONE');
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByLabel('IMEI', { exact: false }).first()).toBeVisible();
  await expect(page.getByLabel('RAM (GB)')).toHaveValue('32'); // still shared
  await expect(page.getByRole('textbox', { name: 'CPU', exact: true })).toHaveCount(0);
});

test('edit flow loads the record and PATCHes the changes', async ({ page }) => {
  const api = await mockApi(page);
  await page.goto(`/assets/${DETAIL.id}/edit`);

  await expect(page.getByRole('heading', { name: 'Edit AST-000001' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Model', exact: true })).toHaveValue(
    'Galaxy Book4',
  );
  await page.getByRole('textbox', { name: 'Model', exact: true }).fill('Galaxy Book4 Pro');
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByLabel('RAM (GB)')).toHaveValue('16');
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByLabel('Price (USD)')).toHaveValue('1500.00');
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.waitForURL('**/assets');

  const patch = api.lastPatchBody();
  expect(patch).not.toBeNull();
  expect(patch!.model).toBe('Galaxy Book4 Pro');
  expect(patch!.category).toBe('LAPTOP');
  expect((patch!.specs as Record<string, unknown>).ramGb).toBe(16);
});

test('inline validation blocks progress and marks fields', async ({ page }) => {
  await mockApi(page);
  await page.goto('/assets/new');

  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByText('Manufacturer is required')).toBeVisible();
  await expect(page.getByText('Serial number is required')).toBeVisible();

  await fillDetails(page, 'SMARTPHONE');
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: 'Next' }).click(); // IMEI missing
  await expect(page.getByText('IMEI is required')).toBeVisible();
  await page.getByLabel('IMEI', { exact: false }).first().fill('12345');
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByText(/IMEI must be 15 digits/)).toBeVisible();
});

test('leaving with unsaved changes warns; discard proceeds (P4-07 AC)', async ({ page }) => {
  await mockApi(page);
  await page.goto('/assets/new');

  await page.getByRole('textbox', { name: 'Model', exact: true }).fill('Half-entered');
  await page.getByRole('link', { name: 'Dashboard' }).click();

  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Discard unsaved changes?');
  await dialog.getByRole('button', { name: 'Keep editing' }).click();
  await expect(page.getByRole('textbox', { name: 'Model', exact: true })).toHaveValue(
    'Half-entered',
  );

  await page.getByRole('link', { name: 'Dashboard' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Discard' }).click();
  await page.waitForURL(/\/$/);
});
