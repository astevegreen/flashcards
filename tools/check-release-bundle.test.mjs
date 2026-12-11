import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { filesWithTestOverride, TEST_OVERRIDE_MARKER } from '../scripts/check-release-bundle.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(ROOT, 'scripts', 'check-release-bundle.mjs');

function fakeDist(files) {
  const dir = mkdtempSync(path.join(tmpdir(), 'release-bundle-'));
  mkdirSync(path.join(dir, 'assets'));
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(path.join(dir, 'assets', name), text);
  }
  return dir;
}

function runCheck(dir) {
  return spawnSync(process.execPath, [SCRIPT, dir], { encoding: 'utf8' });
}

test('a bundle that names the test override fails the check', () => {
  const dir = fakeDist({
    'index-a.js': `const q=window.${TEST_OVERRIDE_MARKER};`,
    'other-b.js': 'console.log(1);',
    'notes.txt': TEST_OVERRIDE_MARKER,
  });
  try {
    assert.deepEqual(filesWithTestOverride(dir), [path.join('assets', 'index-a.js')]);
    const run = runCheck(dir);
    assert.equal(run.status, 1);
    assert.match(run.stderr, /keeps the e2e test override/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a clean bundle passes', () => {
  const dir = fakeDist({ 'index-a.js': 'console.log(1);' });
  try {
    assert.deepEqual(filesWithTestOverride(dir), []);
    assert.equal(runCheck(dir).status, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('pnpm verify runs the check after the release build', () => {
  const { scripts } = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.match(scripts.size, /&& node scripts\/check-release-bundle\.mjs(\s|$)/);
  const steps = scripts.verify.split('&&').map((s) => s.trim());
  const build = steps.indexOf('pnpm build');
  assert.ok(build >= 0, 'verify runs pnpm build');
  assert.ok(steps.indexOf('pnpm size') > build, 'verify runs pnpm size after pnpm build');
});
