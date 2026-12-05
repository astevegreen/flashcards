// The fast checks .githooks/pre-push runs (owner, 4 Dec 2026, item C of "A-F and H"): only what this branch changed
// since it left origin/main, so a push takes about a minute instead of `pnpm verify`'s 4-5 (often more when several
// agents share the PC). CI's required `verify` check still runs the whole of `pnpm verify` plus e2e on every pull
// request, so nothing reaches main unchecked; this only moves the slow half of the wait off the push.
// It runs at once, in parallel:
// - Prettier on the changed files (the same check as `pnpm format:check`; it honours .prettierignore);
// - ESLint on the changed code (warnings pass, as in `pnpm lint`);
// - tsc in each workspace package a changed file is in (its tsconfig.json and tsconfig.test.json, as its `typecheck`
//   script runs them), the e2e tsconfig when its files changed, and all of them when a shared config changed;
// - Vitest's `related` run: the unit tests that import a changed file, and changed tests themselves;
// - node --test on the changed tool tests, and on the test beside each changed tool script.
// Usage: git diff --name-only -z <base> <pushed commit> | node tools/hooks/push-check.mjs (from the repository root).
// The hook works out the base and falls back to `pnpm gate` when there is no origin/main to compare with. The checks
// read the working tree, which is the pushed commit in the usual `git push` of the checked-out branch.
import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

const CODE = /\.(ts|tsx|js|jsx|mjs|cjs)$/i;
const PRETTIER = /\.(ts|tsx|js|jsx|mjs|cjs|json|md|css|html|ya?ml)$/i;
const VITEST_SOURCE = /^(apps|packages)\/.+\.(ts|tsx)$/;
const TOOL_TEST_DIRS = new Set(['tools', 'tools/hooks', 'tools/gemini']);
const E2E = /^(tests\/|playwright\.config\.ts$|vitest(\.bench)?\.config\.ts$|tsconfig\.e2e\.json$)/;
// A change here can break any package's types, so every package is typechecked.
const SHARED_CONFIG = /^(tsconfig\.base\.json|package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml)$/;
const WORKSPACES = ['apps', 'packages', 'tools'];

const TSC = 'node_modules/typescript/bin/tsc';

// The workspace package folder a file is in (apps/x, packages/x, tools/x), or null.
const packageOf = (file) => /^((?:apps|packages|tools)\/[^/]+)\//.exec(file)?.[1] ?? null;

// The tsc runs that typecheck these package folders: each one's tsconfig.json, and its tsconfig.test.json when it
// has one (the packages' `typecheck` scripts run the same two). A folder without a tsconfig.json has no TypeScript.
function tscRuns(dirs, exists) {
  return dirs
    .flatMap((d) => [`${d}/tsconfig.json`, `${d}/tsconfig.test.json`])
    .filter(exists)
    .map((p) => ({ name: `typecheck ${p}`, args: [TSC, '--noEmit', '-p', p] }));
}

function typechecks(files, { exists, allPackages }) {
  const shared = files.some((f) => SHARED_CONFIG.test(f));
  const dirs = shared
    ? allPackages()
    : [...new Set(files.map(packageOf).filter(Boolean))].sort((a, b) => (a < b ? -1 : 1));
  const runs = tscRuns(dirs, exists);
  if (shared || files.some((f) => E2E.test(f)))
    runs.push({ name: 'typecheck e2e', args: [TSC, '-p', 'tsconfig.e2e.json'] });
  return runs;
}

function toolTests(files, exists) {
  const tests = new Set();
  for (const f of files) {
    if (!f.endsWith('.mjs') || !TOOL_TEST_DIRS.has(path.posix.dirname(f))) continue;
    const test = f.endsWith('.test.mjs') ? f : f.replace(/\.mjs$/, '.test.mjs');
    if (exists(test)) tests.add(test);
  }
  return [...tests].sort((a, b) => (a < b ? -1 : 1));
}

// What to run for these changed files (paths from the root, forward slashes, files that still exist). Each check is
// { name, args } for a node process. deleted: files the branch removed, which still typecheck the package they left
// (an import of them breaks there). exists(file) and allPackages() stand in for the disk in the tests.
export function planChecks(files, { exists, allPackages, deleted = [] }) {
  const checks = [];
  const pretty = files.filter((f) => PRETTIER.test(f));
  if (pretty.length)
    checks.push({
      name: 'format',
      args: ['node_modules/prettier/bin/prettier.cjs', '--check', '--log-level', 'warn', ...pretty],
    });
  const code = files.filter((f) => CODE.test(f));
  if (code.length)
    checks.push({
      name: 'lint',
      args: ['node_modules/eslint/bin/eslint.js', '--no-warn-ignored', ...code],
    });
  checks.push(...typechecks([...files, ...deleted], { exists, allPackages }));
  const sources = files.filter((f) => VITEST_SOURCE.test(f));
  if (sources.length)
    checks.push({
      name: 'unit tests',
      args: ['node_modules/vitest/vitest.mjs', 'related', '--run', '--passWithNoTests', ...sources],
    });
  const tools = toolTests(files, exists);
  if (tools.length) checks.push({ name: 'tool tests', args: ['--test', ...tools] });
  return checks;
}

function runCheck(root, { name, args }) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd: root, windowsHide: true });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('error', (err) => resolve({ name, ok: false, out: err.message }));
    child.on('close', (code) => resolve({ name, ok: code === 0, out }));
  });
}

async function readStdin() {
  let text = '';
  for await (const chunk of process.stdin) text += chunk;
  return text;
}

async function main() {
  const root = process.cwd();
  const started = Date.now();
  const exists = (f) => existsSync(path.join(root, f));
  const listed = (await readStdin()).split('\0').filter(Boolean);
  const files = listed.filter(exists);
  const deleted = listed.filter((f) => !exists(f));
  const allPackages = () =>
    WORKSPACES.flatMap((w) =>
      readdirSync(path.join(root, w), { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => `${w}/${e.name}`),
    );
  const checks = planChecks(files, { exists, allPackages, deleted });
  const results = await Promise.all(checks.map((c) => runCheck(root, c)));
  const seconds = Math.round((Date.now() - started) / 1000);
  const failed = results.filter((r) => !r.ok);
  for (const r of failed) process.stderr.write(`\n--- ${r.name} failed ---\n${r.out.trim()}\n`);
  process.stderr.write(
    `pre-push: ${failed.length ? 'failed' : 'passed'} in ${seconds} s: ${checks.length} check(s) on ${files.length} changed file(s). CI runs the whole of pnpm verify.\n`,
  );
  process.exitCode = failed.length ? 1 : 0;
}

if (import.meta.main) await main();
