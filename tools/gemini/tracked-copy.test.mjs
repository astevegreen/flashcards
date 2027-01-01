// What agy may read and what may be posted: the copy holds committed files only, the settings refuse the rest.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { sh, tempDir, tempRepo, writeFiles } from '../hooks/test-helpers.mjs';
import { agySettings, checkouts, publicText, trackedCopy } from './tracked-copy.mjs';

test('the copy holds the committed files, and no ignored, untracked, staged or edited text', () => {
  const root = tempRepo({
    '.gitignore': '/private/\n.env\n',
    'src/a.ts': 'committed\n',
    'docs/b.md': 'b\n',
  });
  writeFiles(root, {
    'private/cards.json': 'secret',
    '.env': 'KEY=secret',
    'docs/SPEC.md': 'unpublished',
    'staged.md': 'staged',
    'src/a.ts': 'edited\n',
  });
  sh('git', ['add', 'staged.md'], root);
  const before = sh('git', ['status', '--porcelain'], root);
  const copy = trackedCopy(root, tempDir('flashcards-copy-'));
  assert.equal(readFileSync(path.join(copy, 'src/a.ts'), 'utf8').trim(), 'committed');
  assert.ok(existsSync(path.join(copy, 'docs/b.md')));
  for (const file of ['private', '.env', 'docs/SPEC.md', 'staged.md', '.git'])
    assert.equal(existsSync(path.join(copy, file)), false, file);
  assert.equal(sh('git', ['status', '--porcelain'], root), before, "the checkout's own index");
});

test('a folder that is no repository fails the audit instead of copying nothing', () => {
  assert.throws(() => trackedCopy(tempDir('no-repo-'), tempDir('copy-')), /git read-tree failed/);
});

test("agy's settings refuse the checkout, outside folders, writes, commands, tools and the web", () => {
  const s = JSON.parse(agySettings([String.raw`C:\work\flashcards`, 'D:/wt']));
  assert.equal(s.agentMode, '', 'Auto mode reads anywhere');
  assert.equal(s.allowNonWorkspaceAccess, false);
  assert.deepEqual(s.permissions, {
    deny: [
      'read_file(C:/work/flashcards)',
      'read_file(D:/wt)',
      'write_file(*)',
      'command(*)',
      'mcp(*)',
      'read_url(*)',
      'execute_url(*)',
    ],
  });
});

test('the audit runs the models in the copy, under those settings, and posts only public text', () => {
  const script = readFileSync(path.join(import.meta.dirname, '../gemini-audit.mjs'), 'utf8');
  const ask = script.slice(script.indexOf('function askGemini('), script.indexOf('function post('));
  const [before, tried] = ask.split('  try {');
  assert.doesNotMatch(before, /trackedCopy\(|checkouts\(/, 'a failed copy is cleaned up too');
  assert.match(tried, /const copy = trackedCopy\(ROOT, tmpDir\(\)\)/);
  assert.match(tried, /run\('agy', args, undefined, copy\)/);
  assert.match(tried, /'--settings', agySettings\(checkouts\(ROOT\)\)/);
  assert.match(tried, /response: publicText\(answer\.response, dirs\)/);
  assert.match(tried, /err\.message = publicText\(err\.message, dirs\)/);
  assert.doesNotMatch(ask, /run\('agy', args\)/);
});

test('a worktree names the main checkout too, since that one holds the private files', () => {
  const main = tempRepo();
  const worktree = path.join(tempDir('flashcards-wt-'), 'wt');
  sh('git', ['worktree', 'add', '-q', '-b', 'x', worktree], main);
  assert.deepEqual(checkouts(main), [main]);
  assert.deepEqual(checkouts(worktree), [worktree, main]);
});

test('paths on this PC never reach a comment', () => {
  const home = String.raw`C:\Users\sam`;
  const copy = String.raw`C:\Users\sam\AppData\Local\Temp\gemini-audit-x1\repo`;
  const clean = (text) =>
    publicText(
      text,
      [copy, String.raw`C:\work\flashcards`, String.raw`C:\work\flashcards\wt\a`],
      home,
    );
  const url = 'file:///C:/Users/sam/AppData/Local/Temp/gemini-audit-x1/repo/src/a.ts';
  for (const [dirty, public_] of [
    [`[note] [a.ts:3](${url}#L3) is wrong`, '[note] a.ts:3 is wrong'],
    [`[blocker] ${url}:3 wrong`, '[blocker] src/a.ts:3 wrong'],
    [`[note] ${url.replace('C:', 'c%3A')}:3`, '[note] src/a.ts:3'],
    [String.raw`[note] ${copy}\src\a.ts:3`, String.raw`[note] src\a.ts:3`],
    ['[note] [rows[0]](file:///D:/other/a.ts) is wrong', '[note] [rows[0] is wrong'],
    ['[note] [a.ts](file:///D:/other/a.ts', '[note] a.ts'],
    ['[blocker](file:///D:/other/a.ts) wrong', '[blocker] wrong'],
    ['[a](file:///D:/a.ts) and [b](file:///D:/b.ts)', 'a and b'],
    ['see c:/users/SAM/notes.txt', 'see ~/notes.txt'],
    ['see /c/Users/sam/notes.txt', 'see ~/notes.txt'],
    ['file:///c%3A/Users/sam/notes.txt', '~/notes.txt'],
    [String.raw`C:\work\flashcards\docs\b.md`, String.raw`docs\b.md`],
    [String.raw`C:\work\flashcards\wt\a\docs\b.md`, String.raw`docs\b.md`],
    [
      String.raw`fatal: Unable to create 'C:\Users\sam\AppData\Local\Temp\g\repo.index.lock'`,
      String.raw`fatal: Unable to create '~\AppData\Local\Temp\g\repo.index.lock'`,
    ],
    ['C:/Users/samantha and src/c/Users/sam', 'C:/Users/samantha and src/c/Users/sam'],
    ['/home/sam/x and [docs](https://example.com)', '/home/sam/x and [docs](https://example.com)'],
  ])
    assert.equal(clean(dirty), public_);
  const root = 'the root package.json, /root/x and file:///root/y';
  assert.equal(publicText(root, [], '/root'), 'the root package.json, ~/x and ~/y');
  assert.equal(
    // eslint-disable-next-line sonarjs/publicly-writable-directories -- text only, no such folder is used
    publicText('at /tmp/a/repo/src/a.ts:1', ['/tmp/a/repo'], '/home/sam'),
    'at src/a.ts:1',
  );
});
