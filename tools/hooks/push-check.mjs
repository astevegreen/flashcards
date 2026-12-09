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
// - node --test on the changed tool tests, the test beside each changed tool script, and every tool test that reaches
//   a changed or deleted tools/ or scripts/ module (see coveringTests);
// - Vitest on the scripts/tests that reach a changed or deleted tools/ or scripts/ module the same way.
// Usage: git diff --name-only -z <base> <pushed commit> | node tools/hooks/push-check.mjs (from the repository root).
// The hook works out the base and falls back to `pnpm gate` when there is no origin/main to compare with. The checks
// read the working tree, which is the pushed commit in the usual `git push` of the checked-out branch.
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const CODE = /\.(ts|tsx|js|jsx|mjs|cjs)$/i;
const PRETTIER = /\.(ts|tsx|js|jsx|mjs|cjs|json|md|css|html|ya?ml)$/i;
const VITEST_SOURCE = /^(apps|packages)\/.+\.(ts|tsx)$/;
const TOOL_TEST_DIRS = new Set(['tools', 'tools/hooks', 'tools/gemini']);
const E2E = /^(tests\/|playwright\.config\.ts$|vitest(\.bench)?\.config\.ts$|tsconfig\.e2e\.json$)/;
// A change here can break any package's types, so every package is typechecked.
const SHARED_CONFIG = /^(tsconfig\.base\.json|package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml)$/;
const WORKSPACES = ['apps', 'packages', 'tools'];
// The plain-JavaScript modules the import scan reads: the tool scripts beside the tool tests, and scripts/ (its
// tests run under Vitest; vitest.config.ts includes scripts/tests). Fixture folders hold data, not modules.
const SCANNED = /^(tools\/(?:(?:hooks|gemini)\/)?[^/]+|scripts\/(?!.*\/fixtures\/).+)\.mjs$/;
const TOOL_TEST = /^tools\/(?:(?:hooks|gemini)\/)?[^/]+\.test\.mjs$/;
const SCRIPT_TEST = /^scripts\/tests\/(?!.*\/fixtures\/).+\.test\.mjs$/;
// A relative static or dynamic import (`from './x.mjs'`, `import './x.mjs'`, `import('../x.mjs')`).
const IMPORT = /\b(?:from|import)(?:\s*\()?\s*(['"])(\.\.?\/[^'"\n]+)\1/g;
// A quoted .mjs name, as a test spells a script it spawns: run('license-sign.mjs'), join(ROOT, 'scripts', 'x.mjs').
const MENTION = /(['"`])(?:[^'"`\s]*\/)?([\w.-]+\.mjs)\1/g;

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

const sorted = (set) => [...set].sort((a, b) => (a < b ? -1 : 1));

function besideTests(files, exists) {
  const tests = new Set();
  for (const f of files) {
    if (!f.endsWith('.mjs') || !TOOL_TEST_DIRS.has(path.posix.dirname(f))) continue;
    const test = f.endsWith('.test.mjs') ? f : f.replace(/\.mjs$/, '.test.mjs');
    if (exists(test)) tests.add(test);
  }
  return tests;
}

// What a module depends on: its relative imports, resolved, and, in a test, every scanned module whose file name it
// quotes (a script it spawns). Only tests count quoted names: a module that lists paths as data (rails.mjs) would
// otherwise pull in every test that imports it. Matching by file name alone can pick a namesake too; that only runs
// an extra test. Tests are never a dependency.
function dependencies(file, text, byName) {
  const deps = new Set();
  const dir = path.posix.dirname(file);
  for (const m of text.matchAll(IMPORT)) deps.add(path.posix.normalize(path.posix.join(dir, m[2])));
  if (file.endsWith('.test.mjs'))
    for (const m of text.matchAll(MENTION)) for (const f of byName.get(m[2]) ?? []) deps.add(f);
  for (const d of deps) if (d.endsWith('.test.mjs') && d !== file) deps.delete(d);
  return deps;
}

// The tool tests and scripts/tests that reach a changed module through their imports and quoted script names,
// directly or transitively (a static text scan: a few dozen small files, read once). changed: changed and deleted
// paths. modules(): the scanned .mjs files on disk. read(file): its text, or '' when it cannot be read.
export function coveringTests(changed, { modules, read }) {
  const targets = new Set(changed);
  const all = modules().filter((f) => SCANNED.test(f));
  const byName = new Map();
  for (const f of all) {
    if (f.endsWith('.test.mjs')) continue;
    const name = path.posix.basename(f);
    byName.set(name, [...(byName.get(name) ?? []), f]);
  }
  const deps = new Map();
  const depsOf = (f) => {
    if (!deps.has(f)) deps.set(f, SCANNED.test(f) ? dependencies(f, read(f), byName) : new Set());
    return deps.get(f);
  };
  const reaches = (test) => {
    const seen = new Set([test]);
    const queue = [test];
    while (queue.length) {
      const f = queue.pop();
      if (targets.has(f)) return true;
      for (const d of depsOf(f)) {
        if (seen.has(d)) continue;
        seen.add(d);
        queue.push(d);
      }
    }
    return false;
  };
  const tools = new Set();
  const scripts = new Set();
  for (const f of all) {
    if (TOOL_TEST.test(f) && reaches(f)) tools.add(f);
    else if (SCRIPT_TEST.test(f) && reaches(f)) scripts.add(f);
  }
  return { tools, scripts };
}

// What to run for these changed files (paths from the root, forward slashes, files that still exist). Each check is
// { name, args } for a node process. deleted: files the branch removed, which still typecheck the package they left
// (an import of them breaks there) and still select the tests that import them. exists(file), allPackages(),
// modules() and read(file) stand in for the disk in the tests (see coveringTests).
export function planChecks(
  files,
  { exists, allPackages, deleted = [], modules = () => [], read = () => '' },
) {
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
  const changed = [...files, ...deleted];
  const covering = changed.some((f) => SCANNED.test(f))
    ? coveringTests(changed, { modules, read })
    : { tools: new Set(), scripts: new Set() };
  const tools = sorted(new Set([...besideTests(files, exists), ...covering.tools]));
  if (tools.length) checks.push({ name: 'tool tests', args: ['--test', ...tools] });
  if (covering.scripts.size)
    checks.push({
      name: 'script tests',
      args: ['node_modules/vitest/vitest.mjs', 'run', ...sorted(covering.scripts)],
    });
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
  // The tool folders flat (tools/cli has its own node_modules), scripts/ whole.
  const modules = () =>
    [...TOOL_TEST_DIRS, 'scripts'].flatMap((dir) =>
      readdirSync(path.join(root, dir), { recursive: dir === 'scripts' })
        .map((f) => `${dir}/${String(f).replaceAll('\\', '/')}`)
        .filter((f) => SCANNED.test(f)),
    );
  const read = (f) => {
    try {
      return readFileSync(path.join(root, f), 'utf8');
    } catch {
      return '';
    }
  };
  const checks = planChecks(files, { exists, allPackages, deleted, modules, read });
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
