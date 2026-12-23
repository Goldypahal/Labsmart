import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 60_000,
  retries: process.env.CI ? 1 : 0,
  use: {
    baseURL: process.env.LAB_PORTAL_URL || 'http://127.0.0.1:5174',
    acceptDownloads: true,
    headless: true,
  },
});
