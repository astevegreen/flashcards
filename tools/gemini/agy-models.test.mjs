// Which models a review asks: read from `agy models`, Gemini Helium only, and agy's Opus for the rail audit
// (agy.mjs, LIGHT, HEAVY and ORDERS). The rest of agy.mjs is tested in agy.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CLAUDE_EFFORT,
  GEMINI_EFFORT,
  HEAVY,
  LIGHT,
  OPUS as OPUS_BASE,
  ORDERS,
  askFirstAvailable,
  lightModels,
  listModels,
  opusModel,
  parseModels,
  reviewModels,
  unsorted,
} from './agy.mjs';

const HELIUM = 'gemini-helium-medium';
// Never asked: sample ids for how a review passes from one model to the next.
const HYDROGEN = 'gemini-4-hydrogen-medium';
const FLASH = 'gemini-3.8-flash-medium';
const OPUS = 'claude-opus-5-5-high';
const memory = () => ({ outUntil: () => null, markOut: () => {} });

// Most of the ids `agy models` printed on 2026-12-27: Helium has no version, the orchestrators no effort. 3.8 Flash was
// no longer listed; it stays here, as an older family that is still offered.
const AGY_MODELS = [
  'Fetching available models...',
  'gemini-4-neon-high\tGemini 4 Neon (High)',
  'gemini-4-neon-medium\tGemini 4 Neon (Medium)',
  'gemini-4-neon-xhigh\tGemini 4 Neon (XHigh)',
  'gemini-4-carbon-medium\tGemini 4 Carbon (Medium)',
  'gemini-4-carbon-high\tGemini 4 Carbon (High)',
  'gemini-4-hydrogen-high\tGemini 4 Hydrogen (High)',
  'gemini-4-hydrogen-medium\tGemini 4 Hydrogen (Medium)',
  'gemini-4-hydrogen-xhigh\tGemini 4 Hydrogen (XHigh)',
  'gemini-4-hydrogen-low\tGemini 4 Hydrogen (Low)',
  'gemini-helium-high\tGemini Helium (High)',
  'gemini-helium-xhigh\tGemini Helium (XHigh)',
  'gemini-helium-medium\tGemini Helium (Medium)',
  'gemini-helium-low\tGemini Helium (Low)',
  'gemini-pro-orchestrator-neon\tOrchestrator (Neon)',
  'gemini-pro-orchestrator\tOrchestrator',
  'gemini-3.8-flash-medium\tGemini 3.8 Flash (Medium)',
  'claude-opus-5-5-medium\tClaude Opus 5.5 (Medium)',
  'claude-opus-5-5-high\tClaude Opus 5.5 (High)',
  'claude-sonnet-5-5-high\tClaude Sonnet 5.5 (High)',
  '',
].join('\n');
const LISTED = parseModels(AGY_MODELS);
const agyLists = (stdout) => (args) => {
  assert.deepEqual(args, ['models']);
  return { status: 0, stdout, stderr: '' };
};

test('Gemini runs at medium effort and Claude at high, with or without a model list', () => {
  assert.equal(GEMINI_EFFORT, 'medium');
  assert.equal(CLAUDE_EFFORT, 'high');
  for (const listed of [null, LISTED]) {
    assert.deepEqual(lightModels(listed), [HELIUM]);
    assert.equal(opusModel(listed), OPUS);
  }
  // Helium at another effort is never a stand-in for Helium at medium.
  assert.deepEqual(lightModels(LISTED.filter((id) => id !== HELIUM)), []);
});

// Owner, 27 Dec 2026: "I want agy review to only use Helium at medium effort".
test("of Gemini's models a review asks only Helium; the others are listed but neither asked nor reported as new", () => {
  for (const id of [HYDROGEN, FLASH, 'gemini-4-neon-medium', 'gemini-4-carbon-medium'])
    assert.ok(LISTED.includes(id), id);
  assert.deepEqual(reviewModels(agyLists(AGY_MODELS)), { models: [HELIUM], note: '' });
  assert.deepEqual(LIGHT, ['gemini-helium']);
  assert.deepEqual(HEAVY, ['argon', 'carbon', 'neon', 'hydrogen', 'flash']);
});

test('a new version of a family that is never asked stays unasked and unreported', () => {
  const newer = [
    ...LISTED,
    'gemini-4.5-hydrogen-medium',
    'gemini-10-flash-medium',
    'gemini-5-neon-medium',
  ];
  assert.deepEqual(lightModels(newer), [HELIUM]);
  assert.deepEqual(unsorted(newer), []);
});

test('an id with a version beats its sibling without one, wherever agy lists them', () => {
  const versioned = ['gemini-4-helium-medium', 'gemini-5-helium-medium'];
  const want = ['gemini-5-helium-medium', 'gemini-4-helium-medium', HELIUM];
  assert.deepEqual(lightModels([HELIUM, ...versioned]), want);
  assert.deepEqual(lightModels([...versioned, HELIUM]), want);
});

test('the orchestrators are neither asked nor taken for a new family', () => {
  const orchestrators = LISTED.filter((id) => id.includes('orchestrator'));
  assert.equal(orchestrators.length, 2);
  assert.deepEqual(lightModels(orchestrators), []);
  assert.deepEqual(unsorted(orchestrators), []);
});

test('a Gemini family nobody has sorted is named in a note, and is not asked, with or without a version', () => {
  const listed = [
    ...LISTED,
    'gemini-5-lithium-medium',
    'gemini-5-lithium-low',
    'gemini-boron-medium',
    'gemini-5-carbon-medium',
  ];
  assert.deepEqual(unsorted(listed), ['gemini-5-lithium-medium', 'gemini-boron-medium']);
  assert.deepEqual(unsorted(LISTED), []);
  // A family of two words is one family: named while unsorted, asked once it is in LIGHT, and not taken for Flash.
  const lite = [...LISTED, 'gemini-5-flash-lite-medium'];
  assert.deepEqual(unsorted(lite), ['gemini-5-flash-lite-medium']);
  assert.deepEqual(lightModels(lite), [HELIUM]);
  assert.deepEqual(lightModels(lite, ['gemini-5-flash-lite', ...LIGHT]), [
    'gemini-5-flash-lite-medium',
    HELIUM,
  ]);
  const { models, note } = reviewModels(
    agyLists(`${AGY_MODELS}gemini-5-lithium-medium\tGemini 5 Lithium (Medium)\n`),
  );
  assert.deepEqual(models, [HELIUM]);
  assert.match(
    note,
    /^New Gemini model in agy: gemini-5-lithium-medium\. .* add it to HEAVY in tools\/gemini\/agy\.mjs, or to LIGHT if the owner picks it\.$/,
  );
});

test('when agy cannot list its models, Helium is asked as written', () => {
  const missing = () => ({ error: { code: 'ENOENT' } });
  const signedOut = () => ({ status: 1, stdout: '', stderr: 'sign in first' });
  for (const run of [missing, signedOut, agyLists('Fetching available models...\n')]) {
    assert.equal(listModels(run), null);
    assert.deepEqual(reviewModels(run), { models: [HELIUM], note: '' });
  }
  // A retired model is then still asked: agy's words for it (2026-11-19) pass the review to the next model, if any.
  const gone = new Error(
    'agy exited 1: error: invalid model selection (--model "gemini-3.8-flash-medium" --effort ""): model gemini-3.8-flash-medium is not recognized as a known model or custom model in settings',
  );
  const ask = (model) => {
    if (model === FLASH) throw gone;
    return 'ok';
  };
  const result = askFirstAvailable([FLASH, HYDROGEN], ask, memory(), () => 0);
  assert.equal(result.model, HYDROGEN);
  assert.deepEqual(result.passed, [{ model: FLASH, why: 'is no longer offered by agy' }]);
});

test('when agy lists no Helium at medium, the report names the list to edit, and only a rail has Opus left', () => {
  const noHelium =
    'gemini-helium-high\tGemini Helium (High)\nclaude-opus-5-5-high\tClaude Opus 5.5 (High)\n';
  const edit =
    /lists none of the Gemini models a review may ask .* LIGHT in tools\/gemini\/agy\.mjs/;
  for (const order of ['gemini', 'standard', 'deep'])
    assert.throws(() => reviewModels(agyLists(noHelium), order), edit, order);
  const { models, note } = reviewModels(agyLists(noHelium), 'rail');
  assert.deepEqual(models, [OPUS]);
  assert.match(
    note,
    /^No Gemini model reviews: agy lists none of the Gemini models a review may ask .*\.$/,
  );
  assert.match(note, edit);
  assert.throws(
    () => reviewModels(agyLists('gemini-5-neon-high\tGemini 5 Neon (High)\n'), 'rail'),
    edit,
  );
});

// Owner, 22 Dec 2026: a second Claude review stands in for agy off the rails; nothing does on a rail.
test("every order is Helium at medium alone, except the rail audit's, which ends on agy's Opus at high; none has Sonnet", () => {
  assert.deepEqual(Object.keys(ORDERS), ['deep', 'standard', 'rail', 'gemini']);
  const missing = () => ({ error: { code: 'ENOENT' } });
  for (const run of [agyLists(AGY_MODELS), missing]) {
    for (const order of ['deep', 'standard', 'gemini'])
      assert.deepEqual(reviewModels(run, order).models, [HELIUM], order);
    assert.deepEqual(reviewModels(run, 'rail').models, [HELIUM, OPUS]);
  }
});

test("agy's Opus is its newest listed version, as written with no list, and left out when agy drops it", () => {
  assert.equal(`${OPUS_BASE}-high`, OPUS);
  assert.equal(opusModel(null), OPUS);
  const newer = [...LISTED, 'claude-opus-6-high', 'claude-opus-5-10-high', 'claude-opus-6-medium'];
  assert.equal(opusModel(newer), 'claude-opus-6-high');
  const dropped = AGY_MODELS.replace(/^claude-opus.*\n/gm, '');
  assert.equal(opusModel(parseModels(dropped)), null);
  assert.deepEqual(reviewModels(agyLists(dropped), 'rail').models, [HELIUM]);
});
