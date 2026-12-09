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

test('nothing changed, nothing runs', () => {
  assert.deepEqual(plan([]), []);
});
