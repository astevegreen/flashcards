// PreToolUse (Bash|PowerShell): `git worktree remove` asks the owner unless every path it names is an absolute path
// under the temp folder. A worktree anywhere else may be another agent's work (AGENTS.md "Workflow"), and ask rules
// can only match the paths they list, so this check stands in for "ask everywhere except the temp folder" (owner,
// 28 Nov 2026: a session's own scratch worktree holds nobody else's work). Anything it cannot read asks. The
// `git worktree remove` ask rules in .claude/settings.json stay as a backstop for the usual agent paths.
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import { readInput, toPosix } from './shared.mjs';

const REMOVE = /\bworktree\s+remove\b/;

// `$env:TEMP\x`, `$TMP/x`, `${TEMP}/x` and `%TEMP%\x` start in the temp folder.
const TEMP_VAR = /^(?:\$env:(?:TEMP|TMP)|\$\{?(?:TEMP|TMP)\}?|%(?:TEMP|TMP)%)(?=[\\/]|$)/i;

// A comparable form of an absolute path, or null when `p` is relative, climbs with `..`, or still holds a variable,
// substitution or backtick that could point anywhere.
export function normalize(p) {
  if (/^'.*\$/.test(p)) return null; // single quotes keep `$env:TEMP` literal, in PowerShell and Bash alike
  let s = p.replace(/^["']|["']$/g, '').replace(TEMP_VAR, () => os.tmpdir());
  if (/[$`%]/.test(s)) return null;
  s = toPosix(s).replace(/^\/([a-z])\//i, (_, drive) => `${drive}:/`); // Git Bash /c/...
  if (!/^[a-z]:\//i.test(s) && !s.startsWith('/')) return null;
  if (s.split('/').includes('..')) return null;
  return s.replace(/\/+$/, '').toLowerCase();
}

const TEMP = normalize(os.tmpdir());
const underTemp = (p) => {
  const n = normalize(p);
  return n !== null && n.startsWith(`${TEMP}/`);
};

const QUOTED = /"[^"]*"|'[^']*'/g;

// The paths each `git worktree remove` names; [] for one that names none.
export function removedPaths(command) {
  const found = [];
  const unredirected = command.replace(/\s\d*>+&?\s*[^\s;|&]+/g, ' '); // 2>&1, > out.txt
  for (const part of unredirected.split(/&&|\|\||[;|&\n]/)) {
    const at = part.search(REMOVE);
    if (at < 0) continue;
    const words =
      part
        .slice(at)
        .replace(REMOVE, '')
        .match(/"[^"]*"|'[^']*'|\S+/g) ?? [];
    found.push(words.filter((w) => !w.startsWith('-')));
  }
  return found;
}

export function verdict(command) {
  if (!REMOVE.test(command)) return null;
  // A separator inside quotes, or a quote left open, would cut a path in two when the command is split: ask.
  const quoted = command.match(QUOTED) ?? [];
  if (quoted.some((q) => /[;&|\n]/.test(q)) || /["']/.test(command.replace(QUOTED, '')))
    return 'ask';
  const removals = removedPaths(command);
  const safe = removals.every((paths) => paths.length > 0 && paths.every(underTemp));
  return safe ? null : 'ask';
}

// Run as the hook; imported by the tests, it only exports.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const input = await readInput();
  let decision;
  try {
    decision = verdict(String(input.tool_input?.command ?? ''));
  } catch {
    decision = 'ask';
  }
  if (decision === 'ask') {
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'ask',
          permissionDecisionReason:
            'Removing a worktree outside the temp folder: it may be another agent\'s work (AGENTS.md "Workflow").',
        },
      }),
    );
  }
}
