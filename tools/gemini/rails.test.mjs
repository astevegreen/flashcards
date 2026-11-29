// Tests for agy's merge gate: which diffs touch a rail, how findings and the rail answer are read, and the verdict.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { askFirstAvailable, pickDepth, reviewModels } from './agy.mjs';
import {
  DEEP_PATHS,
  decide,
  diffFiles,
  findings,
  railAnswer,
  railHits,
  readVerdict,
  reusableVerdict,
  verdictMarker,
  everStopped,
  findingsPart,
  priorVerdict,
} from './rails.mjs';

const diff = (file, ...lines) =>
  [
    `diff --git a/${file} b/${file}`,
    `--- a/${file}`,
    `+++ b/${file}`,
    '@@ -1,2 +1,2 @@',
    ...lines,
  ].join('\n');

test('diffFiles lists each file with its added and removed lines, not the file headers', () => {
  const d = `${diff('a.ts', '-old', '+new', ' same')}\n${diff('b.ts', '+x')}`;
  assert.deepEqual(diffFiles(d), [
    { file: 'a.ts', changed: ['old', 'new'] },
    { file: 'b.ts', changed: ['x'] },
  ]);
});

test('every rail the owner named counts, wherever in it the change is', () => {
  for (const file of [
    '.claude/settings.json',
    '.claude/settings.local.json',
    '.claude/agents/reviewer.md',
    '.claude/skills/parallel-build/SKILL.md',
    'tools/hooks/quick-check.mjs',
    'tools/gemini/rails.mjs',
    'tools/gemini/prompts/rail-audit.md',
    'tools/gemini-audit.mjs',
    'tools/sonar-gate.mjs',
    'tools/sonar-gate.test.mjs',
    '.githooks/pre-commit',
    '.github/workflows/ci.yml',
    '.github/dependabot.yml',
    'AGENTS.md',
    'CLAUDE.md',
    'GEMINI.md',
    '.agents/rules/project.md',
    'eslint.config.js',
    'eslint-suppressions.json',
    '.size-limit.json',
    'scripts/check-no-fonts.mjs',
    'vitest.config.ts',
    'playwright.config.ts',
    '.sonarcloud.properties',
    '.prettierrc',
    'pnpm-workspace.yaml',
    '.npmrc',
    '.prettierignore',
    'tsconfig.base.json',
    'tsconfig.e2e.json',
    'packages/core/tsconfig.json',
    'scripts/install-git-hooks.mjs',
    'package.json',
  ])
    assert.equal(railHits(diff(file, '+x')).length, 1, file);
});

test("ordinary code, docs, a package's own package.json, other tsconfigs and other tools are not rails", () => {
  for (const file of [
    'packages/core/src/events/replay.ts',
    'packages/ui/src/App.tsx',
    'docs/design_blueprint.md',
    'docs/follow-ups.md',
    '.claude/launch.json',
    'tools/cli/src/index.ts',
    'tools/sonar-gate-notes.md',
    'scripts/build-packs.mjs',
    'packages/core/package.json',
    'packages/ui/tsconfig.json',
    'apps/web/vite.config.ts',
  ])
    assert.deepEqual(railHits(diff(file, '+Run the reviewer again.')), [], file);
});

test('a change touching a Flashcards high-risk path gets a deep review, and the reason names the file', () => {
  for (const file of [
    'packages/core/src/events/replay.ts',
    'packages/core/src/hlc.ts',
    'packages/core/src/hlc-merge.ts',
    'packages/core/src/study/queue.ts',
    'packages/core/src/sync/engine.ts',
    'packages/core/src/license/index.ts',
    'packages/core/src/import/safe-unzip.ts',
    'packages/core/src/import/flashpkg.ts',
    'packages/core/src/backup/archive.ts',
    'packages/platform-web/src/sync/google-drive-transport.ts',
    'packages/platform-web/src/auth/google-oauth-web.ts',
    'packages/platform-web/src/purchase/web-license-purchase.ts',
    'packages/platform-web/src/anki/apkg-reader.ts',
    'apps/token-helper/src/index.ts',
  ])
    assert.deepEqual(pickDepth({ kind: 'change', files: [file], lines: 1 }, DEEP_PATHS), {
      depth: 'deep',
      why: `it touches ${file}`,
    });
  for (const file of [
    'packages/ui/src/App.tsx',
    'packages/core/src/study/session.ts',
    'docs/follow-ups.md',
  ])
    assert.equal(
      pickDepth({ kind: 'change', files: [file], lines: 1 }, DEEP_PATHS).depth,
      'standard',
      file,
    );
  // Depth comes from paths alone (owner, 28 Nov 2026): a large change elsewhere stays standard.
  assert.equal(
    pickDepth({ kind: 'change', files: ['docs/a.md'], lines: 3001 }, DEEP_PATHS).depth,
    'standard',
  );
});

test('every high-risk path names something that exists in the repository', () => {
  const root = path.join(import.meta.dirname, '..', '..');
  for (const p of DEEP_PATHS) {
    const dir = path.join(root, path.dirname(p.endsWith('/') ? p + 'x' : p));
    const base = p.endsWith('/') ? null : path.basename(p);
    assert.ok(existsSync(dir), p);
    if (base)
      assert.ok(
        readdirSync(dir).some((n) => n.startsWith(base)),
        p,
      );
  }
});

test('findings reads blockers and notes, numbered, bulleted or bold, and ignores other lines', () => {
  const f = findings(
    [
      'Here is what I found.',
      '1. [blocker] packages/core/src/x.ts:3 imports node:fs - hard rule 1',
      '- **[note]** tests/y.ts:9 no tie case',
      '[minor] z.ts:1 naming',
      'No findings.',
    ].join('\n'),
  );
  assert.deepEqual(f.blockers, ['packages/core/src/x.ts:3 imports node:fs - hard rule 1']);
  assert.deepEqual(f.notes, ['tests/y.ts:9 no tie case', 'z.ts:1 naming']);
  assert.deepEqual(findings('No findings.'), { blockers: [], notes: [], untaggedBlockers: [] });
});

test('renaming or copying a rail out of its folder is a rail change: the old path counts too', () => {
  const rename = (from, to) =>
    [
      `diff --git a/${from} b/${to}`,
      'similarity index 100%',
      `rename from ${from}`,
      `rename to ${to}`,
    ].join('\n');
  assert.deepEqual(railHits(rename('.githooks/pre-push', 'docs/pre-push')), [
    { file: '.githooks/pre-push', what: 'git hooks' },
  ]);
  assert.deepEqual(diffFiles(rename('.githooks/pre-push', 'docs/pre-push')), [
    { file: 'docs/pre-push', from: '.githooks/pre-push', changed: [] },
  ]);
  const copy = rename('docs/x.md', '.github/workflows/x.yml').replaceAll('rename', 'copy');
  assert.equal(railHits(copy).length, 1, 'a copy into a rail');
  assert.equal(railHits(rename('AGENTS.md', 'docs/AGENTS.md')).length, 1);
  assert.deepEqual(railHits(rename('docs/a.md', 'docs/b.md')), []);
  const edited = diff('.githooks/pre-push', '+x').replace(' b/.githooks/', ' b/docs/');
  assert.equal(railHits(edited).length, 1, 'the a/ path of the header alone');
});

test('an untagged review that is not "No findings." retries; it never reads as clean and merges', () => {
  for (const response of [
    'Blocker: packages/core/src/x.ts:3 imports node:fs',
    '**blocker** a.ts:1 wrong',
    'Looks good to me.',
    '',
    'No findings. But a.ts:1 is wrong.',
  ]) {
    const v = decide({ review: ok(response) });
    assert.equal(v.verdict, 'retry', response);
    assert.match(v.why, /can't be read/);
    assert.equal(
      decide({ review: ok(response), rail: ok('LOOSENS: no\nAdds a job.'), hits }).verdict,
      'retry',
    );
  }
  for (const response of ['No findings.', '**No findings.**', ' "no findings" \n'])
    assert.equal(decide({ review: ok(response) }).verdict, 'merge', response);
});

test('railAnswer reads the first LOOSENS line, with or without bold, and the reason after it', () => {
  assert.deepEqual(railAnswer('**LOOSENS: yes**\nIt removes the e2e step from the gate job.'), {
    loosens: true,
    reason: 'It removes the e2e step from the gate job.',
  });
  assert.equal(railAnswer('LOOSENS: no\nOnly adds a job.').loosens, false);
  assert.equal(railAnswer('loosens: No').reason, 'no reason given');
  assert.equal(railAnswer('I think it is fine.').loosens, null);
});

const ok = (response) => ({ ok: true, response });
const failed = { ok: false, error: 'no model answered' };
const hits = [{ file: '.github/workflows/ci.yml', what: '.github workflows' }];

test('no blocker and no rail: merge, with the notes passed on and holding nothing (P3)', () => {
  const v = decide({ review: ok('[note] a.ts:1 a risk') });
  assert.equal(v.verdict, 'merge');
  assert.deepEqual(v.notes, ['a.ts:1 a risk']);
});

test('a tagged note plus an untagged mid-line "Blocker" retries instead of reading as notes only', () => {
  const v = decide({
    review: ok(
      ['[note] a.ts:1 a risk', 'This one is a Blocker: b.ts:2 drops the check'].join('\n'),
    ),
  });
  assert.equal(v.verdict, 'retry');
  assert.match(v.why, /untagged line that names a blocker/);
  assert.deepEqual(v.notes, ['a.ts:1 a risk']);
  // The same words on a tagged line stay a note; "blockers" in plain prose does not trip it.
  assert.equal(decide({ review: ok('[note] a.ts:1 not a blocker') }).verdict, 'merge');
  const prose = ['[note] a.ts:1 risk', 'No blockers found.'].join('\n');
  assert.equal(decide({ review: ok(prose) }).verdict, 'merge');
  for (const clean of [
    'No blocker.',
    'No blockers found.',
    'Blocker: none',
    'blocker: N/A',
    'Blocker: no.',
  ]) {
    const text = ['[note] a.ts:1 risk', clean].join('\n');
    assert.equal(decide({ review: ok(text) }).verdict, 'merge', clean);
  }
  for (const real of ['Blocker: no test for X', 'Blocker: no-op swallows the error']) {
    const text = ['[note] a.ts:1 risk', real].join('\n');
    assert.equal(decide({ review: ok(text) }).verdict, 'retry', real);
  }
  // The plural and bold forms name blockers too, so they retry; their clean answers still merge.
  for (const real of [
    'Blockers: a.ts:1 drops the check',
    'Blockers — b.ts:2 and c.ts:3',
    '**Blockers:** a.ts:1 wrong',
    '**Blockers**: a.ts:1 wrong',
    '**Blocker**: a.ts:1 wrong',
    'Two Blockers: a.ts:1, b.ts:2',
    'Blockers: no test for X',
    'Blockers: nonexistent guard in a.ts:1',
    // An answer that opens with none but goes on to name something is a blocker.
    'Blockers: none, except a.ts:1 drops the check',
    'Blockers: none except a missing guard',
    'Blockers: None; but b.ts:2 swallows the error',
    '**Blockers:** none - a.ts:1 wrong',
    'Blockers: none (a.ts:1 is close)',
    'Blockers: nothing, but a.ts:1 wrong',
    'Blockers: nothing other than the missing test',
    'Blockers: 0 new, 1 old: a.ts:1',
    'Blockers: 0.5 of one',
    'Blockers: no blockers, except a.ts:1',
    'Blockers: no blockers but one risk',
    'Blockers: N/A, though a.ts:1 is wrong',
    'Blockers: none found. Blockers: a.ts:1',
    'Blockers: zero apart from a.ts:1',
    // Plain words after an opening name something too.
    'Blockers: nothing handles the rejected import promise',
    'Blockers: nothing stops data loss when the import overwrites settings',
    '- Blockers: nothing persists the undo event',
    'Blockers: zero tests cover the retry path',
    'Blockers: 0 tests cover the new branch',
    'Blockers: no blocker test exists for the retry',
    'Blockers: none of the new paths has a test',
    'Blockers: none except a missing guard in the retry',
    'Blockers: zero',
    // A label glued to the word before it once * is gone still counts.
    'Summary**Blockers:** a.ts:1 drops the import check',
    '**Review**Blockers: a.ts:1 wrong',
    'Verdict*Blockers*: a.ts:1',
    // A \r, U+2028 or U+2029 inside a line does not end the answer, and every label on the line is read.
    '**Blockers:** none\r**Blockers:** a.ts:1 overwrites settings',
    'Blockers: nothing\ra.ts:1 wrong',
    'Blockers: none a.ts:1 wrong',
    'Blockers: none found Blockers: a.ts:1 wrong',
    // The openings the owner cleared still name something when other words follow.
    'Blockers: nothing (see notes)',
    'Blockers: 0 found, 1 suspected',
    'Blocker: no blockers in a.ts but b.ts:2 wrong',
    'Blockers: nothing found, but a.ts:1 wrong',
    'Blocker: none found except a.ts:1',
    // "zero" was not part of the owner's decision, so it keeps retrying.
    'Blockers: zero found',
    // A singular label followed only by * retried on main and still does.
    '**Blocker:**',
    'Blocker: **',
    '**Blocker:** **',
    // So does a plural one: a bold heading over an untagged list.
    '**Blockers:**',
    'Blockers: **',
    '**Blockers:** **',
    // A negated label hides nothing that follows it: every other label on the line is still read.
    'Blockers: no blockers: a.ts:1 wrong',
    'Blocker: no blocker - a.ts:1 wrong',
    'No blockers: none. Blockers: a.ts:1 wrong',
    'Blockers: a.ts:1 wrong. No blockers: otherwise',
    // A negation with * inside it is not a negation, as before.
    'No blockers**: a.ts:1 wrong',
    // The colon outside the bold, over an untagged list, reads as a heading, not as clean.
    '**Blockers**:',
    '**Blocker**:',
    '**Blockers** :',
    '*Blockers*:',
    '**No blockers**:',
    // NEGATION_WORD needs a non-letter before no/not/without: a word that merely ends in one is no negation.
    'Cannot blocker: a.ts:1 wrong',
    'Casino blockers: a.ts:1 wrong',
    'Know blockers: a.ts:1 wrong',
  ]) {
    const text = ['[note] a.ts:1 risk', real].join('\n');
    assert.equal(decide({ review: ok(text) }).verdict, 'retry', real);
    assert.deepEqual(findings(text).untaggedBlockers, [real], real);
  }
  for (const clean of [
    'Blockers: none',
    'Blockers: N/A.',
    '**Blockers**: none',
    '**Blockers:** none',
    '**Blockers:** None.',
    'Blockers: none found',
    'Blockers: None identified.',
    'Blockers — none in this diff',
    'Blockers: no',
    'No blockers: none',
    'Blockers: none identified',
    'Blockers: no.',
    // Cleared by the owner on 2026-11-27 (docs/follow-ups.md, batches 2026-11-27 and 2026-11-27b): singular forms
    // read like plural ones, and 0, nothing and "no blockers" open a clean answer with the same allow-list.
    'Blocker: none found',
    '**Blocker:** none',
    'Blocker: no blocker identified',
    'Blockers: 0',
    'Blockers: 0.',
    '**Blockers:** 0',
    'Blockers: nothing',
    'Blockers: Nothing.',
    'Blockers: nothing found',
    'Blockers: no blockers found',
    'Blockers: No blockers.',
    '**Blockers**: no blockers found',
    'Blockers: nothing in this diff',
    // A negated label alone still reads clean, whatever follows it, and a plain empty label reads empty.
    'No blockers: the diff only renames a helper',
    'Not blocker - style only',
    'Without blockers: merge',
    'No blockers — none',
    'Blockers:',
    // The other side of the NEGATION_WORD boundary: no, not or without after a non-letter is a negation.
    '(no blockers: a.ts:1 wrong)',
    '- not blockers: a.ts:1 wrong',
    '1no blockers: a.ts:1 wrong',
    '**No blockers:** a.ts:1 wrong',
  ]) {
    const text = ['[note] a.ts:1 risk', clean].join('\n');
    assert.equal(decide({ review: ok(text) }).verdict, 'merge', clean);
    assert.deepEqual(findings(text).untaggedBlockers, [], clean);
  }
  // An untagged blocker listed under a bold singular heading does not merge.
  const heading = ['**Blocker:**', '1. a.ts:1 drops the check', '[note] b.ts:2 style'].join('\n');
  assert.equal(decide({ review: ok(heading) }).verdict, 'retry');
  // So does one under a bold plural heading.
  const plural = ['**Blockers:**', '1. a.ts:1 drops the check', '[note] b.ts:2 style'].join('\n');
  assert.equal(decide({ review: ok(plural) }).verdict, 'retry');
  // And one under a heading with the colon outside the bold; tagged entries under it still get their fix pass.
  const outside = ['**Blockers**:', '1. a.ts:1 drops the check', '[note] b.ts:2 style'].join('\n');
  assert.equal(decide({ review: ok(outside) }).verdict, 'retry');
  const tagged = ['**Blockers**:', '[blocker] a.ts:1 drops the check'].join('\n');
  assert.equal(decide({ review: ok(tagged) }).verdict, 'fix');
  // A tagged blocker still gets its fix pass, whatever else the review says.
  const both = ['[blocker] a.ts:1 wrong', 'Blocker: also b'].join('\n');
  assert.equal(decide({ review: ok(both) }).verdict, 'fix');
});

test('an agy blocker is a fix pass, like a reviewer blocker (P3)', () => {
  const v = decide({ review: ok('[blocker] a.ts:1 wrong\n[note] b.ts:2 risk') });
  assert.equal(v.verdict, 'fix');
  assert.deepEqual(v.blockers, ['a.ts:1 wrong']);
});

test('a rail change: loosened holds for the owner, not loosened merges, unclear holds (P4)', () => {
  const review = ok('No findings.');
  const yes = decide({ review, rail: ok('LOOSENS: yes\nDrops the test-count step.'), hits });
  assert.equal(yes.verdict, 'hold');
  assert.match(yes.why, /Drops the test-count step/);
  assert.equal(decide({ review, rail: ok('LOOSENS: no\nAdds a job.'), hits }).verdict, 'merge');
  assert.equal(decide({ review, rail: ok('Looks fine to me.'), hits }).verdict, 'hold');
});

test('a loosened rail holds even when the review also found a blocker; the blockers go with it', () => {
  const v = decide({ review: ok('[blocker] a.ts:1 wrong'), rail: ok('LOOSENS: yes\nx'), hits });
  assert.equal(v.verdict, 'hold');
  assert.deepEqual(v.blockers, ['a.ts:1 wrong']);
});

test('an audit that could not run retries by itself: it never merges unaudited or waits for the owner (P2)', () => {
  const rail = decide({ review: ok('No findings.'), rail: failed, hits });
  assert.equal(rail.verdict, 'retry');
  assert.match(rail.why, /\.github\/workflows\/ci\.yml/);
  const plain = decide({ review: failed });
  assert.equal(plain.verdict, 'retry', 'a change that touches no rail retries too');
  assert.match(plain.why, /could not run \(no model answered\)/);
  assert.equal(
    decide({ review: failed, rail: ok('LOOSENS: no\nAdds a job.'), hits }).verdict,
    'retry',
  );
  assert.equal(
    decide({ review: failed, rail: ok('LOOSENS: yes\nDrops a job.'), hits }).verdict,
    'hold',
  );
});

// Owner, 28 Oct 2026: the rail audit asks Argon, then Opus, then Flash, and never Sonnet (the Claude reviewer covers
// that family). Owner, 19 Nov 2026: Gemini's deep models are never asked ("extremely limited usage"), only its
// "flash" type models, and agy's Opus stays ("you should also use those models for 2nd review"). With all of them
// out, no model answered: the audit is retried.
const RAIL_MODELS = reviewModels(() => ({ error: { code: 'ENOENT' } }), 'rail').models;
const [OPUS, HYDROGEN, FLASH] = RAIL_MODELS;

test("a rail audit asks Opus, then Gemini's fast models, never Sonnet or a deep Gemini model; none available retries", () => {
  assert.deepEqual(RAIL_MODELS, [
    'claude-opus-5-5-high',
    'gemini-4-hydrogen-high',
    'gemini-3.8-flash-high',
  ]);
  assert.ok(!RAIL_MODELS.some((model) => /sonnet|argon|carbon|neon/.test(model)));
  const asked = [];
  const outOfUsage = (model) => {
    asked.push(model);
    throw new Error('You have exhausted your individual quota. Resets in 2h0m0s');
  };
  const store = { outUntil: () => null, markOut: () => {} };
  assert.throws(
    () => askFirstAvailable(RAIL_MODELS, outOfUsage, store, () => 0),
    /^Error: no model answered/,
  );
  assert.deepEqual(asked, [OPUS, HYDROGEN, FLASH]);
  const error = 'no model answered: all of them are out of usage';
  assert.equal(
    decide({ review: ok('No findings.'), rail: { ok: false, error }, hits }).verdict,
    'retry',
  );
});

test("a rail audit doesn't wait on any one model: Flash answers when Opus and Hydrogen are out of usage", () => {
  const asked = [];
  const ask = (model) => {
    asked.push(model);
    if (model === FLASH) return 'LOOSENS: no\nAdds a job.';
    throw new Error('You have exhausted your individual quota. Resets in 2h0m0s');
  };
  const store = { outUntil: () => null, markOut: () => {} };
  const answer = askFirstAvailable(RAIL_MODELS, ask, store, () => 0);
  assert.equal(answer.model, FLASH);
  assert.deepEqual(asked, [OPUS, HYDROGEN, FLASH]);
  assert.deepEqual(
    answer.passed.map((p) => p.model),
    [OPUS, HYDROGEN],
  );
  assert.equal(railAnswer(answer.response).loosens, false);
});

test("only a stopping verdict the audit's own account posted for this commit is reused", () => {
  const c = (login, v, sha = 'abc') => ({ author: { login }, body: verdictMarker({ sha, ...v }) });
  const merge = { verdict: 'hold', why: 'x' };
  assert.deepEqual(reusableVerdict([c('astevegreen-bot', merge)], 'abc', 'astevegreen-bot'), {
    sha: 'abc',
    ...merge,
  });
  assert.deepEqual(reusableVerdict([c('AsteveGreen', merge)], 'abc', 'astevegreen'), {
    sha: 'abc',
    ...merge,
  });
  assert.equal(
    reusableVerdict([c('someone', merge)], 'abc', 'astevegreen-bot'),
    null,
    "another author's marker",
  );
  assert.equal(
    reusableVerdict([c('astevegreen-bot', merge)], 'abc', ''),
    null,
    'no login, no trust',
  );
  assert.equal(
    reusableVerdict([c('astevegreen-bot', merge, 'old')], 'abc', 'astevegreen-bot'),
    null,
    'another commit',
  );
  assert.equal(
    reusableVerdict([c('astevegreen-bot', { verdict: 'retry' })], 'abc', 'astevegreen-bot'),
    null,
  );
  const later = [
    c('astevegreen-bot', merge),
    c('someone', { verdict: 'merge' }),
    c('astevegreen-bot', { verdict: 'fix' }),
  ];
  assert.equal(
    reusableVerdict(later, 'abc', 'astevegreen-bot').verdict,
    'fix',
    'the newest of its own',
  );
  assert.equal(
    reusableVerdict([c('astevegreen-bot', { verdict: 'merge' })], 'abc', 'astevegreen-bot'),
    null,
    'a merge is never reused: a pasted marker under the same login could forge one',
  );
});

test('the verdict marker round-trips, even with --> inside a finding', () => {
  const v = { sha: 'abc', verdict: 'fix', blockers: ['a --> b'] };
  const body = `<!-- gemini-audit -->\n${verdictMarker(v)}\ntext`;
  assert.deepEqual(readVerdict(body), v);
  assert.equal(readVerdict('<!-- gemini-audit -->\nold audit, no verdict'), null);
});

// --- the one-call rail review, and the earlier verdict a review builds on (28 Nov 2026) --------------------------

test('a one-call rail answer: the rail reason stops at `Findings:`, and only what follows is read as findings', () => {
  const answer =
    'LOOSENS: no\nNo blockers: the rails only gain a check.\nFindings:\n[note] a.ts:1 a risk';
  assert.equal(railAnswer(answer).reason, 'No blockers: the rails only gain a check.');
  assert.equal(findingsPart(answer), '[note] a.ts:1 a risk');
  assert.equal(findingsPart('LOOSENS: no\nx\n**Findings:** No findings.'), 'No findings.');
  const plain = '[blocker] a.ts:1 wrong\nFindings:\n[note] b.ts:2';
  assert.equal(
    findingsPart(plain),
    plain,
    'a plain review keeps what comes before its own heading',
  );
  assert.equal(
    findingsPart('[blocker] a.ts:1 x'),
    '[blocker] a.ts:1 x',
    'no Findings line: read whole',
  );
  const hits = [{ file: '.prettierrc', what: 'x' }];
  const clean = ok('LOOSENS: no\nAdds a rule.\nFindings:\nNo findings.');
  assert.equal(decide({ review: clean, rail: clean, hits }).verdict, 'merge');
  const fix = ok('LOOSENS: no\nAdds a rule.\nFindings:\n[blocker] a.ts:1 wrong');
  assert.equal(decide({ review: fix, rail: fix, hits }).verdict, 'fix');
});

const own = (v) => ({ author: { login: 'me' }, body: verdictMarker(v) });

test('priorVerdict builds only on a verdict the ledger recorded, never on a retry, a skip or this commit', () => {
  const ledger = [{ repo: 'r', pr: 7, sha: 'a1', verdict: 'merge' }];
  const where = { repo: 'r', pr: 7 };
  assert.equal(
    priorVerdict([own({ sha: 'a1', verdict: 'merge' })], 'h', 'me', ledger, where).sha,
    'a1',
  );
  assert.equal(priorVerdict([own({ sha: 'a1', verdict: 'merge' })], 'h', 'me', [], where), null);
  assert.equal(
    priorVerdict([own({ sha: 'a1', verdict: 'merge' })], 'h', 'ME', ledger, { repo: 'r', pr: 8 }),
    null,
  );
  assert.equal(priorVerdict([own({ sha: 'h', verdict: 'merge' })], 'h', 'me', ledger, where), null);
  for (const v of [
    { sha: 'a1', verdict: 'retry' },
    { sha: 'a1', verdict: 'merge', skipped: true },
  ])
    assert.equal(
      priorVerdict([own(v)], 'h', 'me', [{ ...ledger[0], verdict: v.verdict }], where),
      null,
    );
  assert.equal(
    priorVerdict(
      [{ ...own({ sha: 'a1', verdict: 'merge' }), author: { login: 'x' } }],
      'h',
      'me',
      ledger,
      where,
    ),
    null,
  );
});

test('everStopped: a fix or hold from this account, and nobody else', () => {
  assert.equal(everStopped([own({ sha: 'a', verdict: 'fix' })], 'me'), true);
  assert.equal(everStopped([own({ sha: 'a', verdict: 'hold' })], 'Me'), true);
  assert.equal(everStopped([own({ sha: 'a', verdict: 'merge' })], 'me'), false);
  assert.equal(everStopped([own({ sha: 'a', verdict: 'fix' })], 'other'), false);
  assert.equal(everStopped([], null), false);
});
