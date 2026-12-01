import { defineConfig } from '@playwright/test';

const baseURL = 'http://127.0.0.1:4174/gridkit-web/';

export default defineConfig({
  testMatch: 'pages.spec.ts',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  use: { baseURL, channel: 'chromium', trace: 'retain-on-failure' },
  webServer: { command: 'pnpm serve', url: baseURL },
});
