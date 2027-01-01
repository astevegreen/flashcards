// How the audits talk to agy: which model reviews what, what every prompt starts with, and how a reply is read.
// Where agy is not installed (a cloud session), the Gemini models are asked through the Gemini API instead.
// The same rules are in five copies: this one (Korean/tools/gemini/agy.mjs), Bena-Tracker/tools/gemini/agy.mjs,
// terminal-dusk/tools/gemini/agy.mjs, blockchain-technology-course/tools/agy.mjs and YODC/scripts/lib/agy.mjs: change
// all five. Flashcards passes its own high-risk paths (rails.mjs, DEEP_PATHS) to pickDepth.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { renameRetry } from '../rename-retry.mjs';
import { isLockfile, isTest } from './budget.mjs';
import { geminiApi } from './gemini-api.mjs';
import { DEEP_PATHS } from './rails.mjs';

// What agy is not asked about, what it need not read again, the weekly gauge and the quota ledger:
// tools/gemini/budget.mjs, exported from here as the other copies export them from their agy.mjs.
export {
  CARRY,
  GAUGE_FLOOR,
  LEDGER_FILE,
  appendLedger,
  carryOver,
  deltaPreamble,
  gaugeLow,
  isDependabot,
  isLockfile,
  isTest,
  readLedger,
  weeklyLeft,
} from './budget.mjs';

// The effort each maker's models run at (owner, 27 Dec 2026: Helium at medium, Claude as before); agy names the effort
// in the model id.
export const GEMINI_EFFORT = 'medium';
export const CLAUDE_EFFORT = 'high';

// Which models review (owner, 27 Dec 2026: "I want agy review to only use Helium at medium effort and the Claude
// models at whatever effort it does currently"): Gemini Helium, and agy's Opus as a rail audit's last resort. agy's
// Sonnet is asked nowhere.
//
// LIGHT is the one list to edit when the owner picks another Gemini model, newest first, as agy names them without
// the effort. Only the family, the words after the version, is matched against what `agy models` lists, so:
// - a retired model drops out by itself;
// - a new version of a listed family ("gemini-5-helium") is picked up by itself, ahead of the older version, and
//   ahead of an id with no version ("gemini-helium").
export const LIGHT = ['gemini-helium'];
// Every family that is never asked, fast or deep: Hydrogen and Flash are not fallbacks for Helium, and the deep ones
// have too little usage to spend on reviews. A Gemini family in neither list is new: unsorted() names it for the report.
export const HEAVY = ['argon', 'carbon', 'neon', 'hydrogen', 'flash'];

// The family is what follows the version, if there is one, and may be more than one word ("flash-lite").
const family = (base) => base.replace(/^gemini-(?:\d+(?:\.\d+)*-)?/, '');
// A Gemini model at GEMINI_EFFORT, as agy lists it: gemini-<version>-<family>-<effort>, or gemini-<family>-<effort>.
// The orchestrators (gemini-pro-orchestrator, gemini-pro-orchestrator-neon) name no effort, so they never match.
const LISTED = new RegExp(
  String.raw`^gemini-(?:(\d+(?:\.\d+)*)-)?([a-z]+(?:-[a-z]+)*)-${GEMINI_EFFORT}$`,
);
// Versions ("3.8", "5-5") newest first, number by number, so "10" is newer than "9" and any version is newer than
// none (undefined). No localeCompare: it differs by locale (AGENTS.md, deterministic sorting); a tie on every number
// falls back to a code-unit comparison.
export function newerFirst(a, b) {
  const nums = (v) => (v === undefined ? [] : String(v).split(/[.-]/).map(Number));
  const [x, y] = [nums(a), nums(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (y[i] ?? -1) - (x[i] ?? -1);
    if (d) return d;
  }
  if (a === b) return 0;
  return a < b ? 1 : -1;
}

// The model ids in what `agy models` prints: one "<id><tab><name>" line per model.
export const parseModels = (stdout) => [...(stdout ?? '').matchAll(/^(\S+)\t/gm)].map((m) => m[1]);

// The models agy offers, or null when it cannot say (agy missing, as in a cloud session, or not signed in).
export function listModels(run) {
  const r = run(['models']);
  const ids = r.error || r.status !== 0 ? [] : parseModels(r.stdout);
  return ids.length > 0 ? ids : null;
}

// The Gemini models a review asks, in order: LIGHT's families as listed there, and within a family the newest version
// first. `listed` is listModels' answer; with none, LIGHT is asked as written.
export function lightModels(listed, light = LIGHT) {
  if (!listed) return light.map((base) => `${base}-${GEMINI_EFFORT}`);
  const families = light.map(family);
  return listed
    .map((id) => ({ id, m: LISTED.exec(id) }))
    .filter(({ m }) => m && families.includes(m[2]))
    .sort(
      (a, b) => families.indexOf(a.m[2]) - families.indexOf(b.m[2]) || newerFirst(a.m[1], b.m[1]),
    )
    .map(({ id }) => id);
}

// The listed Gemini models whose family is in neither LIGHT nor HEAVY: released since this file was last edited.
export function unsorted(listed, light = LIGHT, heavy = HEAVY) {
  const known = [...light.map(family), ...heavy];
  return (listed ?? []).filter((id) => LISTED.test(id) && !known.includes(LISTED.exec(id)[2]));
}

// Claude Opus in agy, as written when agy cannot list its models. With a list, its newest version is read from it
// ("claude-opus-6-high" needs no edit here); null when agy no longer offers it.
export const OPUS = 'claude-opus-5-5';
export function opusModel(listed) {
  if (!listed) return `${OPUS}-${CLAUDE_EFFORT}`;
  const named = new RegExp(String.raw`^claude-opus-(\d+(?:-\d+)*)-${CLAUDE_EFFORT}$`);
  const versions = listed
    .filter((id) => named.test(id))
    .sort((a, b) => newerFirst(named.exec(a)[1], named.exec(b)[1]));
  return versions[0] ?? null;
}

// Who is asked, in order, by kind of review (owner, 22 Dec 2026). `light` is Helium (LIGHT), newest
// version first.
// - deep, standard, gemini: Helium alone. When it does not answer a high-risk change, a second Claude review stands in.
// - rail: the rail audit, which nothing stands in for, so agy's Opus comes last.
export const ORDERS = {
  deep: ({ light }) => light,
  standard: ({ light }) => light,
  rail: ({ light, opus }) => [...light, opus],
  gemini: ({ light }) => light,
};

// What a script asks: { models, note }. `note` is a line for the report when agy lists a Gemini family nobody has
// sorted, or no Helium. With nobody to ask, the review cannot run, and the error says which list to edit.
export function reviewModels(run, order = 'gemini') {
  const listed = listModels(run);
  const light = lightModels(listed);
  const none = `agy lists none of the Gemini models a review may ask (${LIGHT.join(', ')}, at ${GEMINI_EFFORT} effort): the owner picks another for LIGHT in tools/gemini/agy.mjs`;
  const models = ORDERS[order]({ light, opus: opusModel(listed) }).filter(Boolean);
  if (models.length === 0) throw new Error(none);
  const fresh = unsorted(listed);
  const notes = [
    light.length === 0 ? `No Gemini model reviews: ${none}.` : '',
    fresh.length
      ? `New Gemini model in agy: ${fresh.join(', ')}. No review asks it: add it to HEAVY in tools/gemini/agy.mjs, or to LIGHT if the owner picks it.`
      : '',
  ];
  return { models, note: notes.filter(Boolean).join('\n') };
}

// A model's name for the report, from its id: "gemini-4-hydrogen-high" is "Gemini 4 Hydrogen (high)"
// and "gemini-helium-medium" is "Gemini Helium (medium)".
export function modelName(model) {
  const m = /^(.+)-(low|medium|high|xhigh|max)$/.exec(model);
  if (!m) return model;
  const name = m[1]
    .replace(/(\d)-(?=\d)/g, '$1.')
    .split('-')
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(' ');
  return `${name} (${m[2]})`;
}

// Where a mistake costs most in this repository: Flashcards' own list (rails.mjs, DEEP_PATHS), so a caller that
// passes none still gets this repo's high-risk paths, never another repo's. A change touching one gets the deep review.
export { DEEP_PATHS };

// How deep a review must be, from what it reviews, with the reason in words for the report. The depth picks
// the order the models are asked in (ORDERS), and is named with its reason in the report.
// kind: "spec" (a plan, before any code), "repo" (a whole-repo audit) or "change" (a diff's files and lines).
// deepPaths: the path prefixes where a mistake costs most in this repo. Depth comes from paths alone (owner, 28 Nov
// 2026): a size rule would make every batched pull request deep.
export function pickDepth({ kind, files = [], lines = 0, outsideTests }, deepPaths = DEEP_PATHS) {
  if (kind === 'spec')
    return { depth: 'deep', why: 'it is a spec, where a gap is cheapest to fix' };
  if (kind === 'repo')
    return {
      depth: 'standard',
      why: 'it reads the whole repo, which has to finish inside the time limit',
    };
  const hit = files.find((f) => deepPaths.some((p) => f.startsWith(p)));
  if (hit) return { depth: 'deep', why: `it touches ${hit}` };
  // The parallel-build skill caps a batch at about 600 lines not counting tests, lockfiles and generated files: say
  // the count without tests and lockfiles too (generated files still count). Flashcards and Bena-Tracker; the others don't.
  const size =
    outsideTests === undefined || outsideTests === lines
      ? `${lines} lines`
      : `${lines} lines (${outsideTests} outside tests and lockfiles)`;
  return {
    depth: 'standard',
    why: `it changes ${size} and touches none of the high-risk paths`,
  };
}

// The files a unified diff changes, how many lines it adds or removes, and how many of those are outside tests and
// lockfiles (budget.mjs, isTest and isLockfile), the count the batch cap uses. A renamed file counts by both paths,
// so moving a file out of a high-risk path is still a change to that path.
export function diffStats(diff) {
  const files = [...diff.matchAll(/^diff --git a\/(.+?) b\/(.+)$/gm)].flatMap((m) =>
    m[1] === m[2] ? [m[2]] : [m[1], m[2]],
  );
  let lines = 0;
  let outsideTests = 0;
  let counted = true;
  for (const l of diff.split('\n')) {
    const head = /^diff --git a\/.+? b\/(.+)$/.exec(l);
    if (head) counted = !isTest(head[1]) && !isLockfile(head[1]);
    else if (/^[+-]/.test(l) && !/^(\+\+\+|---) /.test(l)) {
      lines += 1;
      if (counted) outsideTests += 1;
    }
  }
  return { files, lines, outsideTests };
}

// How long agy may run before it is cut off (its --print-timeout); the prompt tells the model so it can pace itself.
export const TIMEOUT = '10m';

// agy runs headless, so it cannot ask before a command; it blocks anything its settings don't allow and the
// model then ends with an empty answer. Its settings allow reading files but almost no commands (on 24 Oct 2026,
// only an exact `git status`; Opus was blocked running one), so the material carries what git would show.
// Each file read takes about 20 seconds, and a model that keeps following references never gets to answer.
export const HEADLESS =
  'You are running headless. You can read any file in the repository, but you cannot run any command, ' +
  'not even git: every command is blocked, and a blocked command ends your turn with no answer, ' +
  "so never try one: read files instead (for example, to count a file's lines). " +
  `You have ${TIMEOUT} in total and each file read takes about 20 seconds. Read the material first, then ` +
  'at most 15 other files, choosing the ones that matter most, and leave time to write your answer. ' +
  'An answer that is not finished in time is thrown away.';

export function buildPrompt(text, materialFile) {
  let prompt = `${HEADLESS}\n\n${text.trim()}`;
  if (materialFile)
    prompt += `\nThe material is in ${materialFile}. Read all of it before answering.\n`;
  return prompt;
}

// Reads one `agy -p ... --output-format json` run (a spawnSync result) and returns the model's answer, or throws why not.
export function parseReply(r) {
  if (r.error)
    throw new Error(
      r.error.code === 'ENOENT'
        ? 'agy is not installed, and GEMINI_API_KEY is not set for the Gemini API'
        : r.error.message,
    );
  let out;
  try {
    out = JSON.parse(r.stdout);
  } catch {
    throw new Error(
      `agy exited ${r.status}: ${(r.stderr || r.stdout || '').trim().split('\n')[0]}`,
    );
  }
  // Past --print-timeout agy returns whatever the model had written so far; never post that as a finished audit.
  // The conversation keeps what the model read, so askModel can resume it for an answer.
  const timedOut =
    /print timeout after (\S+)/i.exec(r.stderr ?? '')?.[1] ??
    (out.finished_reason === 'print_timeout'
      ? (/after (\S+)/.exec(out.error ?? '')?.[1] ?? 'its limit')
      : null);
  if (timedOut)
    throw Object.assign(
      new Error(`the model ran out of time (${timedOut}) before finishing its answer`),
      {
        conversation: out.conversation_id,
        timedOut: true,
      },
    );
  if (out.status === 'SUCCESS' && out.response?.trim()) return out.response.trim();
  if (out.error) throw new Error(out.error);
  const denied = (out.denied_actions ?? []).map((a) => a.display_name ?? a.action);
  if (denied.length)
    throw Object.assign(
      new Error(
        `the model gave no answer after trying something it is not allowed to do (${denied.join(', ')})`,
      ),
      { conversation: out.conversation_id },
    );
  throw new Error(`the model gave no answer (agy status ${out.status})`);
}

// What a model is told when its conversation is resumed after a refused command.
const REFUSED =
  'Your command was refused: no command can run here, so do not try another. From what you have read, and ' +
  'reading files if you must, write your answer now, in the format the task asked for.';

// What a model is told when its conversation is resumed after it ran out of time.
const LATE =
  'Your time is up: read nothing more and run no command. From what you have already read, write your answer ' +
  'now, in the format the task asked for.';

// How long a resumed run may take. A resume that reads nothing still took about 4 minutes on Flash (5 Nov 2026).
export const RESUME_TIMEOUT = '6m';

const agyArgs = (prompt, model, extra, timeout = TIMEOUT) => [
  '-p',
  prompt,
  '--output-format',
  'json',
  '--model',
  model,
  '--print-timeout',
  timeout,
  ...extra,
];

// Asks one model through `run(args)` (agy, run to the end) and returns its answer, or throws why not; `extra`
// adds flags such as --add-dir. A model can be cut off with no answer though it read everything: by trying a
// command (Opus ended a rail audit on `echo blocked`, 28 Oct), or by running out of time (Flash on a 401-line deep
// review, 5 Nov). Either way its conversation is resumed once, told why, so the reading is not thrown away.
// Where agy is not installed and GEMINI_API_KEY is set, `api` asks the model instead (see geminiApi).
// meter, when given, adds up the tokens agy reports for every run, the resume included (replyTokens).
export function askModel(run, prompt, model, extra = [], api = geminiApi(), meter = null) {
  const counted = (args) => {
    const r = run(args);
    const tokens = replyTokens(r);
    if (meter && tokens !== null) meter.tokens = (meter.tokens ?? 0) + tokens;
    return r;
  };
  const first = counted(agyArgs(prompt, model, extra));
  if (first.error?.code === 'ENOENT' && api) return api(prompt, model);
  try {
    return parseReply(first);
  } catch (err) {
    if (!err.conversation) throw err;
    const resume = [...extra, '--conversation', err.conversation];
    if (err.timedOut) return parseReply(counted(agyArgs(LATE, model, resume, RESUME_TIMEOUT)));
    return parseReply(counted(agyArgs(REFUSED, model, resume)));
  }
}

// The tokens one agy run reports (its JSON's usage.total_tokens), or null when it reports none.
export function replyTokens(r) {
  try {
    const n = JSON.parse(r?.stdout ?? '')?.usage?.total_tokens;
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

// agy says when a used-up quota comes back ("Resets in 151h45m8s"); without that, the model is tried again in an hour.
export function resetsAt(message, now) {
  const m = /resets in (?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?/i.exec(message);
  const [h, min, s] = [m?.[1], m?.[2], m?.[3]].map((n) => Number(n ?? 0));
  return new Date(now + (((h * 60 + min) * 60 + s) * 1000 || 3_600_000));
}

// Remembers which models are out of usage and until when, so a review skips them instead of spending about
// 40 seconds finding out again. One file serves every repo on this PC, because the quota is the account's.
export const QUOTA_FILE = path.join(os.tmpdir(), 'agy-quota.json');

// fs stands in for the file calls in the tests.
const FS = { readFileSync, writeFileSync, rename: renameRetry, rmSync };
export function quotaFile(file = QUOTA_FILE, fs = FS) {
  const read = () => {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      return {};
    }
  };
  return {
    outUntil(model, now) {
      const t = Date.parse(read()[model]);
      return t > now ? new Date(t) : null;
    },
    markOut(model, until) {
      // The whole file, then a rename: several repos' reviews share it, so a reader never sees half of one.
      const tmp = `${file}.${process.pid}.tmp`;
      try {
        fs.writeFileSync(tmp, JSON.stringify({ ...read(), [model]: until.toISOString() }, null, 2));
        fs.rename(tmp, file);
      } catch {
        // A review never fails because it could not write down a quota. The clean-up has its own catch: on Windows
        // the temp file can still be held (EPERM), and that error would otherwise fail the review instead of moving
        // on to the next model.
        try {
          fs.rmSync(tmp, { force: true });
        } catch {
          // Left behind; the next write replaces it.
        }
      }
    },
  };
}

// A used-up quota says so, or says when it resets. A per-minute rate limit can mention a quota too
// ("Quota exceeded for quota metric ... per minute"), so the word alone only means busy.
const USED_UP = /individual quota|resets in/i;
// Not used up, so tried again next time, but this model won't answer now: it is too busy, too slow for the time
// limit, it tried a command (models differ in keeping to "run no command"), or Google has retired it.
const PASS_ON = [
  [/quota|rate.?limit|resource.?exhausted|\b429\b|overloaded|capacity/i, 'was too busy'],
  [/ran out of time/, 'ran out of time'],
  [/handshake did not finish/, 'could not be reached through the proxy tunnel in time'],
  [/ran out of room/, 'ran out of room for its answer'],
  [/not allowed to do/, 'tried a command it may not run'],
  [/not on the Gemini API/, 'is not on the Gemini API'],
  // agy's words for an id it does not have (19 Nov 2026): reached only when `agy models` could not be read.
  [/not recognized as a known model/, 'is no longer offered by agy'],
];

const when = (d) =>
  d.toLocaleString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
const passedOver = (p) => {
  const state = p.until ? `is out of usage until ${when(p.until)}` : p.why;
  return `${modelName(p.model)} ${state}`;
};

// Asks each model in turn until one answers, skipping any the store knows is out of usage. Running out of
// usage, or any reason in PASS_ON, moves on to the next model; anything else (agy missing, not signed in)
// would fail the same way on every model, so it is thrown with the model's name in front.
// Returns { model, response, passed, seconds, tokens }: passed lists the models it went past, for the report;
// seconds and tokens cover the whole call, for the ledger (tokens null when agy reported none). `ask(model, meter)`
// may add to meter.tokens (askModel's meter). An error it throws carries seconds and tokens too.
export function askFirstAvailable(models, ask, store = quotaFile(), now = Date.now) {
  const passed = [];
  const meter = { tokens: 0 };
  const start = now();
  const spent = () => ({
    seconds: Math.round((now() - start) / 100) / 10,
    tokens: meter.tokens || null,
  });
  const fail = (message, cause) =>
    Object.assign(new Error(message, cause ? { cause } : undefined), spent());
  for (const model of models) {
    const until = store.outUntil(model, now());
    if (until) {
      passed.push({ model, until });
      continue;
    }
    try {
      const response = ask(model, meter);
      return { model, response, passed, ...spent() };
    } catch (err) {
      if (err.stop) throw fail(`${modelName(model)}: ${err.message}`, err);
      const why = PASS_ON.find(([pattern]) => pattern.test(err.message))?.[1];
      if (USED_UP.test(err.message)) {
        const reset = resetsAt(err.message, now());
        store.markOut(model, reset);
        passed.push({ model, until: reset });
      } else if (why) passed.push({ model, why });
      else throw fail(`${modelName(model)}: ${err.message}`, err);
    }
  }
  throw fail(`no model answered: ${passed.map(passedOver).join('; ')}`);
}

// One line for the report: which model answered, how deep a review it was and why, and whom it stood in for.
export function byLine({ model, depth, why, passed = [] }) {
  return [
    `${modelName(model)}, a ${depth} review because ${why}.`,
    ...passed.map((p) => `${passedOver(p)}.`),
  ].join(' ');
}
