import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/ui',
  timeout: 50_000,
  fullyParallel: true,
  workers: 2,
  reporter: 'list',
  use: {
    channel: 'chrome',
    actionTimeout: 10_000,
    baseURL: 'http://127.0.0.1:1420',
    viewport: { width: 1200, height: 800 },
    locale: 'uk-UA',
    timezoneId: 'Europe/Kyiv',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'npm run dev',
    url: 'http://127.0.0.1:1420',
    reuseExistingServer: true,
  },
});
