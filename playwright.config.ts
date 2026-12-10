import { defineConfig } from '@playwright/test';

const preview = process.env.COMMONWEALTH_TEST_URL;

export default defineConfig({
  testDir: './tests/browser',
  timeout: 120000,
  expect: { timeout: 15000 },
  fullyParallel: false,
  workers: 1,
  use: {
    baseURL: preview ?? 'http://127.0.0.1:5173',
    headless: true,
    launchOptions: process.env.COMMONWEALTH_CHROME
      ? { executablePath: process.env.COMMONWEALTH_CHROME }
      : {},
  },
  webServer: preview ? undefined : {
    command: 'npm run dev -- --host 127.0.0.1 --port 5173 --strictPort',
    url: 'http://127.0.0.1:5173',
    reuseExistingServer: !process.env.CI,
  },
});
