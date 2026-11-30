import base from './playwright.config';
import { defineConfig } from '@playwright/test';
export default defineConfig({
  ...base,
  retries: 0,
  outputDir: '/private/tmp/cmx-tmx-scoring-results',
  use: { ...base.use, baseURL: 'http://127.0.0.1:5199' },
  webServer: {
    command: 'NODE_OPTIONS=--max-old-space-size=4096 pnpm exec vite --host 127.0.0.1 --port 5199 --strictPort',
    cwd: '..',
    url: 'http://127.0.0.1:5199',
    reuseExistingServer: false,
    timeout: 60000,
  },
});
