// The size cap on new source files (.github/scripts/new-file-size.mjs), run against throwaway repositories.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, renameSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { CAP, countLines, isSource } from '../.github/scripts/new-file-size.mjs';
import { cleanEnv, sh, tempRepo, writeFiles } from './hooks/test-helpers.mjs';

const ROOT = path.join(import.meta.dirname, '..');
const SCRIPT = path.join(ROOT, '.github', 'scripts', 'new-file-size.mjs');
const lines = (n, word = 'line') =>
  Array.from({ length: n }, (_, i) => `// ${word} ${i}\n`).join('');

function check(cwd, args, env = {}) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    env: { ...cleanEnv({ GITHUB_ACTIONS: '' }), ...env },
  });
  return { status: r.status, out: r.stdout + r.stderr };
}

// A repository holding `before`, then a commit made by `change(dir)`; the result of checking that commit.
function checkCommit(before, change, env) {
  const dir = tempRepo(before);
  change(dir);
  sh('git', ['add', '-A'], dir);
  sh('git', ['commit', '-q', '-m', 'change'], dir);
  return check(dir, ['HEAD^1', 'HEAD'], env);
}

test('a new source file over the cap fails, naming the file and its line count', () => {
  const r = checkCommit({}, (dir) => writeFiles(dir, { 'src/big.ts': lines(CAP + 1) }));
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /error: src\/big\.ts is new and has 601 lines/);
});

test('a new source file at the cap passes', () => {
  const r = checkCommit({}, (dir) => writeFiles(dir, { 'src/ok.ts': lines(CAP) }));
  assert.equal(r.status, 0, r.out);
  assert.doesNotMatch(r.out, /error|warning/);
});

test('an existing file over the cap that grew only warns; one that shrank says nothing', () => {
  const before = { 'src/old.ts': lines(700), 'src/less.ts': lines(900, 'other') };
  const r = checkCommit(before, (dir) =>
    writeFiles(dir, { 'src/old.ts': lines(703), 'src/less.ts': lines(890, 'other') }),
  );
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /warning: src\/old\.ts grew from 700 to 703 lines/);
  assert.doesNotMatch(r.out, /less\.ts/);
});

test('a renamed file is not new, even when it also grew', () => {
  const r = checkCommit({ 'src/old.ts': lines(700) }, (dir) => {
    sh('git', ['mv', 'src/old.ts', 'src/moved.ts'], dir);
    writeFiles(dir, { 'src/moved.ts': lines(705) });
  });
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /warning: src\/moved\.ts grew from 700 to 705 lines/);
});

test('a deleted long file and a long file that is not source say nothing', () => {
  const r = checkCommit({ 'src/old.ts': lines(700) }, (dir) => {
    sh('git', ['rm', '-q', 'src/old.ts'], dir);
    writeFiles(dir, { 'docs/long.md': lines(900, 'doc'), 'packages/a/generated/x.ts': lines(900) });
  });
  assert.equal(r.status, 0, r.out);
  assert.doesNotMatch(r.out, /error|warning/);
});

test('without a head it reads the working tree, untracked files included', () => {
  const dir = tempRepo();
  writeFiles(dir, { 'src/draft.mjs': lines(CAP + 50) });
  const r = check(dir, ['HEAD']);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /src\/draft\.mjs is new and has 650 lines/);
});

test('a base git does not know fails instead of passing unchecked', () => {
  assert.notEqual(check(tempRepo(), ['no-such-commit', 'HEAD']).status, 0);
});

test('a long file moved by hand, not yet added to git, is not new either, and the index stays as it was', () => {
  const dir = tempRepo({ 'src/old.ts': lines(700) });
  renameSync(path.join(dir, 'src/old.ts'), path.join(dir, 'src/moved.ts'));
  const status = sh('git', ['status', '--porcelain'], dir);
  const r = check(dir, ['HEAD']);
  assert.equal(r.status, 0, r.out);
  assert.doesNotMatch(r.out, /error|warning/);
  assert.equal(sh('git', ['status', '--porcelain'], dir), status);
});

test('with no base given it compares with where the branch left origin/main', () => {
  const dir = tempRepo();
  sh('git', ['update-ref', 'refs/remotes/origin/main', 'HEAD'], dir);
  writeFiles(dir, { 'src/big.ts': lines(CAP + 1) });
  sh('git', ['add', '-A'], dir);
  sh('git', ['commit', '-q', '-m', 'change'], dir);
  const r = check(dir, []);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /src\/big\.ts is new and has 601 lines/);
});

test('pnpm gate runs it', () => {
  const { scripts } = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.ok(scripts.gate.split(' && ').includes('node .github/scripts/new-file-size.mjs'));
});

test('with no base given and no origin/main it says it skipped', () => {
  const r = check(tempRepo(), []);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /skipped, no origin\/main/);
});

test("CI's required checks job runs it on every pull request, against the base", () => {
  const ci = readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
  const checks = ci.slice(ci.indexOf('\n  checks:'), ci.indexOf('\n  e2e:'));
  assert.match(checks, /fetch-depth: 2\n/);
  assert.match(
    checks,
    /if: \$\{\{ !cancelled\(\) && github\.event_name == 'pull_request' \}\}\n\s+run: node \.github\/scripts\/new-file-size\.mjs HEAD\^1 HEAD\n/,
  );
});

test('on GitHub the messages are annotations on the file', () => {
  const r = checkCommit({}, (dir) => writeFiles(dir, { 'src/big.ts': lines(CAP + 1) }), {
    GITHUB_ACTIONS: 'true',
  });
  assert.match(r.out, /^::error file=src\/big\.ts::src\/big\.ts is new/m);
});

test('source files are the code this repo owns, tests included', () => {
  for (const f of [
    'packages/core/src/replay.ts',
    'packages/ui/src/screens/A.tsx',
    'packages/core/tests/replay.test.ts',
    'tools/gemini-audit.mjs',
    'apps/web/src/index.css',
    'apps/desktop/src-tauri/src/icloud.rs',
    'apps/mobile/ios/App/App/ICloudDocumentsPlugin.swift',
  ])
    assert.equal(isSource(f), true, f);
  for (const f of [
    'packages/core/src/starters/generated/ja.ts',
    'packages/core/tests/fixtures/big.ts',
    'packages/core/tests/__snapshots__/a.test.ts.snap',
    'pnpm-lock.yaml',
    'docs/design_blueprint.md',
    'content/starters/ja.json',
  ])
    assert.equal(isSource(f), false, f);
});

test('a newline at the end does not count as a line', () => {
  assert.deepEqual(['', 'a', 'a\n', 'a\nb', 'a\nb\n'].map(countLines), [0, 1, 1, 2, 2]);
});
