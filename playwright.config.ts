import { defineConfig } from '@playwright/test';

const origin = 'http://127.0.0.1:4319';

// Keep seven critical workflows. Test policy: tmp/requirements/testing-policy.md.
export default defineConfig({
  testDir: './tests/browser',
  testMatch: 'critical.spec.ts',
  maxFailures: 1,
  timeout: 20_000,
  globalTimeout: 90_000,
  workers: 1,
  use: { baseURL: origin, screenshot: 'only-on-failure' },
  webServer: {
    env: { FOUNDRY_VITE_CACHE_DIR: 'node_modules/.vite-browser-tests', FOUNDRY_BROWSER_TEST: '1' },
    command: 'npm run dev -- --mode hosted --host 127.0.0.1 --port 4319 --strictPort',
    url: origin,
  },
});
