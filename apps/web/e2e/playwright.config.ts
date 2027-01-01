import { defineConfig, devices } from '@playwright/test';

export const API_PORT = 4310; // also in the build:e2e script: the API address is built into the web app
export const WEB_ORIGIN = 'http://localhost:4311';

export default defineConfig({
  testDir: '.',
  testMatch: '*.e2e.ts',
  outputDir: '../test-results',
  globalSetup: './global-setup.ts',
  // No retries: a test that passes only the second time has found a defect in the app or in the test.
  retries: 0,
  forbidOnly: !!process.env.CI,
  workers: 4,
  fullyParallel: true,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [['list'], ['github'], ['html', { open: 'never', outputFolder: '../playwright-report' }]] : 'list',
  use: {
    baseURL: WEB_ORIGIN,
    screenshot: 'only-on-failure',
    trace: 'off',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    // Android Chrome: every page for one account, and the scanner, which is used mostly on phones.
    { name: 'phone', use: { ...devices['Pixel 7'] }, testMatch: ['pages.e2e.ts', 'scan.e2e.ts'], grep: /admin@a.test|scan\.e2e/ },
  ],
});
