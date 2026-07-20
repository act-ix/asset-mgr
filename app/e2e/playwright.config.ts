import { defineConfig, devices } from '@playwright/test';

/**
 * E2E config (testplan §3). Specs that only exercise client behavior mock
 * the API with page.route, so the Vite dev server alone is enough; full-stack
 * specs (P9-03) will point baseURL at the compose app instead.
 */
export default defineConfig({
  testDir: '.',
  testMatch: '**/*.e2e.ts',
  timeout: 60_000,
  use: {
    baseURL: 'http://localhost:5173',
    ...devices['Desktop Chrome'],
  },
  webServer: {
    command: 'npm --prefix ../web run dev -- --port 5173 --strictPort',
    url: 'http://localhost:5173',
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
