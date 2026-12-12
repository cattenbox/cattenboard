import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.e2e.ts',
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:5175',
    headless: true,
    // Tests assert English accessible names, whatever the developer's OS language is.
    locale: 'en-US',
  },
  projects: [
    {
      name: 'desktop-chromium',
      testIgnore: /mobilePadPhase1\.e2e\.ts/,
      use: {
        browserName: 'chromium',
        channel: 'chrome',
        viewport: { width: 1280, height: 800 },
      },
    },
    {
      name: 'phone-390x844-touch',
      testMatch: /mobilePadPhase1\.e2e\.ts/,
      use: {
        browserName: 'webkit',
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
        deviceScaleFactor: 3,
      },
    },
    {
      name: 'pad-portrait-768x1024-touch',
      testMatch: /mobilePadPhase1\.e2e\.ts/,
      use: {
        browserName: 'webkit',
        viewport: { width: 768, height: 1024 },
        hasTouch: true,
        isMobile: false,
        deviceScaleFactor: 2,
      },
    },
    {
      name: 'pad-landscape-1180x820-touch',
      testMatch: /mobilePadPhase1\.e2e\.ts/,
      use: {
        browserName: 'webkit',
        viewport: { width: 1180, height: 820 },
        hasTouch: true,
        isMobile: false,
        deviceScaleFactor: 2,
      },
    },
  ],
  webServer: {
    command: 'bun run dev -- --host 127.0.0.1 --port 5175 --strictPort',
    url: 'http://127.0.0.1:5175/e2e/canvas-harness.html',
    // Never reuse a developer server: it may carry a real Clerk key and would
    // silently run these tests in signed-in mode against real services.
    // A busy port is an explicit error instead (strictPort + no reuse).
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      // Process env wins over .env in Vite, including an empty string:
      // the app always boots in no-login mode for E2E.
      VITE_CLERK_PUBLISHABLE_KEY: '',
      // Reserved .invalid TLD: there is no API to talk to. openEditor() fails
      // any test that requests a non-local origin, including this one.
      VITE_API_ENDPOINT: 'http://api.e2e.invalid',
      // Keep test crashes, traces and replays out of the real Sentry project.
      VITE_SENTRY_DSN: '',
      VITE_ANALYTICS_SCRIPT: '',
    },
  },
});
