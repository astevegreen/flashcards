import { defineConfig, devices } from '@playwright/test';

/**
 * `pnpm bench:browser` (scripts/bench-browser.mjs): boot timings in a real Chromium against the
 * bench build (`.cache/bench-browser/dist`, a production build that keeps the `boot:*` marks).
 * Not part of `pnpm test:e2e`, `pnpm verify` or CI. Its own server, never reused: a server already
 * on the port serves the plain build, which has no marks.
 */
const PORT = Number(process.env['E2E_PORT'] ?? 4173);
const BASE_URL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: '.',
  testMatch: /\.bench\.ts$/,
  workers: 1,
  retries: 0,
  // Seeding 20k cards and booting them under a 4x CPU throttle takes minutes.
  timeout: 30 * 60_000,
  reporter: [['list']],
  use: { baseURL: BASE_URL, ...devices['Desktop Chrome'] },
  webServer: {
    command: `pnpm --filter @flash/web exec vite preview --outDir ../../.cache/bench-browser/dist --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: BASE_URL,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
