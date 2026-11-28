// Shared helpers for the hook tests (tools/hooks/*.test.mjs).
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after } from 'node:test';

export const HOOKS = import.meta.dirname;

// process.env without git's repository variables. Run from a git hook (pre-push runs the gate), these tests inherit
// GIT_DIR and friends, and every throwaway repository's git call would then land in the real one.
export const cleanEnv = (extra = {}) => ({
  ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_'))),
  ...extra,
});

// Run a hook script with `input` as its stdin JSON, the way Claude Code does.
export function runHook(script, input, { env = {} } = {}) {
  const r = spawnSync(process.execPath, [path.join(HOOKS, script)], {
    input: JSON.stringify(input),
    encoding: 'utf8',
    env: cleanEnv(env),
    windowsHide: true,
  });
  let json = null;
  try {
    json = r.stdout.trim() ? JSON.parse(r.stdout) : null;
  } catch {
    // plain text output
  }
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, json };
}

export function sh(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', windowsHide: true, env: cleanEnv() });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

export function writeFiles(dir, files) {
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
}

// Folders to delete when the test file ends. node --test runs each file in its own process, so importing this module
// gives that file its own list and `after` hook.
const made = [];
after(() => {
  for (const dir of made) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 2 });
    } catch {
      // Windows may still hold a file; a leftover temp folder must not fail the tests.
    }
  }
});

// Delete `dir` when the test file ends: for a folder the test makes itself, such as a worktree beside its repository.
export function removeAtEnd(dir) {
  made.push(dir);
  return dir;
}

// A new folder under the system temp directory, by its real path, deleted when the test file ends.
export const tempDir = (prefix) =>
  removeAtEnd(realpathSync(mkdtempSync(path.join(os.tmpdir(), prefix))));

// A throwaway git repository on branch main with one commit.
export function tempRepo(files = {}) {
  const dir = tempDir('flash-hook-test-');
  sh('git', ['init', '-q', '-b', 'main'], dir);
  sh('git', ['config', 'user.email', 'test@example.com'], dir);
  sh('git', ['config', 'user.name', 'Test'], dir);
  sh('git', ['config', 'commit.gpgsign', 'false'], dir);
  writeFiles(dir, { 'README.md': 'test\n', ...files });
  sh('git', ['add', '-A'], dir);
  sh('git', ['commit', '-q', '-m', 'init'], dir);
  return dir;
}
