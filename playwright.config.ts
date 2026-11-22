import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.e2e.ts',
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:5175',
    viewport: { width: 1280, height: 800 },
    channel: 'chrome',
    headless: true,
  },
  webServer: {
    command: 'bun run dev -- --host 127.0.0.1 --port 5175',
    url: 'http://127.0.0.1:5175/e2e/canvas-harness.html',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
