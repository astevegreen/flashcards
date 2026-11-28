// Tests for tools/hooks/worktree-guard.mjs: removing a worktree asks unless it is under the temp folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { runHook } from './test-helpers.mjs';
import { normalize, verdict } from './worktree-guard.mjs';

const scratch = path.join(os.tmpdir(), 'claude', 'ab12', 'scratchpad', 'main-check');
const slashed = scratch.replace(/\\/g, '/');
const asksOwner = (command) =>
  runHook('worktree-guard.mjs', { tool_name: 'Bash', tool_input: { command } }).json
    ?.hookSpecificOutput?.permissionDecision;

test('a worktree under the temp folder is removed without asking, in any spelling', () => {
  const spellings = [
    `git worktree remove ${scratch}`,
    `git worktree remove --force "${scratch}"`,
    `git worktree remove '${slashed}/'`,
    `git -C C:/Antigravity/Korean worktree remove -f ${slashed} 2>&1`,
    'git worktree remove $TEMP/claude/x/main-check',
    'git worktree remove "${TMP}/claude/x/main-check"',
  ];
  if (/^[a-z]:/i.test(slashed))
    spellings.push(`git worktree remove /${slashed[0]}${slashed.slice(2)}`);
  for (const cmd of spellings) assert.equal(verdict(cmd, 'Bash'), null, cmd);
  for (const cmd of [
    `git worktree remove --force "${scratch}"`,
    'git worktree remove "$env:TEMP\\claude\\x\\main-check"',
    'git worktree remove $Env:Tmp\\claude\\x\\main-check',
  ])
    assert.equal(verdict(cmd, 'PowerShell'), null, cmd);
  assert.equal(asksOwner(spellings[0]), undefined);
});

test('a temp variable asks where that shell would not expand it, or where the command sets it', () => {
  for (const [tool, cmd] of [
    ['Bash', 'git worktree remove "$env:TEMP\\claude\\x"'],
    ['PowerShell', 'git worktree remove $TEMP/claude/x'],
    ['Bash', 'git worktree remove %TEMP%\\claude\\x'],
    ['PowerShell', 'git worktree remove %TEMP%\\claude\\x'],
    ['Bash', 'TEMP=C:/Antigravity git worktree remove $TEMP/Korean-w7'],
    ['Bash', 'export TMP=C:/Antigravity; git worktree remove $TMP/Korean-w7'],
    ['PowerShell', '$env:TEMP = "C:\\Antigravity"; git worktree remove "$env:TEMP\\Korean-w7"'],
    [undefined, `git worktree remove $TEMP/claude/x`],
  ])
    assert.equal(verdict(cmd, tool), 'ask', `${tool} ${cmd}`);
});

test("a worktree anywhere else asks: it may be another agent's", () => {
  for (const cmd of [
    'git worktree remove ..\\other',
    'git worktree remove ../other',
    'git worktree remove other',
    'git worktree remove .claude/worktrees/feat-x',
    'git worktree remove C:/Work/agent-wt',
    'git worktree remove D:\\agent-wt',
    'git worktree remove C:/Antigravity/Korean-w7',
    `git worktree remove ${slashed}/../../../Korean`,
    `git worktree remove ${os.tmpdir()}`,
    'git worktree remove --force',
    `git worktree remove ${scratch} && git worktree remove ../other`,
    `git worktree remove ${scratch} ../other`,
    `git worktree remove ${scratch} & git worktree remove ../other`,
    // A variable or substitution after the temp folder could point anywhere.
    'git worktree remove "$TEMP/$dir"',
    'git worktree remove $TEMP/$(pwd)',
    'git worktree remove "$env:TEMP\\$name"',
    // Single quotes keep $env:TEMP literal: a relative folder named "$env:TEMP".
    "git worktree remove '$env:TEMP\\x'",
    // A separator inside quotes, or an open quote, would split the path when the command is split.
    'git worktree remove "$TEMP/a;/../../../Korean"',
    `git worktree remove "${slashed}`,
  ]) {
    assert.equal(verdict(cmd), 'ask', cmd);
  }
  const out = runHook('worktree-guard.mjs', {
    tool_name: 'PowerShell',
    tool_input: { command: 'git worktree remove ..\\other' },
  }).json;
  assert.equal(out.hookSpecificOutput.hookEventName, 'PreToolUse');
  assert.equal(out.hookSpecificOutput.permissionDecision, 'ask');
});

test('other commands pass through untouched', () => {
  for (const cmd of ['git worktree list', 'git worktree add ../K -b x', 'git status', ''])
    assert.equal(verdict(cmd), null, cmd);
  assert.equal(asksOwner('git worktree prune'), undefined);
  assert.equal(runHook('worktree-guard.mjs', {}).stdout, '');
});

test('normalize reads Windows, Git Bash and POSIX paths alike, and refuses relative ones', () => {
  assert.equal(normalize('C:\\Users\\Me\\Temp\\'), 'c:/users/me/temp');
  assert.equal(normalize('/c/Users/me/Temp'), 'c:/users/me/temp');
  assert.equal(normalize('"/tmp/x"'), '/tmp/x');
  assert.equal(normalize('x/y'), null);
  assert.equal(normalize('C:/a/../b'), null);
});
