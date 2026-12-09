// The fast pre-push checks (tools/hooks/push-check.mjs): what runs for which changed files. The hook itself, with a
// stand-in for this script, is tested in githooks.test.mjs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planChecks } from './push-check.mjs';

const ON_DISK = new Set([
  'packages/core/tsconfig.json',
  'packages/core/tsconfig.test.json',
  'apps/web/tsconfig.json',
  'apps/web/tsconfig.test.json',
  'tools/cli/tsconfig.json',
  'tools/gemini-audit.test.mjs',
  'tools/hooks/push-check.test.mjs',
]);
const disk = {
  exists: (f) => ON_DISK.has(f),
  allPackages: () => ['apps/desktop', 'apps/web', 'packages/core', 'tools/cli'],
};
const plan = (files) => planChecks(files, disk);
const names = (files) => plan(files).map((c) => c.name);
const byName = (files, name) => plan(files).find((c) => c.name === name);

test('a core source change: format, lint, its package typecheck and the related unit tests', () => {
  const files = ['packages/core/src/a.ts'];
  assert.deepEqual(names(files), [
    'format',
    'lint',
    'typecheck packages/core/tsconfig.json',
    'typecheck packages/core/tsconfig.test.json',
    'unit tests',
  ]);
  assert.deepEqual(byName(files, 'format').args.slice(-1), files);
  assert.deepEqual(byName(files, 'lint').args.slice(-2), ['--no-warn-ignored', ...files]);
  assert.deepEqual(byName(files, 'unit tests').args.slice(1), [
    'related',
    '--run',
    '--passWithNoTests',
    ...files,
  ]);
});

test('a docs change is only format-checked', () => {
  assert.deepEqual(names(['docs/follow-ups.md']), ['format']);
  assert.deepEqual(names(['THIRD-PARTY-NOTICES.txt']), []);
});

test('a tool script runs the test beside it; a tool test runs itself; neither runs vitest', () => {
  const tool = byName(['tools/gemini-audit.mjs', 'tools/hooks/push-check.test.mjs'], 'tool tests');
  assert.deepEqual(tool.args, [
    '--test',
    'tools/gemini-audit.test.mjs',
    'tools/hooks/push-check.test.mjs',
  ]);
  assert.equal(byName(['tools/gemini-audit.mjs'], 'unit tests'), undefined);
  assert.equal(byName(['tools/sonar-gate.mjs'], 'tool tests'), undefined, 'no test on disk');
});

test('e2e files typecheck the e2e tsconfig; a shared config typechecks every package', () => {
  assert.deepEqual(names(['tests/e2e/a.spec.ts']), ['format', 'lint', 'typecheck e2e']);
  const shared = names(['tsconfig.base.json']);
  assert.deepEqual(shared, [
    'format',
    'typecheck apps/web/tsconfig.json',
    'typecheck apps/web/tsconfig.test.json',
    'typecheck packages/core/tsconfig.json',
    'typecheck packages/core/tsconfig.test.json',
    'typecheck tools/cli/tsconfig.json',
    'typecheck e2e',
  ]);
});

test('a deleted file typechecks the package it left, and nothing else runs on it', () => {
  assert.deepEqual(
    planChecks([], { ...disk, deleted: ['packages/core/src/gone.ts'] }).map((c) => c.name),
    ['typecheck packages/core/tsconfig.json', 'typecheck packages/core/tsconfig.test.json'],
  );
});

// A small tools/ and scripts/ tree for the import scan: path -> source text.
const SOURCES = {
  'tools/gemini-audit.mjs': "import { DEEP_PATHS } from './gemini/rails.mjs';\n",
  'tools/gemini-audit.test.mjs': "import { run } from './gemini-audit.mjs';\n",
  'tools/gemini/rails.mjs': "export const DEEP_PATHS = ['scripts/build-packs.mjs'];\n",
  'tools/gemini/rails.test.mjs': "import { DEEP_PATHS } from './rails.mjs';\n",
  'tools/gemini/agy.mjs': "const { geminiApi } = await import('./gemini-api.mjs');\n",
  'tools/gemini/gemini-api.mjs': 'export const geminiApi = 1;\n',
  'tools/gemini/agy.test.mjs': "import '../gemini/agy.mjs';\n",
  'tools/sonar-gate.test.mjs': "import { gate } from './sonar-gate.mjs';\n",
  'tools/sonar-gate.mjs': '',
  'scripts/build-packs.mjs': "import { pack } from './packs/zip-entry.mjs';\n",
  'scripts/packs/zip-entry.mjs': "export * from '../starters/lib.mjs';\n",
  'scripts/starters/lib.mjs': '',
  'scripts/license-sign.mjs': '',
  'scripts/tests/shard-packs.test.mjs': "const BUILD = join(ROOT, 'scripts', 'build-packs.mjs');\n",
  'scripts/tests/license.test.mjs': "const sign = () => run('license-sign.mjs');\n",
  'scripts/tests/lib.test.mjs': "import { x } from '../starters/lib.mjs';\n",
  'scripts/tests/fixtures/x.test.mjs': "import '../../starters/lib.mjs';\n",
};
const scanDisk = {
  ...disk,
  exists: (f) => ON_DISK.has(f) || f in SOURCES,
  modules: () => Object.keys(SOURCES),
  read: (f) => SOURCES[f] ?? '',
};
const testsFor = (files, name, deleted = []) =>
  planChecks(files, { ...scanDisk, deleted }).find((c) => c.name === name)?.args;

test('a shared tool helper runs every tool test that imports it, directly or through another module', () => {
  assert.deepEqual(testsFor(['tools/gemini/rails.mjs'], 'tool tests'), [
    '--test',
    'tools/gemini-audit.test.mjs',
    'tools/gemini/rails.test.mjs',
  ]);
  assert.deepEqual(
    testsFor(['tools/gemini/gemini-api.mjs'], 'tool tests'),
    ['--test', 'tools/gemini/agy.test.mjs'],
    'a dynamic import counts',
  );
  assert.equal(testsFor(['tools/gemini/rails.mjs'], 'script tests'), undefined);
});

test('a path a module only lists as data is not an import', () => {
  // rails.mjs quotes scripts/build-packs.mjs, but the tool tests that import rails.mjs do not run it.
  assert.equal(testsFor(['scripts/build-packs.mjs'], 'tool tests'), undefined);
});

test('a changed scripts/ module runs the scripts/tests that import it or spawn a script that does, under vitest', () => {
  assert.deepEqual(testsFor(['scripts/starters/lib.mjs'], 'script tests'), [
    'node_modules/vitest/vitest.mjs',
    'run',
    'scripts/tests/lib.test.mjs',
    'scripts/tests/shard-packs.test.mjs',
  ]);
  assert.deepEqual(testsFor(['scripts/license-sign.mjs'], 'script tests').slice(2), [
    'scripts/tests/license.test.mjs',
  ]);
  assert.deepEqual(testsFor(['scripts/tests/lib.test.mjs'], 'script tests').slice(2), [
    'scripts/tests/lib.test.mjs',
  ]);
  assert.equal(
    testsFor(['scripts/starters/lib.mjs'], 'unit tests'),
    undefined,
    'not Vitest related',
  );
});

test('a deleted module still runs the tests that import it', () => {
  assert.deepEqual(testsFor([], 'script tests', ['scripts/packs/zip-entry.mjs']).slice(2), [
    'scripts/tests/shard-packs.test.mjs',
  ]);
});

test('the scan keeps the test beside a changed tool script, and reads nothing for other changes', () => {
  assert.deepEqual(testsFor(['tools/sonar-gate.mjs'], 'tool tests'), [
    '--test',
    'tools/sonar-gate.test.mjs',
  ]);
  const read = () => assert.fail('read a file for a change outside tools/ and scripts/');
  planChecks(['packages/core/src/a.ts', 'docs/a.md'], { ...scanDisk, read });
});

test('nothing changed, nothing runs', () => {
  assert.deepEqual(plan([]), []);
});
