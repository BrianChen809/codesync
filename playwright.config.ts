import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  // This milestone deliberately has one shared room. Isolate tests by running
  // them serially; each test can still open independently connected browsers.
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  use: { baseURL: 'http://127.0.0.1:5174', trace: 'retain-on-failure' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile-chromium', use: { ...devices['Pixel 7'], defaultBrowserType: 'chromium' } },
  ],
  webServer: [
    {
      command: 'node apps/server/src/index.ts',
      url: 'http://127.0.0.1:3002/api/health',
      env: {
        DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgresql://codesync:codesync_dev@127.0.0.1:55433/codesync_test',
        PORT: '3002', FRONTEND_ORIGIN: 'http://127.0.0.1:5174',
      },
      reuseExistingServer: false,
    },
    {
      command: 'npm run dev --workspace @codesync/web -- --port 5174',
      url: 'http://127.0.0.1:5174',
      env: { CODESYNC_BACKEND_URL: 'http://127.0.0.1:3002' },
      reuseExistingServer: false,
    },
  ],
});
