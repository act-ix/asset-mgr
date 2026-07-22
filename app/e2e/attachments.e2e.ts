/**
 * P5-05 AC (FR-120–123, D§12): upload → scan → download happy path with the
 * scan stubbed — the API mock returns the new attachment as PENDING
 * ("Scanning…") and flips it to CLEAN on the next poll, standing in for the
 * ClamAV Lambda + sweep job. The S3 PUT/GET go to a mocked presigned origin.
 * Real scanning is covered live (P5-02 evidence) and at the integration
 * layer (P5-03/P5-04 suites).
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

const ASSET_ID = '00000000-0000-7000-8000-000000000001';
const S3 = 'https://attachments-bucket.s3.test';

const DETAIL = {
  id: ASSET_ID,
  assetTag: 'AST-000001',
  category: 'LAPTOP',
  manufacturer: { id: '00000000-0000-7000-8000-0000000000a1', name: 'Lenovo' },
  manufacturerOther: null,
  model: 'ThinkPad X1',
  modelNumber: null,
  serialNumber: 'SN-ATTACH-1',
  physicalAssetTag: null,
  status: 'IN_STOCK',
  currentCondition: 'GOOD',
  notes: null,
  specs: { os: 'Linux', ramGb: 32 },
  assignedTo: null,
  purchase: null,
  warranty: null,
  depreciationScheduleId: null,
  computed: {
    monthsElapsed: null,
    lifecycleEndDate: null,
    currentValue: null,
    schedule: { name: 'Global default', source: 'GLOBAL', lifeMonths: 36 },
  },
  createdAt: '2025-05-01T12:00:00.000Z',
  updatedAt: '2025-06-01T12:00:00.000Z',
};

interface MockAttachment {
  id: string;
  assetId: string;
  originalFilename: string;
  contentType: string;
  sizeBytes: number;
  scanStatus: string;
  context: string;
  uploadedBy: string;
  createdAt: string;
}

interface MockState {
  items: MockAttachment[];
  s3Puts: number;
  s3Gets: number;
  downloadUrlCalls: number;
  deletes: string[];
}

/**
 * Stateful mock: POST creates a PENDING row + presigned-PUT stub; each list
 * response after a completed S3 PUT flips PENDING → CLEAN (the "scan").
 */
async function mockApi(page: Page, me = HR_ME): Promise<MockState> {
  const state: MockState = { items: [], s3Puts: 0, s3Gets: 0, downloadUrlCalls: 0, deletes: [] };
  const servedPending = new Set<string>();
  let nextId = 0;

  await page.route('**/api/v1/me', (route) => route.fulfill({ json: me }));
  await page.route('**/healthz', (route) => route.fulfill({ json: { status: 'ok' } }));
  // The P6-04 header bell polls notifications on every page.
  await page.route('**/api/v1/notifications**', (route) =>
    route.fulfill({ json: { items: [], total: 0, page: 1, pageSize: 1, openCount: 0 } }),
  );
  await page.route(`**/api/v1/assets/${ASSET_ID}`, (route) => route.fulfill({ json: DETAIL }));

  await page.route(`**/api/v1/assets/${ASSET_ID}/attachments`, (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as {
        filename: string;
        contentType: string;
        sizeBytes: number;
      };
      const attachment: MockAttachment = {
        id: `00000000-0000-7000-8000-0000000000f${nextId++}`,
        assetId: ASSET_ID,
        originalFilename: body.filename,
        contentType: body.contentType,
        sizeBytes: body.sizeBytes,
        scanStatus: 'PENDING',
        context: 'ASSET',
        uploadedBy: me.id,
        createdAt: new Date().toISOString(),
      };
      state.items.push(attachment);
      return route.fulfill({
        status: 201,
        json: {
          attachment,
          upload: {
            url: `${S3}/attachments/${ASSET_ID}/${attachment.id}?X-Amz-Expires=300`,
            method: 'PUT',
            expiresInSeconds: 300,
            headers: { 'Content-Type': body.contentType },
          },
        },
      });
    }
    // Scan stub: a PENDING row is served as "Scanning…" once, then flips to
    // CLEAN for the next poll — standing in for Lambda scan + sweep.
    for (const item of state.items) {
      if (item.scanStatus === 'PENDING') {
        if (servedPending.has(item.id)) item.scanStatus = 'CLEAN';
        else servedPending.add(item.id);
      }
    }
    return route.fulfill({ json: { items: state.items } });
  });

  await page.route(`${S3}/**`, (route) => {
    if (route.request().method() === 'PUT') {
      state.s3Puts += 1;
      return route.fulfill({ status: 200, body: '' });
    }
    state.s3Gets += 1;
    return route.fulfill({
      status: 200,
      headers: { 'Content-Disposition': 'attachment; filename="receipt.pdf"' },
      contentType: 'application/pdf',
      body: '%PDF-1.4 stub',
    });
  });

  await page.route('**/api/v1/attachments/*/download-url', (route) => {
    state.downloadUrlCalls += 1;
    return route.fulfill({
      json: { url: `${S3}/download/receipt.pdf?X-Amz-Expires=300`, expiresInSeconds: 300 },
    });
  });

  await page.route('**/api/v1/attachments/*', (route) => {
    if (route.request().method() === 'DELETE') {
      const id = route.request().url().split('/').pop()!;
      state.deletes.push(id);
      state.items = state.items.filter((i) => i.id !== id);
      return route.fulfill({ status: 204, body: '' });
    }
    return route.fallback();
  });

  return state;
}

const PDF_FILE = {
  name: 'receipt.pdf',
  mimeType: 'application/pdf',
  buffer: Buffer.from('%PDF-1.4 e2e fixture'),
};

test('upload → scan → download happy path (P5-05 AC)', async ({ page }) => {
  const api = await mockApi(page);
  await page.goto(`/assets/${ASSET_ID}`);
  await expect(page.getByText('No attachments.')).toBeVisible();

  // Upload through the picker (drag-drop shares the same handler).
  await page.getByLabel('Add files').setInputFiles(PDF_FILE);

  // Direct-to-S3 PUT happened and the row appears scanning (PENDING).
  await expect(page.getByText('receipt.pdf')).toBeVisible();
  await expect(page.getByText('Scanning…')).toBeVisible();
  expect(api.s3Puts).toBe(1);

  // The list polls while PENDING; the stubbed scan flips it to CLEAN.
  await expect(page.getByText('Clean')).toBeVisible({ timeout: 10_000 });

  // Download: URL minted via POST (never in the address bar), fetched from S3.
  await page.getByRole('button', { name: 'Download receipt.pdf' }).click();
  await expect.poll(() => api.downloadUrlCalls).toBe(1);
  await expect.poll(() => api.s3Gets).toBe(1);
});

test('upload rejects a disallowed type client-side before any request', async ({ page }) => {
  const api = await mockApi(page);
  await page.goto(`/assets/${ASSET_ID}`);

  await page.getByLabel('Add files').setInputFiles({
    name: 'setup.exe',
    mimeType: 'application/x-msdownload',
    buffer: Buffer.from('MZ'),
  });

  await expect(page.getByRole('alert')).toHaveText('This file type is not allowed.');
  expect(api.items).toHaveLength(0);
  expect(api.s3Puts).toBe(0);
});

test('delete asks for confirmation and removes the row (P5-04 API)', async ({ page }) => {
  const api = await mockApi(page);
  await page.goto(`/assets/${ASSET_ID}`);
  await page.getByLabel('Add files').setInputFiles(PDF_FILE);
  await expect(page.getByText('Clean')).toBeVisible({ timeout: 10_000 });

  // Dismissing the confirm leaves the attachment alone.
  page.once('dialog', (dialog) => void dialog.dismiss());
  await page.getByRole('button', { name: 'Delete receipt.pdf' }).click();
  await expect(page.getByText('receipt.pdf')).toBeVisible();
  expect(api.deletes).toHaveLength(0);

  // Accepting it deletes and refreshes the list.
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'Delete receipt.pdf' }).click();
  await expect(page.getByText('No attachments.')).toBeVisible();
  expect(api.deletes).toHaveLength(1);
});

test('grid view shows type tiles with the same actions', async ({ page }) => {
  await mockApi(page);
  await page.goto(`/assets/${ASSET_ID}`);
  await page.getByLabel('Add files').setInputFiles(PDF_FILE);
  await expect(page.getByText('Clean')).toBeVisible({ timeout: 10_000 });

  await page.getByRole('button', { name: 'Grid' }).click();
  await expect(page.getByText('PDF', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download receipt.pdf' })).toBeVisible();
});

test('View Only sees attachments but no upload or delete (FR-120/165)', async ({ page }) => {
  const api = await mockApi(page, VIEWER_ME);
  api.items.push({
    id: '00000000-0000-7000-8000-0000000000aa',
    assetId: ASSET_ID,
    originalFilename: 'manual.pdf',
    contentType: 'application/pdf',
    sizeBytes: 1024,
    scanStatus: 'CLEAN',
    context: 'ASSET',
    uploadedBy: 'user-1',
    createdAt: '2026-07-01T00:00:00.000Z',
  });
  await page.goto(`/assets/${ASSET_ID}`);

  await expect(page.getByText('manual.pdf')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download manual.pdf' })).toBeEnabled();
  await expect(page.getByTestId('attachment-dropzone')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Delete manual.pdf' })).toHaveCount(0);
});

test('infected attachments show the red badge with download disabled (FR-123)', async ({
  page,
}) => {
  const api = await mockApi(page);
  api.items.push({
    id: '00000000-0000-7000-8000-0000000000ab',
    assetId: ASSET_ID,
    originalFilename: 'eicar.txt',
    contentType: 'text/plain',
    sizeBytes: 68,
    scanStatus: 'INFECTED',
    context: 'ASSET',
    uploadedBy: 'user-1',
    createdAt: '2026-07-01T00:00:00.000Z',
  });
  await page.goto(`/assets/${ASSET_ID}`);

  await expect(page.getByText('Infected')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download eicar.txt' })).toBeDisabled();
});
