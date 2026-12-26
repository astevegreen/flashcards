// Which models a review asks: read from `agy models`, Gemini's fast families only, and agy's Opus for the rail audit
// (agy.mjs, LIGHT, HEAVY and ORDERS). The rest of agy.mjs is tested in agy.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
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

const HELIUM = 'gemini-helium-high';
const HYDROGEN = 'gemini-4-hydrogen-high';
const FLASH = 'gemini-3.8-flash-high';
const OPUS = 'claude-opus-5-5-high';
const memory = () => ({ outUntil: () => null, markOut: () => {} });

// The ids `agy models` printed on 2026-12-22: Helium has no version, the orchestrators no effort. 3.8 Flash was no
// longer listed; it stays here, as an older family that is still offered.
const AGY_MODELS = [
  'Fetching available models...',
  'gemini-4-neon-high\tGemini 4 Neon (High)',
  'gemini-4-neon-xhigh\tGemini 4 Neon (XHigh)',
  'gemini-4-carbon-high\tGemini 4 Carbon (High)',
  'gemini-4-hydrogen-high\tGemini 4 Hydrogen (High)',
  'gemini-4-hydrogen-xhigh\tGemini 4 Hydrogen (XHigh)',
  'gemini-4-hydrogen-low\tGemini 4 Hydrogen (Low)',
  'gemini-helium-high\tGemini Helium (High)',
  'gemini-helium-xhigh\tGemini Helium (XHigh)',
  'gemini-helium-medium\tGemini Helium (Medium)',
  'gemini-helium-low\tGemini Helium (Low)',
  'gemini-pro-orchestrator-neon\tOrchestrator (Neon)',
  'gemini-pro-orchestrator\tOrchestrator',
  'gemini-3.8-flash-high\tGemini 3.8 Flash (High)',
  'claude-opus-5-5-high\tClaude Opus 5.5 (High)',
  'claude-sonnet-5-5-high\tClaude Sonnet 5.5 (High)',
  '',
].join('\n');
const LISTED = parseModels(AGY_MODELS);
const agyLists = (stdout) => (args) => {
  assert.deepEqual(args, ['models']);
  return { status: 0, stdout, stderr: '' };
};

test('every model a review asks runs at high effort', () => {
  for (const model of lightModels(null)) assert.match(model, /-high$/);
  for (const model of lightModels(LISTED)) assert.match(model, /-high$/);
});

// Owner, 21 Dec 2026: "Helium is the model we want to use for review now, not Hydrogen".
test("of Gemini's models a review asks only the fast ones, Helium first though its id has no version", () => {
  assert.equal(LISTED.length, 15);
  assert.deepEqual(lightModels(LISTED), [HELIUM, HYDROGEN, FLASH]);
  assert.deepEqual(reviewModels(agyLists(AGY_MODELS)), {
    models: [HELIUM, HYDROGEN, FLASH],
    note: '',
  });
  assert.equal(LIGHT[0], 'gemini-helium');
  for (const heavy of ['argon', 'carbon', 'neon']) assert.ok(HEAVY.includes(heavy), heavy);
});

test('a retired model drops out by itself, and a new version of a fast family is asked first, with no edit', () => {
  const retired = LISTED.filter((id) => !id.includes('flash'));
  assert.deepEqual(lightModels(retired), [HELIUM, HYDROGEN]);
  const newer = [
    ...LISTED,
    'gemini-4.5-hydrogen-high',
    'gemini-10-flash-high',
    'gemini-5-neon-high',
  ];
  assert.deepEqual(lightModels(newer), [
    HELIUM,
    'gemini-4.5-hydrogen-high',
    HYDROGEN,
    'gemini-10-flash-high',
    FLASH,
  ]);
});

test('an id with a version beats its sibling without one, wherever agy lists them', () => {
  const versioned = ['gemini-4-helium-high', 'gemini-5-helium-high'];
  const want = ['gemini-5-helium-high', 'gemini-4-helium-high', HELIUM];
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
    'gemini-5-lithium-high',
    'gemini-5-lithium-low',
    'gemini-boron-high',
    'gemini-5-carbon-high',
  ];
  assert.deepEqual(unsorted(listed), ['gemini-5-lithium-high', 'gemini-boron-high']);
  assert.deepEqual(unsorted(LISTED), []);
  // A family of two words is one family: named while unsorted, asked once it is in LIGHT, and not taken for Flash.
  const lite = [...LISTED, 'gemini-5-flash-lite-high'];
  assert.deepEqual(unsorted(lite), ['gemini-5-flash-lite-high']);
  assert.deepEqual(lightModels(lite), [HELIUM, HYDROGEN, FLASH]);
  assert.deepEqual(lightModels(lite, ['gemini-5-flash-lite', ...LIGHT]), [
    'gemini-5-flash-lite-high',
    HELIUM,
    HYDROGEN,
    FLASH,
  ]);
  const { models, note } = reviewModels(
    agyLists(`${AGY_MODELS}gemini-5-lithium-high\tGemini 5 Lithium (High)\n`),
  );
  assert.deepEqual(models, [HELIUM, HYDROGEN, FLASH]);
  assert.match(
    note,
    /^New Gemini model in agy: gemini-5-lithium-high\. .* add it to LIGHT in tools\/gemini\/agy\.mjs; if not, to HEAVY\.$/,
  );
});

test('when agy cannot list its models, the known fast models are asked as written', () => {
  const missing = () => ({ error: { code: 'ENOENT' } });
  const signedOut = () => ({ status: 1, stdout: '', stderr: 'sign in first' });
  for (const run of [missing, signedOut, agyLists('Fetching available models...\n')]) {
    assert.equal(listModels(run), null);
    assert.deepEqual(reviewModels(run), { models: [HELIUM, HYDROGEN, FLASH], note: '' });
  }
  // A retired one is then still asked: agy's words for it (2026-11-19) pass the review to the next model.
  const gone = new Error(
    'agy exited 1: error: invalid model selection (--model "gemini-3.8-flash-high" --effort ""): model gemini-3.8-flash-high is not recognized as a known model or custom model in settings',
  );
  const ask = (model) => {
    if (model === FLASH) throw gone;
    return 'ok';
  };
  const result = askFirstAvailable([FLASH, HYDROGEN], ask, memory(), () => 0);
  assert.equal(result.model, HYDROGEN);
  assert.deepEqual(result.passed, [{ model: FLASH, why: 'is no longer offered by agy' }]);
});

test('when agy lists no fast model this script knows, the report names the list to edit, and only a rail has Opus left', () => {
  const onlyDeep =
    'gemini-5-neon-high\tGemini 5 Neon (High)\nclaude-opus-5-5-high\tClaude Opus 5.5 (High)\n';
  const edit = /lists none of the fast Gemini models .* LIGHT in tools\/gemini\/agy\.mjs/;
  for (const order of ['gemini', 'standard', 'deep'])
    assert.throws(() => reviewModels(agyLists(onlyDeep), order), edit, order);
  const { models, note } = reviewModels(agyLists(onlyDeep), 'rail');
  assert.deepEqual(models, [OPUS]);
  assert.match(note, /^No Gemini model reviews: agy lists none of the fast Gemini models .*\.$/);
  assert.match(note, edit);
  assert.throws(
    () => reviewModels(agyLists('gemini-5-neon-high\tGemini 5 Neon (High)\n'), 'rail'),
    edit,
  );
});

// Owner, 22 Dec 2026: a second Claude review stands in for agy off the rails; nothing does on a rail.
test("every order is Gemini's fast models alone, except the rail audit's, which ends on agy's Opus; none has Sonnet", () => {
  assert.deepEqual(Object.keys(ORDERS), ['deep', 'standard', 'rail', 'gemini']);
  const fast = [HELIUM, HYDROGEN, FLASH];
  const missing = () => ({ error: { code: 'ENOENT' } });
  for (const run of [agyLists(AGY_MODELS), missing]) {
    for (const order of ['deep', 'standard', 'gemini'])
      assert.deepEqual(reviewModels(run, order).models, fast, order);
    assert.deepEqual(reviewModels(run, 'rail').models, [...fast, OPUS]);
  }
});

test("agy's Opus is its newest listed version, as written with no list, and left out when agy drops it", () => {
  assert.equal(`${OPUS_BASE}-high`, OPUS);
  assert.equal(opusModel(null), OPUS);
  const newer = [...LISTED, 'claude-opus-6-high', 'claude-opus-5-10-high', 'claude-opus-6-medium'];
  assert.equal(opusModel(newer), 'claude-opus-6-high');
  const dropped = AGY_MODELS.replace(/^claude-opus.*\n/gm, '');
  assert.equal(opusModel(parseModels(dropped)), null);
  assert.deepEqual(reviewModels(agyLists(dropped), 'rail').models, [HELIUM, HYDROGEN, FLASH]);
});
