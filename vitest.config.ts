import { defineConfig } from 'vitest/config';

// V8 instrumentation slows the heaviest tests (the rolling-backup runner, up to 3.5 s locally and
// up to 5.6 s on a CI runner, as measured in #90) past vitest's 5 s default, so with coverage on they get 8 s. The D12
// snapshot tests no longer need it: their cap is injected (`snapshotLimits`), so they take
// milliseconds, except the default-limit round trip, which has its own 30 s timeout. Plain `pnpm test` (and `pnpm gate`) keeps the 5 s default.
const coverageRun = process.argv.includes('--coverage');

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
    ...(coverageRun ? { testTimeout: 8_000 } : {}),
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**', 'apps/*/src/**', 'tools/*/src/**'],
      reporter: ['text-summary', 'json-summary'],
      reportsDirectory: 'coverage',
      // About one point under the numbers measured on main on 2026-12-01 (76.78 / 67.32 / 70.63 /
      // 78.40): open branches and Node or V8 versions shift coverage a little. To adjust, run
      // `pnpm coverage` on main and set each to its measured number rounded down, minus 1.
      thresholds: { statements: 75, branches: 66, functions: 69, lines: 77 },
    },
  },
});
