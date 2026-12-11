#!/usr/bin/env node
// Fails when a release build of apps/web still carries the e2e test override. Only the e2e build
// (`pnpm build:e2e`, Vite mode `e2e`) may read `window.__FLASH_TEST_QUERY__`; in a release build
// the guard in apps/web/src/main.tsx makes that code dead, and the minifier drops it. `pnpm size`
// (and so `pnpm verify`) runs this after `pnpm build`.
//
//   node scripts/check-release-bundle.mjs [<dist dir>]   (default: apps/web/dist)
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const TEST_OVERRIDE_MARKER = '__FLASH_TEST_QUERY__';

/** The `assets/*.js` files of `distDir` that still name the test override. */
export function filesWithTestOverride(distDir) {
  const assets = join(distDir, 'assets');
  return readdirSync(assets)
    .filter((f) => f.endsWith('.js'))
    .filter((f) => readFileSync(join(assets, f), 'utf8').includes(TEST_OVERRIDE_MARKER))
    .map((f) => join('assets', f));
}

export function main(argv = process.argv.slice(2)) {
  const distDir = resolve(argv[0] ?? join('apps', 'web', 'dist'));
  const found = filesWithTestOverride(distDir);
  if (found.length > 0) {
    console.error(
      `Release bundle keeps the e2e test override (${TEST_OVERRIDE_MARKER}) in: ${found.join(', ')}. ` +
        'Build with `pnpm build` (not build:e2e), and keep the e2e-mode guard in apps/web/src/main.tsx.',
    );
    return 1;
  }
  console.log(`Release bundle check passed: no ${TEST_OVERRIDE_MARKER} in ${distDir}.`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
