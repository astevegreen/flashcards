// How much of agy's quota a review spends (owner, 28 Nov and 22 Dec 2026): the weekly gauge, when an earlier verdict
// carries over or only the delta is read, and the ledger that records each review. tools/gemini/agy.mjs exports all
// of it, as the other three copies' agy.mjs do (Terminal Dusk keeps it in tools/gemini/budget.mjs too). Which pull
// requests agy reads at all is tools/gemini-audit.mjs's notRead.
import { appendFileSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// agy reads a high-risk change off the rails only while more than this share of Gemini's week is left (owner,
// 22 Dec 2026: "High-risk code while over 40% of the Gemini week is left"). At or below it, a second fresh Claude
// review reads the change instead. Rails ignore the gauge.
export const GAUGE_FLOOR = 0.4;

// The share of Gemini's week that is left, 0 to 1, or null when it can't be read: agy missing (the Gemini API has no
// such gauge), an agy without /usage, or changed JSON. `run(args)` runs agy without a shell, since Git Bash rewrites
// "/usage" into a path. The question costs no tokens.
export function weeklyLeft(run) {
  try {
    const { data } = JSON.parse(run(['-p', '/usage', '--output-format', 'json']).stdout).command;
    const left = data.groups
      .flatMap((g) => g.buckets ?? [])
      .find((b) => b.id === 'gemini-weekly').remaining_fraction;
    return typeof left === 'number' && left >= 0 && left <= 1 ? left : null;
  } catch {
    return null;
  }
}

// Whether that share is too low to ask agy. An unreadable gauge is not: agy is asked, and its failing to answer is
// handled like any other.
export const gaugeLow = (left) => left !== null && left <= GAUGE_FLOOR;

// Dependabot's updates are never sent to agy.
export const isDependabot = (author) => /^dependabot(\[bot\])?$/i.test(author ?? '');

const LOCKFILES = new Set([
  'pnpm-lock.yaml',
  'package-lock.json',
  'yarn.lock',
  'Cargo.lock',
  'poetry.lock',
  'uv.lock',
  'Gemfile.lock',
  'composer.lock',
]);
const base = (f) => f.split('/').at(-1);
export const isLockfile = (f) => LOCKFILES.has(base(f));
export const isTest = (f) =>
  /(^|\/)(__tests__|tests?|e2e)\//.test(f) ||
  /\.(test|spec)\.[cm]?[jt]sx?$/.test(f) ||
  /(^|\/)test_[^/]*\.py$/.test(f);

// A pass carries over the changes after it when they are fewer lines than this and touch no high-risk path or rail.
export const CARRY = 40;

// What an earlier verdict on the same change means for the next review: { mode, why }.
// - carry: it passed, and the delta since is small and touches no high-risk path or rail; no agy call
// - delta: it passed or asked for a fix; agy reads only the delta, with the earlier verdict as context
// - full: no earlier verdict, or one that neither passed nor asked for a fix (hold, retry)
export function carryOver(
  prior,
  delta,
  { deep = false, rails = false, pass = ['merge', 'ship'], fixable = ['fix'] } = {},
) {
  if (!prior) return { mode: 'full', why: 'no earlier verdict to build on' };
  const short = String(prior.sha ?? '').slice(0, 8);
  if (pass.includes(prior.verdict) && delta.lines < CARRY && !deep && !rails)
    return {
      mode: 'carry',
      why: `${prior.verdict} on ${short} carries over: the ${delta.lines} lines since touch no high-risk path or rail`,
    };
  if (pass.includes(prior.verdict) || fixable.includes(prior.verdict))
    return {
      mode: 'delta',
      why: `only the changes since ${short} (${prior.verdict}) are reviewed`,
    };
  return { mode: 'full', why: `the earlier verdict (${prior.verdict}) is not built on` };
}

// The material's opening for a delta review: the earlier verdict, and what to read.
export function deltaPreamble(prior) {
  const list = (title, items = []) =>
    items.length ? [`${title}:`, ...items.map((i) => `- ${i}`), ''] : [];
  return [
    '# Earlier review',
    '',
    `agy reviewed this change at ${String(prior.sha).slice(0, 8)} and said \`${prior.verdict}\`.`,
    '',
    ...list('Its blockers', prior.blockers),
    ...list('Its notes', prior.notes),
    'Review only the changes since that commit, in the diff below: check that they fix the earlier blockers and add ' +
      'no new problem. The rest of the change was reviewed then.',
    '',
  ].join('\n');
}

// The quota ledger: one JSON line per review (repo, pr, sha, mode, depth, model, passed, seconds, tokens, verdict),
// so the burn rate can be read and the thresholds tuned on data. One file serves every repo on this PC, as the quota
// file does. A carried-over or delta review builds only on a verdict this ledger recorded (tools/gemini-audit.mjs).
export const LEDGER_FILE = path.join(os.tmpdir(), 'agy-ledger.jsonl');

export function appendLedger(entry, file = LEDGER_FILE, now = Date.now) {
  try {
    appendFileSync(file, `${JSON.stringify({ at: new Date(now()).toISOString(), ...entry })}\n`);
  } catch {
    // A review never fails because it could not write its ledger line.
  }
}

export function readLedger(file = LEDGER_FILE) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  return text.split('\n').flatMap((line) => {
    try {
      return line.trim() ? [JSON.parse(line)] : [];
    } catch {
      return [];
    }
  });
}
