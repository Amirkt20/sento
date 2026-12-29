import { defineConfig } from '@playwright/test';
import demo from './playwright.config.ts';

// The real app, as it was built, from the real API with its worker, Postgres and Redis. All of it is started here and gone afterwards.
export default defineConfig({
  ...demo,
  testMatch: 'live.spec.ts',
  fullyParallel: false,
  workers: 1,
  use: { ...demo.use, baseURL: 'http://localhost:4000' },
  webServer: { command: 'npm run build && node --import tsx ../api/scripts/stack.ts', url: 'http://localhost:4000/readyz', timeout: 120_000, reuseExistingServer: true, gracefulShutdown: { signal: 'SIGTERM', timeout: 15_000 } },
});
