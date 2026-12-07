import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';
const origin = process.env.FOUNDRY_KMP_TEST_ORIGIN;
export default defineConfig({
  testDir: './tests', testMatch: '**/*.spec.mjs', workers: 1,
  timeout: 45000, expect: { timeout: 10000 },
  outputDir: './test-results/browser',
  use: { baseURL: origin || 'http://127.0.0.1:8081', viewport: { width: 1440, height: 1000 }, screenshot: 'only-on-failure', trace: 'retain-on-failure' },
  webServer: origin ? undefined : { command: 'node scripts/serve.mjs', cwd: fileURLToPath(new URL('.', import.meta.url)), url: 'http://127.0.0.1:8081', reuseExistingServer: true },
});
