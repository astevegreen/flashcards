// agy's second look on one pull request: hands Gemini (agy, headless) read-only material and posts its answer to
// GitHub itself. Gemini never gets GitHub access or write permission; a failed run posts one "skipped" line.
// Usage: node tools/gemini-audit.mjs pr <n> [--asked "<owner's words>"] | batch [--if-due] [--dry-run]
// `pr <n>` is the merge gate (tools/gemini/rails.mjs), run last, after the reviewer, CI and Sonar (CLAUDE.md). It
// prints one line of JSON with the verdict (merge, fix, hold or retry). Risk tiers (owner, 28 Nov 2026): only a pull
// request touching a high-risk path (rails.mjs, DEEP_PATHS) or a rail is read by agy before it merges, in one call
// that also asks the rail question when a rail is touched. Every other pull request merges on the reviewer, CI and
// Sonar, and `batch` audits what merged into main since its last run, in one call, filing an issue per blocker.
// After a fix push agy reads only the delta, or carries a small safe one over. Every review adds one line to the
// quota ledger (agy.mjs, LEDGER_FILE). Ported from terminal-dusk/tools/gemini-audit.mjs (its `pr <n>` mode).
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  appendLedger,
  askFirstAvailable,
  askModel,
  buildPrompt,
  byLine,
  carryOver,
  deltaPreamble,
  diffStats,
  isDoc,
  isLockfile,
  pickDepth,
  readLedger,
  reviewModels,
  skipReason,
} from './gemini/agy.mjs';
import { isTrustedApp } from './gemini/agent-logins.mjs';
import { CUT_LINE, NO_API, apiFor } from './gemini/gemini-api.mjs';
import {
  DEEP_PATHS,
  RAILS,
  decide,
  everStopped,
  priorVerdict,
  railHits,
  readVerdict,
  reusableVerdict,
  verdictMarker,
} from './gemini/rails.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
export const REPO = 'astevegreen/flashcards';
const MARKER = '<!-- gemini-audit -->';
const MAX_DIFF = 200_000;
const USAGE =
  'usage: node tools/gemini-audit.mjs pr <n> [--asked "<owner\'s words>"] | batch [--if-due] [--owed <n,n>] [--dry-run]';

const argv = process.argv.slice(2);
const DRY = argv.includes('--dry-run');
const IF_DUE = argv.includes('--if-due');
const at = argv.indexOf('--asked');
// The words after --asked; another flag there is no words, and the usage error says so.
const ASKED = at >= 0 && !String(argv[at + 1] ?? '').startsWith('--') ? argv[at + 1] : undefined;
// The pull requests after --owed, comma-separated: merged while agy could not answer (owe below), so the batch reads
// them whole. [] without the flag; null for anything but numbers, which the usage error refuses.
export const parseOwed = (arg) => {
  if (arg === null) return [];
  return /^\d+(?:,\d+)*$/.test(arg) ? arg.split(',').map(Number) : null;
};
const owedAt = argv.indexOf('--owed');
const OWED = parseOwed(owedAt >= 0 ? String(argv[owedAt + 1] ?? '') : null);
const [mode, ...numbers] = argv.filter(
  (a, k) =>
    a !== '--dry-run' &&
    a !== '--if-due' &&
    (at < 0 || (k !== at && k !== at + 1)) &&
    (owedAt < 0 || (k !== owedAt && k !== owedAt + 1)),
);
// Made on first use, so importing this file (the tests do) leaves nothing behind.
let tmp;
const tmpDir = () => (tmp ??= mkdtempSync(path.join(os.tmpdir(), 'gemini-audit-')));

function run(cmd, args) {
  return spawnSync(cmd, args, {
    cwd: ROOT,
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
    timeout: 11 * 60_000,
  });
}
function gh(...args) {
  const r = run('gh', args);
  if (r.status !== 0)
    throw new Error(
      `gh ${args.slice(0, 2).join(' ')} failed: ${(r.stderr || r.error?.message || '').trim().split('\n')[0]}`,
    );
  return r.stdout;
}

// --- GitHub, through REST (`gh api`) -----------------------------------------------------------------------------
// `gh pr view`, `gh issue view` and `gh pr comment` use GraphQL, which cloud sessions can't reach (HTTP 403); REST
// works everywhere gh is signed in. Each returns the shape the GraphQL commands gave. (TD keeps these in
// tools/github-rest.mjs and tools/github-trust.mjs; Flashcards has only this one caller.)

// The fields the audit needs: number, body, head commit, author, and whether the branch is in a fork.
export function pullRequest(ghRun, n) {
  const p = JSON.parse(ghRun('api', `repos/${REPO}/pulls/${n}`));
  // A deleted fork has no head repository: that fails closed, as a fork.
  const head = p.head?.repo?.full_name;
  return {
    number: p.number,
    body: p.body ?? '',
    headRefOid: p.head?.sha,
    author: p.user?.login ?? '',
    fromFork: !head || head !== p.base?.repo?.full_name,
  };
}

// The changes since the earlier reviewed commit `from`: { diff } when the head only adds commits to it, or null when
// it can't be read as a delta (a merge of main into the branch, a rebase, a commit GitHub no longer has), and the
// review is then a full one. Terminal Dusk keeps this in tools/github-rest.mjs.
export function deltaSince(ghRun, from, head) {
  const page = `repos/${REPO}/compare/${from}...${head}`;
  try {
    const shape = JSON.parse(
      ghRun(
        'api',
        page,
        '--jq',
        '{status: .status, merges: ([.commits[] | select((.parents | length) > 1)] | length)}',
      ),
    );
    if (shape.status !== 'ahead' || shape.merges > 0) return null;
    return { diff: ghRun('api', page, '-H', 'Accept: application/vnd.github.diff') };
  } catch {
    return null;
  }
}

// Every comment on an issue or pull request, oldest first, as { author: { login }, body }. `tojson` prints each
// one on its own line even where gh would pretty-print.
export function comments(ghRun, n) {
  const out = ghRun(
    'api',
    '--paginate',
    `repos/${REPO}/issues/${n}/comments?per_page=100`,
    '--jq',
    '.[] | tojson',
  );
  return out
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l))
    .map((c) => ({ author: { login: c.user?.login ?? '' }, body: c.body ?? '' }));
}

// An issue's number, title, body and author.
function issue(ghRun, n) {
  const i = JSON.parse(ghRun('api', `repos/${REPO}/issues/${n}`));
  return {
    number: i.number,
    title: i.title ?? '',
    body: i.body ?? '',
    author: i.user?.login ?? '',
  };
}

// Whether `login` may write to the repository: its owner, or a collaborator whose permission is write or more. The
// repository is public, so anyone can open an issue and a "Closes #n" could hand agy a stranger's text as the task
// spec. Anything else (no login, not a collaborator, gh failing) is untrusted: it fails closed. (TD keeps this in
// tools/github-trust.mjs.)
const WRITE = new Set(['admin', 'maintain', 'write']);
export function trustedAuthor(ghRun, login) {
  // Claude Code's GitHub App (gemini/agent-logins.mjs): no collaborator, and its login can't be forged.
  if (isTrustedApp(login)) return true;
  if (!login || !/^[A-Za-z0-9-]+(?:\[bot\])?$/.test(login)) return false;
  if (login.toLowerCase() === REPO.split('/')[0].toLowerCase()) return true;
  try {
    const p = JSON.parse(ghRun('api', `repos/${REPO}/collaborators/${login}/permission`));
    return WRITE.has(p.permission) || WRITE.has(p.role_name);
  } catch {
    return false;
  }
}

// The login gh is signed in as: the account this script posts its audits under. Asked of gh auth status, not
// `gh api user`, which a GitHub App installation token (greenbean-agent) may not call. No login reads as '' (never
// "null"), so reusableVerdict trusts no earlier verdict.
export function signedIn(ghRun = gh) {
  return ghRun(
    'auth',
    'status',
    '--active',
    '--json',
    'hosts',
    '--jq',
    '.hosts["github.com"][0].login // ""',
  ).trim();
}

// --- agy ---------------------------------------------------------------------------------------------------------

// The models agy offers, asked of `agy models` once per run however many audits it makes (agy.mjs, reviewModels).
let listing;
const agyModels = (args) => (listing ??= run('agy', args));

// what: what is reviewed, for pickDepth; deepPaths: the path prefixes that make it a deep review (rails.mjs); order:
// which of agy.mjs's ORDERS asks, instead of the depth's (a rail change's "rail"); api: askModel's `api`, instead
// of apiFor(what.kind) (a rail change's NO_API); also: a second prompt appended to the first, so one call answers
// both (the rail question). Returns { model, response, passed, seconds, tokens, depth, why, note }, so the comment
// can say which model answered and why it was chosen, and name a Gemini model nobody has sorted yet.
function askGemini(
  promptName,
  material,
  what,
  { deepPaths = DEEP_PATHS, order, api = apiFor(what.kind), also } = {},
) {
  const read = (name) =>
    readFileSync(path.join(ROOT, 'tools', 'gemini', 'prompts', `${name}.md`), 'utf8');
  const text = also ? `${read(promptName).trim()}\n\n${read(also)}` : read(promptName);
  let file;
  if (material) {
    file = path.join(tmpDir(), 'material.md');
    writeFileSync(file, material);
  }
  const prompt = buildPrompt(text, file);
  const pick = pickDepth(what, deepPaths);
  const picked = reviewModels(agyModels, order ?? pick.depth);
  const answer = askFirstAvailable(picked.models, (model, meter) =>
    askModel((args) => run('agy', args), prompt, model, ['--add-dir', tmpDir()], api, meter),
  );
  return { ...answer, ...pick, note: picked.note };
}

function post(number, text) {
  const body = `${MARKER}\n${text}\n`;
  if (DRY) return console.log(`--- would comment on pr #${number} ---\n${body}`);
  const file = path.join(tmpDir(), `comment-pr-${number}.md`);
  writeFileSync(file, body);
  gh('api', '--method', 'POST', `repos/${REPO}/issues/${number}/comments`, '-F', `body=@${file}`);
}

// The answering model may be a Claude model (agy.mjs, ORDERS); the by-line names it. The model-list note (agy lists
// a Gemini model nobody has sorted, or none of the fast ones) is quoted under the by-line, line by line, so a note of
// two lines stays two lines; TD's, YODC's and the course's audits post it the same way.
export const report = (label, answer) =>
  [
    `**Gemini audit: ${label}**`,
    `_${byLine(answer)}_`,
    ...(answer.note
      ? [
          answer.note
            .split('\n')
            .map((line) => `> ${line}`)
            .join('\n'),
        ]
      : []),
    '',
    answer.response,
  ].join('\n');
const skipped = (err) => `Gemini audit skipped: ${err.message}`;

// The linked task spec, description and diff of pull request `pr`, as one material file.
function prMaterial(pr, diff, ghRun) {
  const linked = /\b(?:closes|fixes|resolves)\s+#(\d+)/i.exec(pr.body ?? '')?.[1];
  const spec = linked
    ? (({ number, title, body, author }) =>
        trustedAuthor(ghRun, author)
          ? `# #${number} ${title}\n\n${body}\n`
          : `# #${number}\n\nLeft out: the linked issue was written by ${author || 'an unknown author'}, who has no write access to the repository, so its title and body are not used as the task spec.\n`)(
        issue(ghRun, linked),
      )
    : 'No linked task spec (no "Closes #n" in the pull request).\n';
  const cut = diff.length > MAX_DIFF ? `${diff.slice(0, MAX_DIFF)}\n${CUT_LINE}\n` : diff;
  return `# Task spec\n\n${spec}\n# Pull request #${pr.number}\n\n${pr.body ?? ''}\n\n# Diff\n\n\`\`\`diff\n${cut}\`\`\`\n`;
}

// The rail part of the material: the owner's own words, when they asked for a loosening (`--asked`), so the rail
// question flags only loosening beyond them (prompts/rail-audit.md).
const askedFor = (asked) =>
  `# What the owner asked for, in their own words\n\n${asked?.trim() || "No owner's words were given: every loosening counts."}\n\n`;

// The ledger line for one review, written once its verdict is known.
const ledgerLine = (pr, sha, mode, verdict, answer = {}) => ({
  repo: REPO,
  pr,
  sha,
  mode,
  depth: answer.depth ?? null,
  model: answer.model ?? null,
  passed: (answer.passed ?? []).map((p) => p.model),
  seconds: answer.seconds ?? 0,
  tokens: answer.tokens ?? null,
  verdict,
});

const LEDGER = { read: readLedger, append: appendLedger };
const deep = (stats) => pickDepth({ kind: 'change', ...stats }).depth === 'deep';
const merged = (sha, why, extra = {}) => ({
  sha,
  verdict: 'merge',
  blockers: [],
  notes: [],
  why,
  ...extra,
});

// Why agy does not read this pull request before it merges, or null when it does. A pull request agy once stopped
// (fix, hold) is always read again. Otherwise: skipReason's changes (Dependabot, lockfiles, tests or docs alone, a
// small one), and the standard-risk tier: nothing on a high-risk path or a rail, which the daily batch reads instead.
function notRead(pr, stats, hits, stopped) {
  if (stopped) return null;
  const isDeep = deep(stats);
  const skip = skipReason(stats, { deep: isDeep, rails: hits.length > 0, author: pr.author });
  if (skip) return `${skip}; the reviewer, CI and Sonar decide`;
  if (!isDeep && !hits.length)
    return 'it touches no high-risk path and no rail, so it merges on the reviewer, CI and Sonar, and `batch` audits it once merged';
  return null;
}

// What agy reads for this commit: { verdict, mode } when no call is needed (a skip or a carry-over), else
// { diff, stats, hits, mode, preamble }: the whole pull request, or the delta since `prior` (agy.mjs, carryOver).
function plan(pr, diff, prior, stopped, ghRun) {
  const sha = pr.headRefOid;
  const stats = diffStats(diff);
  const hits = railHits(diff);
  const skip = notRead(pr, stats, hits, stopped);
  if (skip)
    return { mode: 'skip', verdict: merged(sha, `agy skipped: ${skip}`, { skipped: true }) };
  const whole = { diff, stats, hits, mode: 'full', preamble: '' };
  const delta = prior ? deltaSince(ghRun, prior.sha, sha) : null;
  if (!delta) return whole;
  const part = { diff: delta.diff, stats: diffStats(delta.diff), hits: railHits(delta.diff) };
  const next = carryOver(prior, part.stats, {
    deep: deep(part.stats),
    rails: part.hits.length > 0,
  });
  if (next.mode === 'carry')
    return { mode: 'carry', verdict: merged(sha, next.why, { from: prior.sha }) };
  // A delta that touches a rail gets the whole pull request, so the rail question sees every rail edit together. A
  // delta that touches none needs no rail question: the earlier verdict built on had the rails' clear "no".
  if (next.mode === 'delta' && !part.hits.length)
    return { ...part, mode: 'delta', preamble: `${deltaPreamble(prior)}\n` };
  return whole;
}

// One call. On a rail change it also asks the rail question (rail-audit.md, appended), answered by Opus or Gemini's
// fast models, never Sonnet (agy.mjs, ORDERS.rail); with none of them available it can't run, and the verdict is
// retry. It never goes to the Gemini API, which sees only the diff and the rules files: rails wait for agy (owner,
// 7 Nov: "Rails wait for the PC"). { ok: true, ...answer } or { ok: false, error, seconds, tokens }.
function askOnce(ask, material, what, hits) {
  // The rail files make it a deep review, so the by-line says so.
  const opts = hits.length
    ? { also: 'rail-audit', order: 'rail', api: NO_API, deepPaths: hits.map((h) => h.file) }
    : undefined;
  try {
    return { ok: true, ...ask('pr-audit', material, what, opts) };
  } catch (err) {
    return { ok: false, error: err.message, seconds: err.seconds, tokens: err.tokens };
  }
}

const IO = { gh, ask: askGemini, post, me: signedIn };

// Owner, 4 Dec 2026 (item E of "A-F and H"): when agy can't give a verdict (quota, timeout, no model, an answer that
// can't be read) on a pull request that touches no rail, the pull request no longer waits. The verdict stays
// `retry`, so nothing here records a merge agy never gave, but `owed` tells the caller to merge on the reviewer, CI
// and Sonar and to put the number on the "agy audit owed" list in docs/follow-ups.md, which the next batch agy
// answers reads (`batch --owed`). A rail pull request keeps its loosening audit and waits, as before.
export function owe(verdict, number) {
  const cause = verdict.why.replace(
    /; the pull request (?:waits for it and )?retries by itself$/,
    '',
  );
  return {
    ...verdict,
    owed: true,
    why: `${cause}; it touches no rail, so it merges on the reviewer, CI and Sonar, and #${number} goes on the agy audit owed list (docs/follow-ups.md) for the next batch`,
  };
}

// The merge gate for one pull request. In order:
// - a fix or hold this script already posted for the same commit is reused (rails.mjs, reusableVerdict);
// - a change agy is not asked about before merging (notRead) merges on the reviewer, CI and Sonar, with a comment
//   saying so;
// - after an earlier `merge` or `fix` that this PC's ledger recorded (rails.mjs, priorVerdict), a small delta off
//   the high-risk paths and rails carries the merge over, and anything else is reviewed as the delta alone, with the
//   earlier verdict as context (agy.mjs, carryOver);
// - otherwise the whole pull request is reviewed, with the rail question in the same call when it touches a rail.
// io stands in for gh, agy, the comment, the signed-in login and the ledger in the tests. asked: the owner's own
// words, when they asked for a loosening.
export function auditPr(number, io = IO, { asked = ASKED } = {}) {
  const ledger = io.ledger ?? LEDGER;
  const pr = pullRequest(io.gh, number);
  // The repository is public: a stranger's diff and description never reach agy, and get no verdict.
  if (pr.fromFork)
    throw new Error(`pull request #${pr.number} is from a fork, so it is not audited`);
  pr.comments = comments(io.gh, number);
  // Who this script posts as is asked only when a comment carries a verdict, so a first audit costs no extra call.
  const marked = pr.comments.some((c) => readVerdict(c.body));
  const me = marked ? io.me() : null;
  const old = marked ? reusableVerdict(pr.comments, pr.headRefOid, me) : null;
  if (old) return { pr: pr.number, ...old, reused: true };
  const finish = (verdict, mode, answer, parts, rails = []) => {
    io.post(pr.number, [verdictMarker(verdict), ...parts].join('\n\n'));
    const line = ledgerLine(pr.number, pr.headRefOid, mode, verdict.verdict, answer);
    // A dry run posts nothing, so it records nothing either: a later review must not build on it.
    if (!DRY) ledger.append(verdict.from ? { ...line, from: verdict.from } : line);
    return { pr: pr.number, ...verdict, rails };
  };
  const prior = marked
    ? priorVerdict(pr.comments, pr.headRefOid, me, ledger.read(), { repo: REPO, pr: pr.number })
    : null;
  const stopped = everStopped(pr.comments, me);
  const diff = io.gh('pr', 'diff', String(number), '--repo', REPO);
  const next = plan(pr, diff, prior, stopped, io.gh);
  if (next.verdict)
    return finish(next.verdict, next.mode, {}, [`**Verdict: merge**: ${next.verdict.why}.`]);
  const { hits } = next;
  const material = `${next.preamble}${prMaterial(pr, next.diff, io.gh)}${hits.length ? askedFor(asked) : ''}`;
  const review = askOnce(io.ask, material, { kind: 'change', ...next.stats }, hits);
  const decided = decide({ review, rail: hits.length ? review : null, hits });
  const verdict = {
    sha: pr.headRefOid,
    ...(decided.verdict === 'retry' && !hits.length ? owe(decided, pr.number) : decided),
  };
  const label = hits.length
    ? `pull request and rails (${hits.map((h) => h.file).join(', ')})`
    : 'pull request';
  const shown = next.mode === 'delta' ? `${label}, changes since ${prior.sha.slice(0, 8)}` : label;
  const parts = [
    review.ok ? report(shown, review) : skipped(new Error(review.error)),
    `**Verdict: ${verdict.verdict}**: ${verdict.why}.`,
  ];
  return finish(
    verdict,
    next.mode,
    review,
    parts,
    hits.map((h) => h.file),
  );
}

// --- batch: the daily audit of what merged on the standard-risk tier ----------------------------------------------

// The pinned issue the batch posts to, and the marker in each of its comments that says which commits it read.
export const BATCH_TITLE = 'Gemini batch audit';
const BATCH = '<!-- gemini-batch ';
export const batchMarker = (v) =>
  `${BATCH}${Buffer.from(JSON.stringify(v)).toString('base64')} -->`;
export function readBatch(body) {
  const m = new RegExp(String.raw`${BATCH}([A-Za-z0-9+/=]+) -->`).exec(String(body ?? ''));
  if (!m) return null;
  try {
    return JSON.parse(Buffer.from(m[1], 'base64').toString('utf8'));
  } catch {
    return null;
  }
}
// A batch runs at most once in this long (`--if-due`).
export const BATCH_EVERY_MS = 20 * 3_600_000;

// The parts of a diff the batch reads: files on no high-risk path and no rail (agy read those before they merged),
// and no lockfile or doc (skipReason's tiers). Both sides of a rename count, as in railHits.
export function standardDiff(diff) {
  const gated = (f) =>
    RAILS.some((r) => r.test(f)) ||
    DEEP_PATHS.some((p) => f.startsWith(p)) ||
    isLockfile(f) ||
    isDoc(f);
  return String(diff)
    .split(/^(?=diff --git )/m)
    .filter((part) => {
      const head = /^diff --git a\/(.+?) b\/(.+)$/m.exec(part);
      return head && !gated(head[1]) && !gated(head[2]);
    })
    .join('');
}

// The open batch issue a collaborator opened, or a new one (none in a dry run: 0).
function batchIssue(io) {
  const open = JSON.parse(
    io.gh(
      'api',
      `repos/${REPO}/issues?state=open&per_page=100`,
      '--jq',
      'map({number, title, user: .user.login})',
    ),
  );
  const found = open.find((i) => i.title === BATCH_TITLE && trustedAuthor(io.gh, i.user));
  if (found) return found.number;
  if (io.dry) return 0;
  return io.createIssue(BATCH_TITLE, 'One comment per run of `node tools/gemini-audit.mjs batch`.');
}

// The last batch this script's account posted that this PC's ledger recorded: { from, to, at } or null.
function lastBatch(list, me, ledger) {
  const mine = list.filter(
    (c) => me && String(c.author?.login ?? '').toLowerCase() === me.toLowerCase(),
  );
  const v = mine.map((c) => readBatch(c.body)).findLast(Boolean);
  if (!v) return null;
  return ledger.some((l) => l.repo === REPO && l.mode === 'batch' && l.sha === v.to) ? v : null;
}

const fileIssue = (blocker, range) =>
  [
    `agy's daily batch audit of the standard-risk commits ${range} found this blocker:`,
    '',
    `> ${blocker}`,
    '',
    'Check it against the code; fix it in a pull request that says `Closes` this issue, or close it with the reason.',
    'Filed by `node tools/gemini-audit.mjs batch`.',
  ].join('\n');

const cut = (text) => (text.length > MAX_DIFF ? `${text.slice(0, MAX_DIFF)}\n${CUT_LINE}\n` : text);

const refsOf = (numbers) => numbers.map((n) => '#' + n).join(', ');

// What one batch reads: the standard-risk diff of the new commits (fresh), then each owed pull request whole.
function batchMaterial(io, { from, head, fresh, owed }) {
  const owedList = refsOf(owed);
  const span = fresh ? `${from.slice(0, 8)}..${head.slice(0, 8)}` : '';
  const range = [span, owed.length ? `owed ${owedList}` : ''].filter(Boolean).join(' and ');
  const diff = fresh ? standardDiff(io.git('diff', '--no-ext-diff', from, head)) : '';
  const owedParts = owed.map((n) => {
    const prDiff = io.gh('pr', 'diff', String(n), '--repo', REPO);
    return `## Pull request #${n}\n\n\`\`\`diff\n${prDiff}\`\`\`\n`;
  });
  const owedText = owedParts.join('\n');
  // Only an owed pull request whose whole section fits before the cut counts as read; the rest stay owed.
  let end = 0;
  const read = owed.filter((_, k) => {
    end += owedParts[k].length + (k ? 1 : 0);
    return end <= MAX_DIFF;
  });
  const sections = [];
  if (diff.trim()) {
    const log = io.git('log', '--no-merges', '--format=%h %s', `${from}..${head}`);
    sections.push(
      `# Commits ${span}\n\n${log}\n# Diff of the standard-risk files\n\nHigh-risk paths, rails, lockfiles and docs are left out: agy read the first two before they merged, or they are owed below.\n\n\`\`\`diff\n${cut(diff)}\`\`\`\n`,
    );
  }
  if (owed.length)
    sections.push(
      `# Owed pull requests, read whole\n\nThese merged on the reviewer, CI and Sonar while agy could not answer. Review every file.\n\n${cut(owedText)}`,
    );
  return { range, read, diff, owedText, material: sections.join('\n') };
}

// One batch: agy reads, in one call, the standard-risk changes merged into origin/main since the last batch (or the
// last day, for the first), files an issue for each blocker, and posts the answer on the batch issue with a marker
// naming the commits read. A run agy could not answer posts no marker, so the next run reads the same commits.
// io: gh, git(...args) -> stdout, ask, post, me, ledger, createIssue(title, body) -> number, now, dry.
// owed: pull requests merged while agy could not answer (owe above). The same call reads each one whole, every
// file, and the result's `owed` lists those it read whole (one past the cut stays owed), so the caller strikes them
// off the list in docs/follow-ups.md;
// a run agy could not answer returns `owed: []` and they stay owed. Owed pull requests run even when no batch is due.
export function batchAudit(io, { ifDue = false, owed = [] } = {}) {
  const ledger = io.ledger ?? LEDGER;
  const issueNo = batchIssue(io);
  const me = io.me();
  const last = issueNo ? lastBatch(comments(io.gh, issueNo), me, ledger.read()) : null;
  const now = io.now?.() ?? Date.now();
  if (ifDue && !owed.length && last && now - Date.parse(last.at) < BATCH_EVERY_MS)
    return { verdict: 'merge', why: 'the last batch ran less than 20 hours ago', due: false };
  io.git('fetch', '-q', 'origin', 'main');
  const head = io.git('rev-parse', 'origin/main').trim();
  const from = last?.to ?? io.git('rev-list', '-1', '--before=24 hours ago', 'origin/main').trim();
  const fresh = Boolean(from) && from !== head;
  if (!fresh && !owed.length)
    return { verdict: 'merge', why: 'nothing merged since the last batch', from, to: head };
  const { range, read, diff, owedText, material } = batchMaterial(io, {
    from,
    head,
    fresh,
    owed,
  });
  // With no new commits, from is head (or empty, on a first run): the marker still ends at head.
  const mark = (verdict) =>
    batchMarker({
      from,
      to: head,
      at: new Date(now).toISOString(),
      verdict,
      ...(read.length ? { owed: read } : {}),
    });
  const record = (verdict, answer = {}) => {
    if (!io.dry) ledger.append({ ...ledgerLine(null, head, 'batch', verdict, answer), from });
  };
  if (!diff.trim() && !owed.length) {
    io.post(
      issueNo,
      `${mark('merge')}\n\nBatch ${range}: nothing merged on the standard-risk tier.`,
    );
    record('merge');
    return { verdict: 'merge', why: 'no standard-risk change merged', from, to: head, owed };
  }
  let review;
  try {
    review = {
      ok: true,
      ...io.ask('batch-audit', material, { kind: 'change', ...diffStats(`${diff}${owedText}`) }),
    };
  } catch (err) {
    review = { ok: false, error: err.message, seconds: err.seconds, tokens: err.tokens };
  }
  const verdict = decide({ review });
  if (verdict.verdict === 'retry') {
    io.post(issueNo, `Batch ${range}: ${skipped(new Error(verdict.why))}`);
    record('retry', review);
    return { ...verdict, from, to: head, owed: [] };
  }
  const filed = verdict.blockers.map((b) =>
    io.dry ? 0 : io.createIssue(`agy batch: ${b.slice(0, 70)}`, fileIssue(b, range)),
  );
  const refs = filed.map((n) => `#${n}`).join(', ');
  const parts = [
    mark(verdict.verdict),
    report(`batch ${range}`, review),
    filed.length ? `Filed: ${refs}.` : 'Nothing filed.',
    ...(read.length ? [`Owed pull requests read: ${refsOf(read)}.`] : []),
    ...(read.length < owed.length
      ? [
          `Owed pull requests past the cut, still owed: ${refsOf(owed.filter((n) => !read.includes(n)))}.`,
        ]
      : []),
    ...(diff.length > MAX_DIFF || owedText.length > MAX_DIFF
      ? [
          `The diff was cut at ${MAX_DIFF} characters: what came after the cut was not read. Read it in a pull request audit or by hand.`,
        ]
      : []),
  ];
  io.post(issueNo, parts.join('\n\n'));
  record(verdict.verdict, review);
  return { ...verdict, from, to: head, filed, owed: read };
}

function git(...args) {
  const r = run('git', args);
  if (r.error || r.status !== 0)
    throw new Error(
      `git ${args[0]} failed: ${(r.stderr || r.error?.message || '').trim().split('\n')[0]}`,
    );
  return r.stdout;
}

// A new issue through REST: its number.
function createIssue(title, body) {
  const file = path.join(tmpDir(), 'issue-body.md');
  writeFileSync(file, body);
  return Number(
    gh(
      'api',
      '--method',
      'POST',
      `repos/${REPO}/issues`,
      '-f',
      `title=${title}`,
      '-F',
      `body=@${file}`,
      '--jq',
      '.number',
    ).trim(),
  );
}

if (import.meta.main) {
  try {
    if (
      mode === 'pr' &&
      /^\d+$/.test(numbers[0] ?? '') &&
      numbers.length === 1 &&
      owedAt < 0 &&
      (at < 0 || ASKED?.trim())
    )
      console.log(JSON.stringify(auditPr(Number(numbers[0]))));
    else if (mode === 'batch' && numbers.length === 0 && at < 0 && OWED)
      console.log(
        JSON.stringify(
          batchAudit(
            { gh, git, ask: askGemini, post, me: signedIn, createIssue, dry: DRY },
            { ifDue: IF_DUE, owed: OWED },
          ),
        ),
      );
    else throw new Error(USAGE);
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  } finally {
    if (tmp) rmSync(tmp, { recursive: true, force: true });
  }
}
