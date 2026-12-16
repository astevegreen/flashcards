// Tests for the permission rules and hook wiring in .claude/settings.json.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { verdict as hookVerdict } from './hookspath-ask.mjs';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const read = (file) => readFileSync(path.join(ROOT, file), 'utf8');
// The lowest any coverage threshold in vitest.config.ts may go (follow-ups: "a floor (≥ 50) on each threshold").
const COVERAGE_FLOOR = 50;

function settings() {
  try {
    return JSON.parse(read('.claude/settings.json'));
  } catch (err) {
    throw new Error(
      `.claude/settings.json is not strict JSON, so Claude Code would ignore it: ${err.message}`,
      { cause: err },
    );
  }
}
const { env, permissions, hooks } = settings();

// A rule like `Bash(git push * main)` matches a command when the pattern, with `*` as any run of
// characters, covers the whole command. Close enough to Claude Code's prefix/wildcard matching to
// catch a rule that no longer covers the command it was written for.
// As the permissions docs ("Wildcard patterns") say, a trailing ` *` also matches the bare command, and other
// wildcards don't stop that: `Bash(git *config *core.hooksPath *)` asked on `git config --get core.hooksPath`.
function matches(rule, tool, command) {
  const m = new RegExp(`^${tool}\\((.*)\\)$`).exec(rule);
  if (!m) return false;
  const re = m[1].split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&'));
  if (m[1].endsWith(' *') && matches(`${tool}(${m[1].slice(0, -2)})`, tool, command)) return true;
  return new RegExp(`^${re.join('.*')}$`).test(command);
}
const verdict = (tool, command) => {
  if (permissions.deny.some((r) => matches(r, tool, command))) return 'deny';
  if (permissions.ask.some((r) => matches(r, tool, command))) return 'ask';
  if (permissions.allow.some((r) => matches(r, tool, command))) return 'allow';
  return 'none';
};
// Each command's verdict in Bash and in PowerShell, with a label for the assertion message.
const inBothShells = (cmds) =>
  cmds.flatMap((cmd) =>
    ['Bash', 'PowerShell'].map((tool) => [verdict(tool, cmd), `${tool} ${cmd}`]),
  );

test('pushing a branch for a pull request runs without asking', () => {
  for (const cmd of [
    'git push -u origin feat/study-gestures',
    'git push origin fix/sonar-58',
    'git push -q origin feat/settings-sections-pr',
  ])
    assert.equal(verdict('Bash', cmd), 'allow', cmd);
});

test('main takes no direct pushes, in Bash and PowerShell (AGENTS.md "Workflow")', () => {
  for (const cmd of [
    'git push origin main',
    'git push -u origin main',
    'git push origin HEAD:main',
    'git push origin main --tags',
    'git push origin HEAD:refs/heads/main',
    'git -C ../Korean push origin main',
  ]) {
    assert.equal(verdict('Bash', cmd), 'deny', `Bash ${cmd}`);
    assert.equal(verdict('PowerShell', cmd), 'deny', `PowerShell ${cmd}`);
  }
});

test('force-pushes, rebases and history rewrites are denied', () => {
  for (const cmd of [
    'git push --force origin feat/x',
    'git push -f origin feat/x',
    'git push origin feat/x -f',
    'git push origin +feat/x',
    'git push origin feat/x --force-with-lease',
    'git rebase origin/main',
    'git reset --hard origin/main',
    'git clean -fdx',
    'git filter-repo --path x',
  ]) {
    assert.equal(verdict('Bash', cmd), 'deny', `Bash ${cmd}`);
    assert.equal(verdict('PowerShell', cmd), 'deny', `PowerShell ${cmd}`);
  }
});

test('git stash is denied: the stash list is shared by every worktree', () => {
  for (const cmd of ['git stash', 'git stash pop', 'git stash push -m wip', 'git -C x stash'])
    assert.equal(verdict('Bash', cmd), 'deny', cmd);
  assert.equal(verdict('PowerShell', 'git stash'), 'deny');
});

test('changing the remote or the repository is denied', () => {
  for (const cmd of ['git remote set-url origin https://x', 'gh repo edit --visibility private'])
    assert.equal(verdict('Bash', cmd), 'deny', cmd);
});

// Owner, 30 Nov 2026: tools/hooks/hookspath-ask.mjs refuses pointing core.hooksPath elsewhere, in every spelling, so no
// ask rule names the key (each one also prompted on the plain read). Pushing past the hooks still asks.
test('skipping git hooks on a push asks the owner, and switching them off is refused, in Bash and PowerShell', () => {
  for (const [v, label] of inBothShells(['git push --no-verify origin feat/x']))
    assert.equal(v, 'ask', label);
  assert.deepEqual(
    permissions.ask.filter((r) => /core\.hookspath/i.test(r)),
    [],
  );
  for (const cmd of [
    'git config core.hooksPath /dev/null',
    'git config --unset core.hooksPath',
    'git -c core.hooksPath=/dev/null push origin feat/x',
    'git config --local core.hooksPath /dev/null',
    'git config set core.hooksPath /dev/null',
    'git config unset core.hooksPath',
    'git config --global --unset core.hooksPath',
    'git config --unset-all core.hooksPath',
    'git -C ../K config core.hooksPath /dev/null',
    'git -C ../K config --unset core.hooksPath',
    'git -C ../K -c core.hooksPath=/dev/null commit -m x',
    'git -ccore.hooksPath=/dev/null commit -m x',
    'git --config-env=core.hooksPath=HP commit -m x',
    'git --git-dir=.git config core.hooksPath /dev/null',
    'git --git-dir=.git config --unset core.hooksPath',
  ])
    assert.equal(hookVerdict(cmd), 'deny', cmd);
});

// Owner, 28 Nov 2026: a local WIP commit may skip the pre-commit hook, because .githooks/pre-push and CI still
// check whatever is pushed, and reading core.hooksPath changes nothing.
test('a WIP commit with --no-verify, and a core.hooksPath read, run without asking', () => {
  const wips = inBothShells([
    'git commit --no-verify -m wip',
    'git commit -n -m wip',
    'git commit -m x -n -q',
    'git config core.hooksPath',
    'git config --get core.hooksPath',
    'git -C ../K config core.hooksPath',
    'git --git-dir=.git config core.hooksPath',
  ]);
  for (const [v, label] of wips) assert.notEqual(v, 'ask', label);
});

test("force-deleting a branch or removing a worktree asks: it may be another agent's work (AGENTS.md Workflow)", () => {
  for (const cmd of [
    'git branch -D feat/x',
    'git worktree remove --force ../Korean-other',
    'git push origin --delete feat/x',
    'git push origin -d feat/x',
    'git push origin :feat/x',
    'git push origin --prune refs/heads/*:refs/heads/*',
    'git push origin --mirror',
    'git push origin --all',
  ]) {
    assert.equal(verdict('Bash', cmd), 'ask', `Bash ${cmd}`);
    assert.equal(verdict('PowerShell', cmd), 'ask', `PowerShell ${cmd}`);
  }
  for (const cmd of [
    'git branch --show-current',
    'git branch -d feat/merged',
    'git branch --delete feat/merged',
    'git worktree list',
    'git worktree add ../K -b x',
  ])
    assert.equal(verdict('Bash', cmd), 'allow', cmd);
});

// Owner, 28 Nov 2026: a scratch worktree under a session's temp folder holds nobody else's work, so removing it
// runs without asking; a worktree in the repo or beside it may be another agent's and still asks. Ask rules can only
// list paths, so tools/hooks/worktree-guard.mjs asks for every other path; these rules back it up for agents' usual
// worktree paths.
test('removing a scratch worktree under the temp folder runs without asking; a repo or sibling worktree asks', () => {
  const scratch = inBothShells([
    'git worktree remove --force C:/Users/me/AppData/Local/Temp/claude/ab12/cd34/scratchpad/main-check',
    'git worktree remove /c/Users/me/AppData/Local/Temp/claude/ab12/cd34/scratchpad/ws-K1/main',
  ]);
  for (const [v, label] of scratch) assert.notEqual(v, 'ask', label);
  const agents = inBothShells([
    'git worktree remove ../Korean-decision-queue',
    'git worktree remove ../other',
    'git worktree remove C:/Antigravity/Korean-w7',
    'git worktree remove C:/Antigravity/other',
    'git worktree remove --force .claude/worktrees/feat-x',
    'git worktree remove C:\\Antigravity\\Korean\\.claude\\worktrees\\feat-x',
  ]);
  for (const [v, label] of agents) assert.equal(v, 'ask', label);
});

test('a push the settings cannot read as main is left to .githooks/pre-push (githooks.test.mjs)', () => {
  // `git push origin HEAD` while on main names no branch, so only the pre-push hook sees it is main.
  assert.equal(verdict('Bash', 'git push origin HEAD'), 'allow');
});

test('pnpm --filter runs routine package scripts and tooling without asking; arbitrary exec goes to auto mode and dlx is denied', () => {
  for (const cmd of [
    'pnpm --filter @flash/core test',
    'pnpm --filter @flash/core exec tsc --noEmit -p tsconfig.test.json',
    'pnpm --filter @flash/web exec vite build',
    'pnpm --filter @flash/mobile exec cap sync android',
  ])
    assert.equal(verdict('Bash', cmd), 'allow', cmd);
  assert.equal(verdict('Bash', 'pnpm --filter @flash/web exec git stash'), 'none');
  assert.equal(verdict('Bash', 'pnpm --filter @flash/web dlx some-tool'), 'deny');
  assert.equal(verdict('PowerShell', 'pnpm --filter @flash/web dlx some-tool'), 'deny');
});

test('opening, readying and auto-merging a pull request run without asking', () => {
  for (const cmd of [
    'gh pr create --fill',
    'gh pr ready 70',
    'gh pr merge 70 --auto --squash',
    'pnpm gate',
    'pnpm verify',
    // The e2e build the Playwright specs run against (owner, 12 Dec 2026, decision 9).
    'pnpm build:e2e',
  ])
    assert.equal(verdict('Bash', cmd), 'allow', cmd);
  assert.equal(verdict('Bash', 'gh pr merge 70 --squash'), 'none', 'a merge without --auto');
});

// Owner, 30 Nov 2026: of the hook scripts, only the guards that decide a tool call ask, with what they import. The ones
// that only report (env-check, quick-check, handoff-nudge) and the tests go through the rail audit like the rest.
const GUARDS = [
  'tools/hooks/worktree-guard.mjs',
  'tools/hooks/shared.mjs',
  'tools/hooks/hookspath-ask.mjs',
];
test('settings and the guard hooks ask before an edit, and every wired script exists', () => {
  for (const rule of [
    'Edit(/.claude/settings.json)',
    'Edit(/.claude/settings.local.json)',
    ...GUARDS.map((g) => `Edit(/${g})`),
  ])
    assert.ok(permissions.ask.includes(rule), rule);
  assert.ok(
    !permissions.ask.includes('Edit(/tools/hooks/**)'),
    'every hook script and test asks again',
  );
  // Workflows and merge-gate tooling ship only through a pull request checked by CI `verify` and PR review,
  // so edits to them don't force per-edit prompts; only live settings and PreToolUse guard hooks ask.
  for (const rule of [
    'Edit(/.github/workflows/**)',
    'Edit(/.githooks/**)',
    'Edit(/tools/gemini/**)',
    'Edit(/tools/gemini-audit.mjs)',
    'Edit(/tools/sonar-gate.mjs)',
    'Edit(/scripts/install-git-hooks.mjs)',
  ])
    assert.ok(!permissions.ask.includes(rule), `${rule} still asks`);
  for (const [, script] of JSON.stringify(hooks.PreToolUse).matchAll(
    /CLAUDE_PROJECT_DIR\}\/([^"]+)/g,
  ))
    assert.ok(
      GUARDS.includes(script),
      `${script} decides tool calls but doesn't ask before an edit`,
    );
  const wired = [...JSON.stringify(hooks).matchAll(/CLAUDE_PROJECT_DIR\}\/([^"]+)/g)];
  assert.ok(wired.length > 0);
  for (const [, script] of wired)
    assert.ok(existsSync(path.join(ROOT, script)), `${script} does not exist`);
});

// Owner, 29 Nov 2026: listing secret names and gh's sign-in status change nothing; setting or deleting a secret,
// signing in or out, and printing a token still ask.
test('gh secret and gh auth ask only when they change something or print a token', () => {
  for (const cmd of [
    'gh secret list -R astevegreen/flashcards',
    'gh secret list --app dependabot',
    'gh auth status',
  ])
    assert.notEqual(verdict('Bash', cmd), 'ask', cmd);
  for (const cmd of [
    'gh secret set X --body y',
    'gh secret delete X',
    'gh secret remove X',
    'gh auth login',
    'gh auth logout --hostname github.com',
    'gh auth refresh -s workflow',
    'gh auth token',
    'gh auth switch --user x',
    'gh auth setup-git',
  ])
    assert.equal(verdict('Bash', cmd), 'ask', cmd);
});

test('every Bash and PowerShell call passes the worktree guard first', () => {
  const guard = hooks.PreToolUse?.find((h) => /worktree-guard\.mjs/.test(JSON.stringify(h)));
  assert.ok(guard, 'PreToolUse does not wire tools/hooks/worktree-guard.mjs');
  assert.equal(guard.matcher, 'Bash|PowerShell');
});

test('every Bash and PowerShell call passes the hookspath ask (any spelling of core.hooksPath)', () => {
  const ask = hooks.PreToolUse?.find((h) => /hookspath-ask\.mjs/.test(JSON.stringify(h)));
  assert.ok(ask, 'PreToolUse does not wire tools/hooks/hookspath-ask.mjs');
  assert.equal(ask.matcher, 'Bash|PowerShell');
});

test('no Stop hook blocks on a test run; each edited file is still checked as it is written', () => {
  // The blocking Stop gate (up to 600 s) went in the 2026-11-28 system review: pre-push runs `pnpm verify`.
  assert.doesNotMatch(JSON.stringify(hooks.Stop), /gate\.mjs|pnpm (gate|verify|test)/);
  const post = hooks.PostToolUse?.find((h) => /quick-check\.mjs/.test(JSON.stringify(h)));
  assert.ok(post, 'PostToolUse does not wire tools/hooks/quick-check.mjs');
});

test("CI's required verify check aggregates checks, e2e, native and desktop, never skips, and checks runs the whole verify script", () => {
  const ci = read('.github/workflows/ci.yml');
  const job = (name, next) => ci.slice(ci.indexOf(`\n  ${name}:`), ci.indexOf(`\n  ${next}:`));
  const verify = job('verify', 'starter-decks');
  assert.match(verify, /needs: \[changes, checks, e2e, native, desktop\]/);
  // A skipped required check counts as passed, so verify runs (and fails) even when checks was cancelled.
  assert.match(verify, /if: \$\{\{ always\(\) \}\}/);
  // The heavy jobs may be skipped only when `changes` succeeded and said exactly "false" (item H, 4 Dec 2026):
  // an empty or missing answer, or a failed `changes`, fails closed.
  assert.match(
    verify,
    /if \.changes\.result == "success" and \.changes\.outputs\.heavy == "false" then "yes" else "no" end/,
  );
  assert.match(
    verify,
    /select\(\$docs != "yes" or \.key == "changes" or \.value\.result != "skipped"\)/,
  );
  // checks and e2e run side by side (item A), each skipped only on the docs-only answer.
  assert.match(job('checks', 'e2e'), /run: pnpm verify\n/);
  const e2e = job('e2e', 'native');
  for (const step of ['build:e2e', 'test:e2e'])
    assert.match(e2e, new RegExp(`run: pnpm ${step}\n`), step);
  for (const heavyJob of [job('checks', 'e2e'), e2e]) {
    assert.match(heavyJob, /needs: \[changes\]/);
    assert.match(heavyJob, /if: needs\.changes\.outputs\.heavy != 'false'\n/);
  }
  // The phone (15 Dec 2026) and desktop (16 Dec) builds are skipped only when `changes` said exactly "false" to them.
  for (const [name, next] of [
    ['native', 'desktop'],
    ['desktop', 'verify'],
  ]) {
    const build = job(name, next);
    assert.ok(build.includes(`if: needs.changes.outputs.${name} != 'false'\n`), name);
    assert.ok(build.includes(`uses: ./.github/workflows/${name}.yml\n`), name);
    assert.ok(
      verify.includes(
        `if .changes.result == "success" and .changes.outputs.${name} == "false" then "yes" else "no" end`,
      ),
      name,
    );
    assert.ok(
      verify.includes(
        `select($no_${name} != "yes" or .key != "${name}" or .value.result != "skipped")`,
      ),
      name,
    );
  }
  // Only a pull request can be docs-only: the weekly and hand-started runs are always full.
  const changes = job('changes', 'checks');
  assert.match(changes, /if \[ "\$EVENT" != "pull_request" \]; then\n\s+echo "heavy=true"/);
  // The classifier it runs exists, on a Node new enough for its import.meta.main entry point.
  const script = /\| node (\S+) >> "\$GITHUB_OUTPUT"/.exec(changes)?.[1];
  assert.ok(script && existsSync(path.join(ROOT, script)), `changes runs a missing ${script}`);
  assert.match(changes, /actions\/setup-node@v\d+\n\s+with:\n\s+node-version: 24/);
  // The pre-push hook runs the fast checks on the branch's changes (item C); CI runs the rest.
  assert.match(read('.githooks/pre-push'), /\| node tools\/hooks\/push-check\.mjs \|\|/);
  const pkg = JSON.parse(read('package.json'));
  assert.deepEqual(pkg.scripts.verify.split(' && '), [
    'pnpm typecheck',
    'pnpm lint',
    'pnpm format:check',
    'pnpm packs:check',
    // `pnpm test` with coverage and its threshold (asserted below).
    'pnpm coverage',
    'pnpm test:tools',
    'pnpm build',
    'pnpm size',
  ]);
  // verify runs the unit tests through `coverage`: exactly `pnpm test`'s command plus `--coverage`,
  // against a config that keeps its thresholds, so the required step can't quietly get narrower.
  assert.equal(pkg.scripts.coverage, `${pkg.scripts.test} --coverage`);
  const vitestConfig = read('vitest.config.ts');
  // Each threshold has a floor: a present but near-zero number would keep the step and drop the check.
  for (const metric of ['statements', 'branches', 'functions', 'lines']) {
    const m = new RegExp(`thresholds: \\{[^}]*\\b${metric}: (\\d+)`).exec(vitestConfig);
    assert.ok(m, metric);
    assert.ok(Number(m[1]) >= COVERAGE_FLOOR, `${metric}: ${m[1]} is under ${COVERAGE_FLOOR}`);
  }
});

test("deleting a tag asks, like deleting a branch: it may be another agent's", () => {
  const tags = ['git tag -d v1.0.0', 'git tag --delete v1.0.0'];
  assert.deepEqual(
    ['Bash', 'PowerShell'].flatMap((tool) => tags.map((cmd) => verdict(tool, cmd))),
    ['ask', 'ask', 'ask', 'ask'],
  );
});

test('the auto-compact window is the one handoff-nudge.mjs measures its handoff line against', () => {
  // handoff-nudge.mjs reads the variable first (then the user's modelSettings, then 200k), so the line it keeps
  // under the window follows this setting.
  assert.equal(env.CLAUDE_CODE_AUTO_COMPACT_WINDOW, '300000');
  const hook = read('tools/hooks/handoff-nudge.mjs');
  assert.match(
    hook,
    /const fromEnv = Number\(env\.CLAUDE_CODE_AUTO_COMPACT_WINDOW\);\n\s*if \(fromEnv > 0\) return fromEnv;/,
  );
});
