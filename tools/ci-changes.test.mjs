// CI's docs-only fast path (.github/scripts/ci-changes.mjs): which pull requests skip the heavy jobs.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { desktop, heavy, isDoc, native, reason } from '../.github/scripts/ci-changes.mjs';

const SCRIPT = path.join(import.meta.dirname, '..', '.github', 'scripts', 'ci-changes.mjs');

test('Markdown and text under docs/ and at the root are docs', () => {
  for (const f of [
    'docs/follow-ups.md',
    'docs/design/a.md',
    'docs/notes.txt',
    'README.md',
    'THIRD-PARTY-NOTICES.txt',
  ])
    assert.equal(isDoc(f), true, f);
});

test('rail notes, dot folders, tested docs, nested READMEs and anything else are not', () => {
  for (const f of [
    'AGENTS.md',
    'CLAUDE.md',
    'GEMINI.md',
    '.claude/skills/parallel-build/SKILL.md',
    '.agents/rules/project.md',
    '.github/pull_request_template.md',
    'docs/.hidden/a.md',
    'docs/setup-gcp-cloudflare.md',
    'docs/formats/schemas/index.json',
    'content/starters/README.md',
    'packages/core/README.md',
    'packages/core/src/a.ts',
    'package.json',
  ])
    assert.equal(isDoc(f), false, f);
});

test('only a list of docs alone skips the heavy jobs; an empty list gets the full run', () => {
  assert.equal(heavy(['docs/follow-ups.md', 'README.md']), false);
  assert.equal(heavy(['docs/follow-ups.md', 'CLAUDE.md']), true);
  assert.equal(heavy(['docs/follow-ups.md', 'packages/core/src/a.ts']), true);
  assert.equal(heavy([]), true);
  assert.match(reason(['docs/a.md', 'x.ts']), /1 file\(s\) are not docs, such as x\.ts/);
});

test("a change on any of native.yml's push paths builds the shells; nothing else does", () => {
  const yml = readFileSync(path.join(SCRIPT, '..', '..', 'workflows', 'native.yml'), 'utf8');
  const paths = [...yml.matchAll(/^ {6}- '([^']+)'\r?$/gm)].map((m) => m[1]);
  assert.equal(paths.length, 4);
  for (const p of paths)
    assert.equal(native(['docs/a.md', p.replace('**', 'android/a.gradle')]), true, p);
  assert.equal(native([]), true);
  assert.equal(
    native(['apps/mobile-notes.md', 'apps/web/src/main.tsx', 'x/pnpm-lock.yaml']),
    false,
  );
});

test("a change on any of desktop.yml's push paths builds the desktop app; nothing else does", () => {
  const yml = readFileSync(path.join(SCRIPT, '..', '..', 'workflows', 'desktop.yml'), 'utf8');
  const paths = [...yml.matchAll(/^ {6}- '([^']+)'\r?$/gm)].map((m) => m[1]);
  assert.equal(paths.length, 4);
  for (const p of paths)
    assert.equal(desktop(['docs/a.md', p.replace('**', 'src-tauri/Cargo.lock')]), true, p);
  assert.equal(desktop([]), true);
  assert.equal(
    desktop(['apps/desktop-notes.md', 'apps/mobile/package.json', 'x/pnpm-lock.yaml']),
    false,
  );
});

test('the script reads NUL-separated names on stdin and writes the GitHub output lines', () => {
  const run = (input) =>
    spawnSync(process.execPath, [SCRIPT], { input, encoding: 'utf8', windowsHide: true });
  const docs = run('docs/follow-ups.md\0README.md\0');
  assert.equal(docs.status, 0, docs.stderr);
  assert.equal(docs.stdout, 'heavy=false\nnative=false\ndesktop=false\n');
  assert.match(docs.stderr, /Docs only \(2 file\(s\)\)/);
  assert.equal(
    run('docs/a.md\0.github/workflows/ci.yml\0').stdout,
    'heavy=true\nnative=false\ndesktop=false\n',
  );
  // Dependabot's Rust updates change only this file (#338).
  assert.equal(
    run('apps/desktop/src-tauri/Cargo.lock\0').stdout,
    'heavy=true\nnative=false\ndesktop=true\n',
  );
  assert.equal(run('').stdout, 'heavy=true\nnative=true\ndesktop=true\n');
});
