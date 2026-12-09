#!/usr/bin/env node
// `pnpm bench:browser [--cards 20000] [--reviews 10] [--runs 5] [--cpu 4] [--no-build]`
//
// Builds the bench build of the web app (`.cache/bench-browser/dist`, gitignored: a production
// build that keeps the `boot:*` marks and exposes its storage for seeding, VITE_BOOT_BENCH=1;
// `apps/web/dist` and `pnpm size` are untouched), then runs tests/bench/boot.bench.ts in Chromium
// against `vite preview` on E2E_PORT. Prints a table and writes JSON to
// `.cache/bench-browser/results/`.
// Not part of `pnpm verify`, `pnpm test:e2e` or CI.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    cards: { type: 'string', default: '5000' },
    reviews: { type: 'string', default: '10' },
    runs: { type: 'string', default: '5' },
    cpu: { type: 'string', default: '4' },
    'no-build': { type: 'boolean', default: false },
  },
});

const root = path.resolve(import.meta.dirname, '..');
const web = path.join(root, 'apps', 'web');

/** A package's CLI script, resolved from `fromDir`: run by this node, no PATH lookup or shell. */
function binOf(fromDir, pkg, bin) {
  const require = createRequire(path.join(fromDir, 'package.json'));
  const manifestPath = require.resolve(`${pkg}/package.json`);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  return path.join(path.dirname(manifestPath), manifest.bin[bin]);
}

const run = (script, args, cwd, env = {}) => {
  const options = { cwd, stdio: 'inherit', windowsHide: true, env: { ...process.env, ...env } };
  const res = spawnSync(process.execPath, [script, ...args], options);
  if (res.status !== 0) process.exit(res.status ?? 1);
};

if (!values['no-build']) {
  run(
    binOf(web, 'vite', 'vite'),
    ['build', '--outDir', '../../.cache/bench-browser/dist', '--emptyOutDir'],
    web,
    {
      VITE_BOOT_BENCH: '1',
    },
  );
}

const playwright = binOf(root, '@playwright/test', 'playwright');
run(playwright, ['test', '-c', 'tests/bench/playwright.bench.config.ts'], root, {
  BENCH_CARDS: values.cards,
  BENCH_REVIEWS_PER_CARD: values.reviews,
  BENCH_RUNS: values.runs,
  BENCH_CPU_RATE: values.cpu,
});
