import { defineConfig } from 'vitest/config';

// V8 instrumentation slows the heaviest tests (the rolling-backup runner, up to 3.5 s locally and
// up to 5.6 s on a CI runner, as measured in #90) past vitest's 5 s default, so with coverage on they get 8 s. The D12
// snapshot tests no longer need it: their cap is injected (`snapshotLimits`), so they take
// milliseconds, except the default-limit round trip, which has its own 30 s timeout. Plain `pnpm test` (and `pnpm gate`) keeps the 5 s default.
const coverageRun = process.argv.includes('--coverage');

// `VITEST_MAX_WORKERS=4` means four workers and `VITEST_MAX_WORKERS=25%` a share of the cores; unset is half.
const workersEnv = process.env.VITEST_MAX_WORKERS || '50%';
const localMaxWorkers = /^\d+$/.test(workersEnv) ? Number(workersEnv) : workersEnv;

export default defineConfig({
  // The Dexie build the web app ships (apps/web/vite.config.ts), so tests run the same code.
  resolve: { alias: [{ find: /^dexie$/, replacement: 'dexie/dist/modern/dexie.mjs' }] },
  test: {
    include: [
      'packages/**/src/**/*.test.ts',
      'packages/**/tests/**/*.test.ts',
      'packages/**/tests/**/*.test.tsx',
      'apps/**/tests/**/*.test.ts',
      'tools/**/tests/**/*.test.ts',
      'scripts/tests/**/*.test.mjs',
      'tests/unit/**/*.test.ts',
    ],
    // Node by default; a UI render test opts into a DOM with `// @vitest-environment happy-dom`.
    environment: 'node',
    globals: false,
    // Local runs only: a PC shared by several sessions starts one worker per core, each takes seconds to
    // boot, and `pnpm verify` then fails on "Timeout waiting for worker to respond" (398 workers, 415 s).
    // Half the cores boots fewer at once and finishes sooner under load. CI (`CI` is set) keeps vitest's
    // default, so its behaviour and timings do not change; `VITEST_MAX_WORKERS` overrides either way.
    ...(process.env.CI && !process.env.VITEST_MAX_WORKERS ? {} : { maxWorkers: localMaxWorkers }),
    ...(coverageRun ? { testTimeout: 8_000 } : {}),
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**', 'apps/*/src/**', 'tools/*/src/**'],
      reporter: ['text-summary', 'json-summary'],
      reportsDirectory: 'coverage',
      // Raised on 2026-12-12 to each number rounded down, minus 1, from CI's measured 81.1 statements / 71.91 branches /
      // 76.9 functions / 82.78 lines (run 48889158622): open branches and Node or V8 versions shift
      // coverage a little. To adjust, run `pnpm coverage` on main and set each to its measured
      // number rounded down, minus 1. Never lower one to pass a run: add the missing tests.
      thresholds: { statements: 80, branches: 70, functions: 75, lines: 81 },
    },
  },
});
