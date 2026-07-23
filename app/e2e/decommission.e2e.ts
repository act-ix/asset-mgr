/**
 * P8-02 AC (FR-150–156, NFR-212): the guided decommission workflow covers
 * all three branches end to end — branch choice (write-off offered only for
 * Lost/Stolen), branch validation, the confirmation step showing the book
 * value to be frozen and the computed gain/loss, submission payloads, the
 * receipt-upload step (context=DECOMMISSION), and the read-only
 * decommissioned asset view. The API is mocked with page.route; freeze
 * semantics are integration-layer coverage (decommissions.integration.ts).
 */
import { test, expect, type Page } from '@playwright/test';

const HR_ME = {
  id: 'user-1',
  email: 'hr@example.com',
  displayName: 'HR Admin',
  role: 'HR_ADMIN',
  preferences: { theme: 'system', emailNotifications: true },
};

const ASSET_ID = '00000000-0000-7000-8000-000000000001';

function assetDetail(status: string): Record<string, unknown> {
  return {
    id: ASSET_ID,
    assetTag: 'AST-000001',
    category: 'LAPTOP',
    manufacturer: { id: '00000000-0000-7000-8000-0000000000a1', name: 'Samsung' },
    manufacturerOther: null,
    model: 'Galaxy Book4',
    modelNumber: 'NP940X',
    serialNumber: 'SN-DECOM-1',
    physicalAssetTag: null,
    status,
    currentCondition: 'GOOD',
    notes: null,
    specs: {},
    assignedTo: null,
    purchase: {
      price: '1500.00',
      purchaseDate: '2025-05-01',
      vendor: 'CDW',
      poInvoiceNumber: null,
      paymentMethod: null,
      conditionAtPurchase: 'NEW',
    },
    warranty: { warrantyType: 'NONE', startDate: null, endDate: null },
    depreciationScheduleId: null,
    computed: {
      monthsElapsed: 14,
      lifecycleEndDate: '2028-05-01',
      currentValue: '916.67',
      schedule: { name: 'Global default', source: 'GLOBAL', lifeMonths: 36 },
    },
    createdAt: '2025-05-01T12:00:00.000Z',
    updatedAt: '2025-06-01T12:00:00.000Z',
  };
}

/** Monthly table the confirm step reads its book-value preview from —
 *  month 12 (purchase 2025-05-01 → event 2026-05-01) is $1000.00. */
const DEPRECIATION_TABLE = {
  assetId: ASSET_ID,
  assetTag: 'AST-000001',
  scheduleName: 'Global default',
  scheduleSource: 'GLOBAL',
  lifeMonths: 36,
  residualValue: '0.00',
  rows: [
    { month: 0, date: '2025-05-01', value: '1500.00' },
    { month: 12, date: '2026-05-01', value: '1000.00' },
    { month: 36, date: '2028-05-01', value: '0.00' },
  ],
};

function decommissionResult(type: string): Record<string, unknown> {
  return {
    id: '00000000-0000-7000-8000-0000000000d1',
    assetId: ASSET_ID,
    assetTag: 'AST-000001',
    category: 'LAPTOP',
    model: 'Galaxy Book4',
    decommissionType: type,
    decommissionDate: '2026-07-22',
    bookValueAtDecommission: '1000.00',
    conditionAtDecommission: type === 'WRITTEN_OFF' ? null : 'GOOD',
    buyerName: type === 'SOLD' ? 'Bob Buyer' : null,
    buyerEmail: type === 'SOLD' ? 'bob@example.com' : null,
    buyerPhone: null,
    buyerAddress: null,
    salePrice: type === 'SOLD' ? '1250.00' : null,
    saleDate: type === 'SOLD' ? '2026-05-01' : null,
    salesTransactionNumber: null,
    partsIncluded: type === 'SOLD' ? ['CHARGER', 'CASE'] : null,
    partsIncludedOther: null,
    disposalCompany: type === 'DISPOSED' ? 'EcoRecycle' : null,
    disposalCompanyContact: null,
    disposalCost: type === 'DISPOSED' ? '25.00' : null,
    disposalDate: type === 'DISPOSED' ? '2026-05-01' : null,
    dataDestruction: type === 'DISPOSED' ? 'DESTROYED_BY_VENDOR' : null,
    destructionCertReceived: type === 'DISPOSED' ? true : null,
    disposalInvoiceNumber: null,
    writeoffDate: type === 'WRITTEN_OFF' ? '2026-05-01' : null,
    writeoffCircumstances: type === 'WRITTEN_OFF' ? 'Stolen from vehicle' : null,
    incidentReportRef: null,
    remoteWipePerformed: type === 'WRITTEN_OFF' ? true : null,
    notes: null,
    archived: false,
    performedBy: 'user-1',
    createdAt: '2026-07-22T12:00:00.000Z',
    updatedAt: '2026-07-22T12:00:00.000Z',
  };
}

async function mockApi(
  page: Page,
  status: string,
): Promise<{ posted: () => Record<string, unknown> | null }> {
  let posted: Record<string, unknown> | null = null;
  await page.route('**/api/v1/me', (route) => route.fulfill({ json: HR_ME }));
  await page.route('**/healthz', (route) => route.fulfill({ json: { status: 'ok' } }));
  await page.route('**/api/v1/notifications**', (route) =>
    route.fulfill({ json: { items: [], total: 0, page: 1, pageSize: 1, openCount: 0 } }),
  );
  await page.route('**/api/v1/schedules', (route) => route.fulfill({ json: { items: [] } }));
  await page.route(`**/api/v1/reports/depreciation/schedule/${ASSET_ID}`, (route) =>
    route.fulfill({ json: DEPRECIATION_TABLE }),
  );
  await page.route(`**/api/v1/assets/${ASSET_ID}/attachments`, (route) =>
    route.fulfill({ json: { items: [] } }),
  );
  await page.route(`**/api/v1/assets/${ASSET_ID}/decommission`, (route) => {
    if (route.request().method() === 'POST') {
      posted = route.request().postDataJSON() as Record<string, unknown>;
      return route.fulfill({
        status: 201,
        json: decommissionResult(String(posted.type)),
      });
    }
    return route.fulfill({ json: decommissionResult('SOLD') });
  });
  await page.route(`**/api/v1/assets/${ASSET_ID}`, (route) =>
    route.fulfill({ json: assetDetail(status) }),
  );
  return { posted: () => posted };
}

test('SOLD branch end to end: details → confirmation with gain → submit → receipts', async ({
  page,
}) => {
  const api = await mockApi(page, 'IN_STOCK');
  await page.goto(`/assets/${ASSET_ID}/decommission`);

  // Branch choice: Lost/Stolen-only write-off is NOT offered here.
  await expect(page.getByRole('button', { name: /^Sold/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Written Off/ })).toHaveCount(0);
  await page.getByRole('button', { name: /^Sold/ }).click();

  // Review is gated on the FR-152 required set.
  const review = page.getByRole('button', { name: 'Review' });
  await expect(review).toBeDisabled();

  await page.getByLabel('Buyer name').fill('Bob Buyer');
  await page.getByLabel('Email (optional)').fill('bob@example.com');
  await page.getByLabel('Sale price (USD)').fill('1250.00');
  await page.getByLabel('Sale date').fill('2026-05-01');
  await page.getByLabel('Condition at sale').selectOption('GOOD');
  await page.getByRole('checkbox', { name: 'Charger' }).check();
  await page.getByRole('checkbox', { name: 'Case' }).check();
  await expect(review).toBeEnabled();
  await review.click();

  // Confirmation: book value to be frozen + realized gain (1250 − 1000).
  await expect(page.getByTestId('book-value-preview')).toContainText('$1,000.00');
  await expect(page.getByTestId('gain-loss-preview')).toContainText('Realized gain: $250.00');
  await page.getByRole('button', { name: 'Confirm decommission' }).click();

  // Submitted payload matches the strict backend contract.
  await expect(page.getByRole('status')).toContainText('Book value frozen at $1,000.00');
  expect(api.posted()).toMatchObject({
    type: 'SOLD',
    buyerName: 'Bob Buyer',
    buyerEmail: 'bob@example.com',
    salePrice: '1250.00',
    saleDate: '2026-05-01',
    conditionAtDecommission: 'GOOD',
    partsIncluded: ['CHARGER', 'CASE'],
  });
  expect(api.posted()).not.toHaveProperty('buyerPhone');

  // Receipt upload step is offered (context=DECOMMISSION panel).
  await expect(page.getByTestId('attachment-dropzone')).toBeVisible();
});

test('DISPOSED branch: total-loss preview and payload', async ({ page }) => {
  const api = await mockApi(page, 'IN_STOCK');
  await page.goto(`/assets/${ASSET_ID}/decommission`);

  await page.getByRole('button', { name: /^Disposed/ }).click();
  await page.getByLabel('Disposal company').fill('EcoRecycle');
  await page.getByLabel('Disposal date').fill('2026-05-01');
  await page.getByLabel('Disposal cost (USD, 0.00 allowed)').fill('25.00');
  await page.getByLabel('Data destruction handling').selectOption('DESTROYED_BY_VENDOR');
  await page.getByLabel('Condition at disposal').selectOption('POOR');
  await page.getByRole('checkbox', { name: 'Certificate of destruction received' }).check();
  await page.getByRole('button', { name: 'Review' }).click();

  // Total loss = frozen book value + disposal cost (FR-155).
  await expect(page.getByTestId('book-value-preview')).toContainText('$1,000.00');
  await expect(page.getByTestId('gain-loss-preview')).toContainText(
    'Total loss (book value + cost): $1,025.00',
  );
  await page.getByRole('button', { name: 'Confirm decommission' }).click();

  await expect(page.getByRole('status')).toContainText(
    'Decommissioned (Disposed)'.replace('Decommissioned', 'AST-000001 decommissioned'),
  );
  expect(api.posted()).toMatchObject({
    type: 'DISPOSED',
    disposalCompany: 'EcoRecycle',
    disposalCost: '25.00',
    dataDestruction: 'DESTROYED_BY_VENDOR',
    destructionCertReceived: true,
    conditionAtDecommission: 'POOR',
  });
});

test('WRITTEN_OFF branch: only option for Lost/Stolen; requires circumstances + wipe flag (FR-156)', async ({
  page,
}) => {
  const api = await mockApi(page, 'LOST_STOLEN');
  await page.goto(`/assets/${ASSET_ID}/decommission`);

  // Write-off is preselected as the only branch — straight to details.
  await expect(
    page.getByText('write-off is the only available branch', { exact: false }),
  ).toBeVisible();
  const review = page.getByRole('button', { name: 'Review' });
  await expect(review).toBeDisabled();

  await page.getByLabel('Write-off date').fill('2026-05-01');
  await page.getByLabel('Circumstances').fill('Stolen from vehicle');
  await expect(review).toBeDisabled(); // wipe flag still unanswered
  await page.getByRole('radio', { name: 'Yes' }).check();
  await review.click();

  // Loss = frozen book value (FR-156).
  await expect(page.getByTestId('gain-loss-preview')).toContainText(
    'Write-off loss (book value): $1,000.00',
  );
  await page.getByRole('button', { name: 'Confirm decommission' }).click();

  await expect(page.getByRole('status')).toContainText('Written Off');
  expect(api.posted()).toMatchObject({
    type: 'WRITTEN_OFF',
    writeoffDate: '2026-05-01',
    writeoffCircumstances: 'Stolen from vehicle',
    remoteWipePerformed: true,
  });
});

test('decommissioned asset detail is read-only with the record card (FR-154)', async ({ page }) => {
  await mockApi(page, 'DECOMMISSIONED');
  await page.goto(`/assets/${ASSET_ID}`);

  // Record card renders the frozen value and sale outcome.
  const card = page.getByTestId('decommission-record');
  await expect(card).toContainText('Sold');
  await expect(card).toContainText('$1,000.00');
  await expect(card).toContainText('Realized gain');
  await expect(card).toContainText('$250.00');
  await expect(card).toContainText('Bob Buyer');

  // No edit or decommission entry points on a decommissioned asset.
  await expect(page.getByRole('link', { name: 'Edit' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: /Decommission…/ })).toHaveCount(0);
});

test('wizard entry on an already-decommissioned asset short-circuits', async ({ page }) => {
  await mockApi(page, 'DECOMMISSIONED');
  await page.goto(`/assets/${ASSET_ID}/decommission`);
  await expect(page.getByText('already decommissioned')).toBeVisible();
  await expect(page.getByRole('link', { name: 'View the record' })).toBeVisible();
});
