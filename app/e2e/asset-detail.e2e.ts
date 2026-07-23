/**
 * P4-08 AC (FR-101/111/112): the detail page renders the computed
 * depreciation block, and the effective schedule name + source update when
 * an override is set or cleared (FR-112 #3). Value correctness against the
 * P4-05 fixtures is integration-layer coverage (schedules.integration.ts);
 * here the API is mocked with page.route and the UI reactions are asserted.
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

const SCHEDULE = {
  id: '00000000-0000-7000-8000-00000000005a',
  name: 'Laptops 48mo',
  usefulLifeMonths: 48,
  archived: false,
};

const ASSET_ID = '00000000-0000-7000-8000-000000000001';

type Detail = Record<string, unknown> & {
  depreciationScheduleId: string | null;
  assignedTo: { id: string; fullName: string; primaryEmail: string } | null;
  status: string;
  computed: {
    monthsElapsed: number | null;
    lifecycleEndDate: string | null;
    currentValue: string | null;
    schedule: { name: string; source: string; lifeMonths: number };
  };
};

function baseDetail(): Detail {
  return {
    id: ASSET_ID,
    assetTag: 'AST-000001',
    category: 'LAPTOP',
    manufacturer: { id: '00000000-0000-7000-8000-0000000000a1', name: 'Samsung' },
    manufacturerOther: null,
    model: 'Galaxy Book4',
    modelNumber: 'NP940X',
    serialNumber: 'SN-DETAIL-1',
    physicalAssetTag: 'TAG-42',
    status: 'ASSIGNED',
    currentCondition: 'GOOD',
    notes: 'Deployed to design team.',
    specs: { os: 'Windows', ramGb: 16, cpu: 'Core Ultra 7', tpmPresent: true },
    assignedTo: {
      id: '00000000-0000-7000-8000-0000000000e1',
      fullName: 'Dana Employee',
      primaryEmail: 'dana@example.com',
    },
    purchase: {
      price: '1500.00',
      purchaseDate: '2025-05-01',
      vendor: 'CDW',
      poInvoiceNumber: 'PO-1001',
      paymentMethod: 'CORPORATE_CARD',
      conditionAtPurchase: 'NEW',
    },
    warranty: {
      warrantyType: 'MANUFACTURER',
      startDate: '2025-05-01',
      endDate: '2027-05-01',
      providerContact: null,
      termsNotes: null,
    },
    depreciationScheduleId: null as string | null,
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

/**
 * Stateful mock: PATCHes merge into the record, and a schedule override
 * flips the computed schedule between GLOBAL and ASSET the way the D§5.5
 * resolution would.
 */
async function mockApi(
  page: Page,
  me = HR_ME,
): Promise<{ detail: Detail; patches: Record<string, unknown>[] }> {
  const state = { detail: baseDetail(), patches: [] as Record<string, unknown>[] };
  await page.route('**/api/v1/me', (route) => route.fulfill({ json: me }));
  await page.route('**/healthz', (route) => route.fulfill({ json: { status: 'ok' } }));
  // The P6-04 header bell polls notifications on every page.
  await page.route('**/api/v1/notifications**', (route) =>
    route.fulfill({ json: { items: [], total: 0, page: 1, pageSize: 1, openCount: 0 } }),
  );
  await page.route('**/api/v1/schedules', (route) =>
    route.fulfill({ json: { items: [SCHEDULE] } }),
  );
  await page.route(`**/api/v1/assets/${ASSET_ID}`, (route) => {
    if (route.request().method() === 'PATCH') {
      const patch = route.request().postDataJSON() as Record<string, unknown>;
      state.patches.push(patch);
      if ('depreciationScheduleId' in patch) {
        const id = patch.depreciationScheduleId as string | null;
        state.detail.depreciationScheduleId = id;
        state.detail.computed = {
          ...state.detail.computed,
          currentValue: id ? '1062.50' : '916.67',
          schedule: id
            ? { name: SCHEDULE.name, source: 'ASSET', lifeMonths: SCHEDULE.usefulLifeMonths }
            : { name: 'Global default', source: 'GLOBAL', lifeMonths: 36 },
        };
      }
      if ('assignedTo' in patch && patch.assignedTo === null) {
        state.detail.assignedTo = null;
        state.detail.status = 'IN_STOCK'; // FR-105 auto transition
      }
      if (typeof patch.status === 'string') state.detail.status = patch.status;
      return route.fulfill({ json: state.detail });
    }
    return route.fulfill({ json: state.detail });
  });
  return state;
}

test('renders the full record with the computed depreciation block (FR-111)', async ({ page }) => {
  await mockApi(page);
  await page.goto(`/assets/${ASSET_ID}`);

  await expect(page.getByRole('heading', { name: 'AST-000001' })).toBeVisible();
  await expect(page.getByText('SN-DETAIL-1')).toBeVisible();
  await expect(page.getByText('TAG-42')).toBeVisible();

  // Computed block: age, current value, lifecycle date, schedule + source.
  await expect(page.getByText('14 months (1 yr 2 mo)')).toBeVisible();
  await expect(page.getByText('$916.67')).toBeVisible();
  await expect(page.getByText('2028-05-01')).toBeVisible();
  await expect(page.getByText('Global default')).toBeVisible();
  await expect(page.getByText('· global default · 36 mo')).toBeVisible();

  // Specs render with their labels; booleans humanized.
  await expect(page.getByText('Core Ultra 7')).toBeVisible();
  await expect(page.getByText('TPM present')).toBeVisible();

  // Audit-visible timestamps.
  await expect(page.getByText('Created')).toBeVisible();
  await expect(page.getByText('Last updated')).toBeVisible();
});

test('schedule source updates when an override is set and cleared (P4-08 AC, FR-112 #3)', async ({
  page,
}) => {
  const api = await mockApi(page);
  await page.goto(`/assets/${ASSET_ID}`);

  await expect(page.getByText('· global default · 36 mo')).toBeVisible();

  // Set the override → source flips to asset, value recomputes.
  await page.getByLabel('Override schedule').selectOption(SCHEDULE.id);
  await page.getByRole('button', { name: 'Apply override' }).click();
  // (the dropdown option also says "Laptops 48mo" — assert inside the dl)
  await expect(page.locator('dd', { hasText: 'Laptops 48mo' })).toBeVisible();
  await expect(page.getByText('· asset override · 48 mo')).toBeVisible();
  await expect(page.getByText('$1062.50')).toBeVisible();
  expect(api.patches[0]).toEqual({ depreciationScheduleId: SCHEDULE.id });

  // Clear it → back to the global default.
  await page.getByRole('button', { name: 'Clear override' }).click();
  await expect(page.getByText('· global default · 36 mo')).toBeVisible();
  await expect(page.getByText('$916.67')).toBeVisible();
  expect(api.patches[1]).toEqual({ depreciationScheduleId: null });
});

test('status transition PATCHes and re-renders the badge (FR-105)', async ({ page }) => {
  const api = await mockApi(page);
  await page.goto(`/assets/${ASSET_ID}`);

  await page.getByLabel('Change status').selectOption('IN_REPAIR');
  await page.getByRole('button', { name: 'Apply status' }).click();
  await expect(page.getByText('In Repair').first()).toBeVisible();
  expect(api.patches[0]).toEqual({ status: 'IN_REPAIR' });
});

test('unassign clears the assignee and auto-returns to In Stock (FR-105)', async ({ page }) => {
  const api = await mockApi(page);
  await page.goto(`/assets/${ASSET_ID}`);

  await expect(page.getByText('Dana Employee')).toBeVisible();
  await page.getByRole('button', { name: 'Unassign' }).click();
  await expect(page.getByText('In Stock').first()).toBeVisible();
  expect(api.patches[0]).toEqual({ assignedTo: null });

  // The employees typeahead (P8-03) replaces the unassign button.
  await expect(page.getByLabel('Assign to employee')).toBeVisible();
});

test('employees typeahead searches active employees and assigns (FR-172, P8-03)', async ({
  page,
}) => {
  const api = await mockApi(page);
  const queries: string[] = [];
  await page.route('**/api/v1/employees**', (route) => {
    queries.push(new URL(route.request().url()).searchParams.get('query') ?? '');
    void route.fulfill({
      json: {
        items: [
          {
            id: '00000000-0000-7000-8000-0000000000e2',
            fullName: 'Erin Engineer',
            primaryEmail: 'erin@example.com',
            orgUnitPath: '/Engineering',
          },
        ],
      },
    });
  });
  await page.goto(`/assets/${ASSET_ID}`);

  // Unassign, then search-and-pick a replacement from the typeahead.
  await page.getByRole('button', { name: 'Unassign' }).click();
  const input = page.getByLabel('Assign to employee');
  await input.fill('erin');
  // Debounced (200 ms) search fires with the typed term (FR-172).
  await expect.poll(() => queries).toContain('erin');
  await expect(page.getByRole('option').getByText('Erin Engineer')).toBeVisible();
  await page.getByRole('option').getByText('Erin Engineer').click();

  await expect.poll(() => api.patches.length).toBe(2);
  expect(api.patches[1]).toEqual({ assignedTo: '00000000-0000-7000-8000-0000000000e2' });
  expect(queries).toContain('erin');
});

test('View Only sees the record but no mutation controls (FR-165)', async ({ page }) => {
  await mockApi(page, VIEWER_ME);
  await page.goto(`/assets/${ASSET_ID}`);

  await expect(page.getByRole('heading', { name: 'AST-000001' })).toBeVisible();
  await expect(page.getByText('$916.67')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Edit' })).toHaveCount(0);
  await expect(page.getByLabel('Override schedule')).toHaveCount(0);
  await expect(page.getByLabel('Change status')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Unassign' })).toHaveCount(0);
});
