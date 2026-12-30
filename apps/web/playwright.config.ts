import { defineConfig } from '@playwright/test';

// The demo: both apps on one page, no server behind them.
export default defineConfig({
  testDir: './e2e',
  testMatch: ['demo.spec.ts', 'access.spec.ts'],
  timeout: 45_000,
  fullyParallel: true,
  workers: 2,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:4174',
    locale: 'en-GB',
    timezoneId: 'Europe/Amsterdam',
    viewport: { width: 1360, height: 860 },
    // Set CHROME_PATH to use a browser that is already installed. Otherwise the whole of Chromium, not the small one that Playwright starts by itself: that one has no notifications.
    ...(process.env.CHROME_PATH ? { launchOptions: { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] } } : { channel: 'chromium' }),
  },
  webServer: { command: 'npx vite build --mode demo && npx vite preview --mode demo --outDir dist-demo --port 4174 --strictPort', port: 4174, reuseExistingServer: true },
});
