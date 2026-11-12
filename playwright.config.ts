// Purpose: Playwright smoke tests run against a production build (no browser download needed for request tests).
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: 'html',
  use: {
    baseURL: 'http://localhost:3000',
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: {
    // Production server with dummy secrets: the smoke tests never reach Google or the database.
    command: 'node node_modules/next/dist/bin/next start',
    env: {
      SKIP_ENV_VALIDATION: '1',
      AUTH_SECRET: 'e2e-secret-e2e-secret-e2e-secret-00',
      AUTH_TRUST_HOST: 'true',
      DATABASE_URL: 'postgres://e2e:e2e@127.0.0.1:1/e2e',
      NEXT_PUBLIC_APP_URL: 'http://localhost:3000',
      DOWNLOAD_SIGNING_KEY: 'e2e-download-signing-key-000000000000',
      API_KEY_PEPPER: 'e2e-pepper-000000000000000000000000000',
      UPSTASH_REDIS_REST_URL: 'https://example.invalid',
      UPSTASH_REDIS_REST_TOKEN: 'x',
    },
    url: 'http://localhost:3000',
    reuseExistingServer: !process.env.CI,
  },
});
