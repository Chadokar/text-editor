import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: 'http://127.0.0.1:3100',
    headless: true,
    viewport: { width: 1440, height: 1000 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'node --import tsx apps/server/src/index.ts',
    url: 'http://127.0.0.1:3100/api/health',
    timeout: 60_000,
    reuseExistingServer: false,
    env: { PORT: '3100', HOST: '127.0.0.1', DATA_DIR: '.tools/e2e' },
  },
});
