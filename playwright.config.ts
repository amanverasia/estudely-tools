import { defineConfig, devices } from '@playwright/test'

// The suite drives the built dist/ through `wrangler dev` (local mode, no
// --remote), which applies public/_headers the way Workers Static Assets does.
const BASE = process.env.PDF_BASE_URL ?? 'http://127.0.0.1:8788'

export default defineConfig({
  testDir: 'e2e',
  globalSetup: './e2e/global-setup.ts',
  timeout: 90_000,
  expect: { timeout: 20_000 },
  retries: process.env.CI ? 1 : 0, // one retry on CI only; a retried pass is reported as flaky
  // Stress specs (large generated PDFs) run only with STRESS=1: npm run e2e:stress.
  grepInvert: process.env.STRESS ? undefined : /@stress/,
  reporter: [['list']],
  preserveOutput: 'failures-only',
  use: { baseURL: BASE, acceptDownloads: true, trace: 'retain-on-failure' },
  webServer: process.env.PDF_BASE_URL ? undefined : {
    command: 'WRANGLER_SEND_METRICS=false npx wrangler dev --port 8788 --ip 127.0.0.1',
    url: BASE,
    reuseExistingServer: true,
    timeout: 60_000,
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
    { name: 'mobile-chrome', use: { ...devices['Pixel 7'] }, grep: /@mobile/ },
    { name: 'mobile-safari', use: { ...devices['iPhone 15'] }, grep: /@mobile/ },
  ],
})
