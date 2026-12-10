import { defineConfig, devices } from '@playwright/test';

/**
 * Store screenshots (`pnpm screenshots:store`). Kept out of `pnpm test:e2e` (its own testDir) and out
 * of `pnpm verify`. Serves the production build of `apps/web`, so run `pnpm build` first.
 * Own port: set `E2E_PORT` if 4404 is taken (parallel worktrees must not share one).
 */
const PORT = Number(process.env['E2E_PORT'] ?? 4404);
const BASE_URL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: './tests/store-screenshots',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  reporter: [['list']],
  use: { ...devices['Desktop Chrome'], baseURL: BASE_URL },
  webServer: {
    command: `pnpm --filter @flash/web preview --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: BASE_URL,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
