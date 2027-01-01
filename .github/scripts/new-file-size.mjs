// The size cap on new source files (owner, 31 Dec 2026): a source file a pull request adds may hold at most CAP lines.
// A file that already existed never fails: when it is over the cap and grew, this prints a warning, so a small fix to
// a long file never forces a split. A renamed file is not new (git's rename detection, at least half its lines kept);
// a copy, or a part split off into a file of its own, is.
// Source files: TypeScript, JavaScript, CSS, Rust, Swift, Java and Kotlin, tests included. Left out: generated code,
// fixtures and snapshots (NOT_OURS), and everything else (docs, JSON, lockfiles, data, project files).
// It lives under .github/ so a change to it is a rail change, audited like the workflow that runs it.
// Usage: node .github/scripts/new-file-size.mjs [<base> [<head>]], from the repository root. Without <head> it reads
// the working tree, untracked files included; without <base> it compares with where the branch left origin/main.
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';

export const CAP = 600;

const CODE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|css|rs|swift|java|kt)$/i;
const NOT_OURS = /(^|\/)(generated|src-tauri\/gen|fixtures|__snapshots__)\//;
export const isSource = (file) => CODE.test(file) && !NOT_OURS.test(file);

// Lines as an editor numbers them: a newline at the end closes the last line, it doesn't start another.
export function countLines(text) {
  if (!text) return 0;
  return text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
}

// `git diff --name-status -M -z` output as [{ status, from, file }]; `from` is the path before a rename.
export function parseNameStatus(text) {
  const parts = text.split('\0');
  const changes = [];
  for (let i = 0; parts[i];) {
    const status = parts[i++][0];
    const from = parts[i++];
    changes.push({ status, from, file: status === 'R' || status === 'C' ? parts[i++] : from });
  }
  return changes;
}

// before(path) and after(path) give a file's text on each side.
export function judge(changes, { before, after }) {
  const errors = [];
  const warnings = [];
  for (const { status, from, file } of changes) {
    if (status === 'D' || !isSource(file)) continue;
    const lines = countLines(after(file));
    if (lines <= CAP) continue;
    if (status === 'A' || status === 'C') {
      errors.push({
        file,
        text: `${file} is new and has ${lines} lines, over the ${CAP}-line cap for new source files: split it.`,
      });
      continue;
    }
    const was = countLines(before(from));
    if (lines > was)
      warnings.push({
        file,
        text: `${file} grew from ${was} to ${lines} lines (over ${CAP}). Only a warning: it is not a new file.`,
      });
  }
  return { errors, warnings };
}

function git(...args) {
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- git's folder differs per machine and runner
  const r = spawnSync('git', args, {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  });
  if (r.status !== 0)
    throw new Error(`git ${args.join(' ')}: ${r.stderr?.trim() || r.error?.message}`);
  return r.stdout;
}

// On GitHub a message also shows on the pull request's file list. `%`, CR, LF, `:` and `,` are escaped as it asks.
const escape = (s) =>
  s.replace(/[%\r\n:,]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`);
function report(level, { file, text }) {
  process.stdout.write(
    process.env.GITHUB_ACTIONS
      ? `::${level} file=${escape(file)}::${escape(text)}\n`
      : `${level}: ${text}\n`,
  );
}

// Runs `read` with untracked files listed in a throwaway copy of the index, so git pairs a file moved without
// `git mv` with its old path. The real index stays as it is.
function withUntracked(read) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'new-file-size-'));
  const before = process.env.GIT_INDEX_FILE;
  try {
    const index = path.join(dir, 'index');
    copyFileSync(git('rev-parse', '--git-path', 'index').trim(), index);
    process.env.GIT_INDEX_FILE = index;
    git('add', '--intent-to-add', '.');
    return read();
  } finally {
    if (before === undefined) delete process.env.GIT_INDEX_FILE;
    else process.env.GIT_INDEX_FILE = before;
    rmSync(dir, { recursive: true, force: true });
  }
}

// Where the branch left origin/main, or null in a clone without it (the pre-push hook runs the gate there).
function branchPoint() {
  try {
    return git('merge-base', 'origin/main', 'HEAD').trim();
  } catch {
    return null;
  }
}

function main([baseArg, head]) {
  const base = baseArg ?? branchPoint();
  if (!base) {
    process.stdout.write('New-file size: skipped, no origin/main to compare with. CI checks it.\n');
    return;
  }
  const diff = ['diff', '--name-status', '-M', '-z', base];
  const changes = parseNameStatus(head ? git(...diff, head) : withUntracked(() => git(...diff)));
  const { errors, warnings } = judge(changes, {
    before: (file) => git('show', `${base}:${file}`),
    after: (file) => (head ? git('show', `${head}:${file}`) : readFileSync(file, 'utf8')),
  });
  for (const w of warnings) report('warning', w);
  for (const e of errors) report('error', e);
  if (errors.length) process.exitCode = 1;
  else
    process.stdout.write(
      `New-file size: no new source file over ${CAP} lines (${changes.length} changed).\n`,
    );
}

if (import.meta.main) main(process.argv.slice(2));
