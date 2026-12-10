import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * The e2e specs set build overrides through `window.__FLASH_TEST_QUERY__`
 * (`helpers/test-overrides.ts`), which only the e2e build (`pnpm build:e2e`) reads: a release
 * build (`pnpm build`, `pnpm verify`) drops it (`apps/web/src/main.tsx`). Fails at once, saying
 * what to run, rather than letting those specs time out against the wrong build.
 */
export default function globalSetup(): void {
  const assets = fileURLToPath(new URL('../../apps/web/dist/assets/', import.meta.url));
  let files: string[];
  try {
    files = readdirSync(assets).filter((f) => f.endsWith('.js'));
  } catch {
    throw new Error('apps/web/dist is missing: run `pnpm build:e2e` before `pnpm test:e2e`.');
  }
  const e2eBuild = files.some((f) =>
    readFileSync(`${assets}${f}`, 'utf8').includes('__FLASH_TEST_QUERY__'),
  );
  if (!e2eBuild) {
    throw new Error(
      'apps/web/dist is a release build, which ignores the e2e overrides: run `pnpm build:e2e` before `pnpm test:e2e`.',
    );
  }
}
