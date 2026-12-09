# Performance plan scripts (8 Dec 2026)

The throwaway scripts behind the numbers in `docs/perf-plan-2026-12.md`, kept so a build session can rerun the baseline instead of rewriting it. They are not part of the build, the tests or lint. To run one, save it as a `.mts` file outside the repo (a scratch folder), and run it from the repository root with Node 24 or later (it strips TypeScript types itself):

```powershell
node <scratch>/snap-size.mts 5000 10      # size breakdown and timings; set $env:PACK=1 for the packed prototype
node <scratch>/rate-path.mts 20000        # per-rating and Library costs; set $env:DECKS=50 for the Library case
node <scratch>/chunk-attr.mjs <scratch>/dist-map index- core-runtime- theme-boot-
```

- They import `packages/core/src` straight from the working tree (`process.cwd()`), so run them from the root of the checkout you want to measure.
- `snap-size.mts` with `PACK=1` imports `pack-proto.mts` and `pack-fast.mts` from its own folder: save all three side by side.
- `chunk-attr.mjs` needs sourcemaps: build with `pnpm --filter @flash/web exec vite build --sourcemap --outDir <scratch>/dist-map`, then pass that folder. The rolldown runtime chunk has no sourcemap; leave its prefix out.
- For a CPU profile, run with `node --cpu-prof --cpu-prof-dir <scratch>` and open the `.cpuprofile` in Chrome DevTools (Performance panel, Load profile).
- Timings vary up to 2x when other sessions share the machine: compare numbers within one run.

## snap-size.mts

Snapshot size breakdown, serialize, clone and hydrate timings, and (with `PACK=1`) the packed prototype compared in the same run.

```ts
// Snapshot size breakdown on generated collections. Run: node snap-size.mts <cards> <reviewsPerCard>
import { serialize } from 'node:v8';
import { gzipSync } from 'node:zlib';
const REPO = process.cwd().replaceAll('\\', '/');
const core = await import(`file:///${REPO}/packages/core/src/index.ts`);
const {
  applyEvents,
  BUILTIN_NOTE_TYPE_IDS,
  createEmptyState,
  createEventFactory,
  createHlcState,
  deriveCardId,
  deriveNoteId,
  deserializeCollectionState,
  serializeCollectionState,
} = core;

const CARDS = Number(process.argv[2] ?? 5000);
const RPC = Number(process.argv[3] ?? 10);
const DECKS = 5;
const PER = CARDS / DECKS;
const DAY = 86_400_000;
const T0 = Date.UTC(2026, 0, 1, 10);

function buildEvents() {
  const factory = createEventFactory('dev-a', 0, createHlcState('dev-a', T0));
  const events: any[] = [];
  const cardIds: string[] = [];
  for (let d = 0; d < DECKS; d++) {
    const deckId = `deck-p5-${d}`;
    events.push(
      factory.create(
        'DeckCreated',
        {
          deck_id: deckId,
          name: `P5 ${d}`,
          note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
          language: 'ko',
          created_at: T0,
        },
        T0,
      ),
    );
    for (let i = 0; i < PER; i++) {
      const noteId = deriveNoteId(deckId, `n${i}`);
      cardIds.push(deriveCardId(noteId, 'layout:vocab-ko:recognition', 0));
      events.push(
        factory.create(
          'NoteUpserted',
          {
            note_id: noteId,
            deck_id: deckId,
            source_key: `n${i}`,
            fields: {
              word: `단어${d}-${i}`,
              meaning: `meaning of word ${d}-${i}`,
              example: `예문 ${i} example sentence here`,
            },
            tags: ['topik', `lesson-${i % 40}`],
          },
          T0,
        ),
      );
    }
  }
  for (let r = 0; r < RPC; r++) {
    const at = T0 + (r + 1) * DAY;
    cardIds.forEach((cardId, i) => {
      events.push(
        factory.create(
          'ReviewRecorded',
          {
            review_id: core.uuidv7(at + i),
            card_id: cardId,
            rating: ((i + r) % 4) + 1,
            reviewed_at: at + i,
            tz_offset: 0,
            duration_ms: 1000,
            answer_mode: 'flip',
            fsrs_params_version: 0,
            resulting_due_at: at,
          },
          at + i,
        ),
      );
    });
  }
  return events;
}

function time<T>(fn: () => T, n = 5): [number, T] {
  let r: T = fn();
  const ts: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = performance.now();
    r = fn();
    ts.push(performance.now() - t);
  }
  ts.sort((a, b) => a - b);
  return [ts[Math.floor(n / 2)]!, r];
}
const mb = (n: number) => (n / 1e6).toFixed(2) + ' MB';

const events = buildEvents();
const state = applyEvents(createEmptyState(), events);
const snap = serializeCollectionState(state, { 'dev-a': events.length });
const json = JSON.stringify(snap);
const v8 = serialize(snap);
console.log(`${CARDS} cards, ${RPC} reviews/card, ${events.length} events`);
console.log(
  `JSON ${mb(json.length)} (gzip ${mb(gzipSync(json).length)}), v8 structured-clone ${mb(v8.length)}`,
);
const rows: [string, number, number][] = [];
for (const [k, v] of Object.entries(snap)) {
  rows.push([k, JSON.stringify(v).length, serialize(v).length]);
}
rows.sort((a, b) => b[1] - a[1]);
for (const [k, j, s] of rows.slice(0, 10))
  console.log(
    `  ${k.padEnd(20)} json ${mb(j).padStart(9)} ${((100 * j) / json.length).toFixed(1).padStart(5)}%  v8 ${mb(s)}`,
  );

// fieldHlcs key families
const fam = new Map<string, [number, number]>();
for (const [k, v] of Object.entries(snap.fieldHlcs as Record<string, string>)) {
  const parts = k.split(':');
  const f =
    parts[0] +
    ':*:' +
    parts
      .slice(2)
      .map((p, i) => (i === 0 ? p : '*'))
      .join(':');
  const e = fam.get(f) ?? [0, 0];
  e[0]++;
  e[1] += k.length + (v as string).length + 6;
  fam.set(f, e);
}
console.log('fieldHlcs families:');
for (const [f, [c, b]] of [...fam].sort((a, b) => b[1][1] - a[1][1]).slice(0, 10))
  console.log(`  ${f.padEnd(34)} n=${c} ${mb(b)}`);
const sampleKey = Object.keys(snap.fieldHlcs)[0];
console.log('sample fieldHlc', sampleKey, snap.fieldHlcs[sampleKey]);
const anyCard = Object.keys(snap.reviewsByCard)[0];
console.log('sample review', JSON.stringify(snap.reviewsByCard[anyCard][0]));
console.log('sample card', JSON.stringify(snap.cards[0]));
console.log('sample note', JSON.stringify(snap.notes[0]));

// timings
const [tSer] = time(() => serializeCollectionState(state, { 'dev-a': events.length }));
const [tStr] = time(() => JSON.stringify(snap));
const [tParse] = time(() => JSON.parse(json));
const [tClone] = time(() => structuredClone(snap));
const [tDes] = time(() => deserializeCollectionState(snap));
// without reviews: how much of hydration is reviews?
const noRev = { ...snap, reviewsByCard: {} };
const [tDesNoRev] = time(() => deserializeCollectionState(noRev));
console.log(
  `serialize ${tSer.toFixed(0)} ms, JSON.stringify ${tStr.toFixed(0)} ms, JSON.parse ${tParse.toFixed(0)} ms, structuredClone ${tClone.toFixed(0)} ms, deserialize ${tDes.toFixed(0)} ms (without reviewsByCard ${tDesNoRev.toFixed(0)} ms)`,
);
const noRevClone = structuredClone(noRev);
const [tCloneNoRev] = time(() => structuredClone(noRevClone));
console.log(
  `structuredClone without reviewsByCard ${tCloneNoRev.toFixed(0)} ms; v8 size without reviews ${mb(serialize(noRev).length)}`,
);

if (process.env.PACK) {
  const { pack, unpack } = await import('./pack-proto.mts');
  const [tPack, packed] = time(() => pack(snap));
  const v8p = serialize(packed);
  console.log(
    `PACKED v8 ${mb(v8p.length)} (gzip ${mb(gzipSync(v8p).length)}); pack ${tPack.toFixed(0)} ms`,
  );
  for (const [k, v] of Object.entries(packed)) {
    const s = serialize(v).length;
    if (s > 50_000) console.log(`  ${k.padEnd(20)} v8 ${mb(s)}`);
  }
  const [tCloneP] = time(() => structuredClone(packed));
  const [tUnpack, round] = time(() => unpack(packed));
  const [tDesP] = time(() => deserializeCollectionState(unpack(packed)));
  const same = JSON.stringify(round) === json;
  console.log(
    `structuredClone packed ${tCloneP.toFixed(0)} ms (was ${tClone.toFixed(0)}), unpack ${tUnpack.toFixed(0)} ms, unpack+deserialize ${tDesP.toFixed(0)} ms (was ${tDes.toFixed(0)}); round-trip identical: ${same}`,
  );
  const clonePlusHydrateBefore = tClone + tDes;
  const clonePlusHydrateAfter = tCloneP + tDesP;
  console.log(
    `read-clone + hydrate: ${clonePlusHydrateBefore.toFixed(0)} ms -> ${clonePlusHydrateAfter.toFixed(0)} ms`,
  );
  const f = await import('./pack-fast.mts');
  const pf = f.packReviewsFast(snap.reviewsByCard);
  const [tClF] = time(() => structuredClone(pf));
  const [tUnF] = time(() => f.unpackReviewsToMap(pf));
  console.log(
    `FAST reviews: v8 ${mb(f.sizeOf(pf))}, clone ${tClF.toFixed(0)} ms, decode into Map + reviewIdToCardId ${tUnF.toFixed(0)} ms`,
  );
  // Baseline same work today: deserialize's review part ~= tDes - tDesNoRev
  console.log(
    `today's review part of deserialize: ${(tDes - tDesNoRev).toFixed(0)} ms; JSON-object clone of reviews: ${(tClone - tCloneNoRev).toFixed(0)} ms`,
  );
}
```

## pack-proto.mts

Prototype of the packed encoding for item 1: reviews, `fieldHlcs` and cards to typed-array columns, lossless, with raw fallbacks for non-canonical records.

```ts
// Prototype of a packed snapshot encoding: lossless round trip to SerializedCollectionState.
// Reviews -> typed-array columns + packed uuids + packed HLCs; fieldHlcs -> prefix groups + HLC dictionary;
// cards -> columns. Anything non-canonical falls back to a raw list.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HLC = /^([0-9a-f]{12})-([0-9a-f]{4})-(.+)$/;
const HEX = '0123456789abcdef';

function uuidInto(s: string, out: Uint8Array, o: number) {
  let j = 0;
  for (let i = 0; i < 36; i++) {
    if (i === 8 || i === 13 || i === 18 || i === 23) continue;
    if (j & 1) out[o + (j >> 1)] |= parseInt(s[i]!, 16);
    else out[o + (j >> 1)] = parseInt(s[i]!, 16) << 4;
    j++;
  }
}
function uuidFrom(b: Uint8Array, o: number): string {
  let s = '';
  for (let i = 0; i < 16; i++) {
    if (i === 4 || i === 6 || i === 8 || i === 10) s += '-';
    const v = b[o + i]!;
    s += HEX[v >> 4]! + HEX[v & 15]!;
  }
  return s;
}

class Dict {
  list: string[] = [];
  idx = new Map<string, number>();
  get(s: string) {
    let i = this.idx.get(s);
    if (i === undefined) {
      i = this.list.length;
      this.list.push(s);
      this.idx.set(s, i);
    }
    return i;
  }
}

/** HLCs: wall ms (Float64), counter (Uint16), device (dict idx). Non-canonical -> raw. */
function packHlcs(hlcs: string[]) {
  const n = hlcs.length;
  const wall = new Float64Array(n);
  const ctr = new Uint16Array(n);
  const dev = new Uint16Array(n);
  const devices = new Dict();
  const raw: Record<number, string> = {};
  hlcs.forEach((h, i) => {
    const m = HLC.exec(h);
    const w = m ? parseInt(m[1]!, 16) : NaN;
    const c = m ? parseInt(m[2]!, 16) : NaN;
    if (
      m &&
      `${w.toString(16).padStart(12, '0')}-${c.toString(16).padStart(4, '0')}-${m[3]}` === h
    ) {
      wall[i] = w;
      ctr[i] = c;
      dev[i] = devices.get(m[3]!);
    } else raw[i] = h;
  });
  return { wall, ctr, dev, devices: devices.list, raw };
}
function unpackHlc(p: ReturnType<typeof packHlcs>, i: number): string {
  const r = p.raw[i];
  if (r !== undefined) return r;
  return `${p.wall[i]!.toString(16).padStart(12, '0')}-${p.ctr[i]!.toString(16).padStart(4, '0')}-${p.devices[p.dev[i]!]}`;
}

const REVIEW_KEYS =
  'review_id,card_id,rating,reviewed_at,tz_offset,duration_ms,answer_mode,fsrs_params_version,resulting_due_at,hlc';
const REVIEW_KEYS_T =
  'review_id,card_id,rating,reviewed_at,tz_offset,duration_ms,answer_mode,typed_answer,fsrs_params_version,resulting_due_at,hlc';

function packReviews(byCard: Record<string, any[]>) {
  const cardIds = Object.keys(byCard);
  const counts = new Uint32Array(cardIds.length);
  const all: any[] = [];
  const rawByCard: Record<number, any[]> = {};
  cardIds.forEach((cid, ci) => {
    const list = byCard[cid]!;
    const ok = list.every((r) => {
      const keys = Object.keys(r).join(',');
      return (
        (keys === REVIEW_KEYS || keys === REVIEW_KEYS_T) &&
        r.card_id === cid &&
        UUID.test(r.review_id) &&
        Number.isInteger(r.reviewed_at) &&
        Number.isInteger(r.resulting_due_at) &&
        Number.isInteger(r.duration_ms) &&
        r.duration_ms >= 0 &&
        r.duration_ms < 2 ** 32 &&
        Number.isInteger(r.tz_offset) &&
        Math.abs(r.tz_offset) < 32768 &&
        Number.isInteger(r.fsrs_params_version) &&
        r.fsrs_params_version >= 0 &&
        r.fsrs_params_version < 65536
      );
    });
    if (!ok) {
      rawByCard[ci] = list;
      return;
    }
    counts[ci] = list.length;
    for (const r of list) all.push(r);
  });
  const n = all.length;
  const ids = new Uint8Array(n * 16);
  const rating = new Uint8Array(n);
  const at = new Float64Array(n);
  const due = new Float64Array(n);
  const tz = new Int16Array(n);
  const dur = new Uint32Array(n);
  const fpv = new Uint16Array(n);
  const mode = new Uint8Array(n);
  const modes = new Dict();
  const typed: Record<number, string> = {};
  all.forEach((r, i) => {
    uuidInto(r.review_id, ids, i * 16);
    rating[i] = r.rating;
    at[i] = r.reviewed_at;
    due[i] = r.resulting_due_at;
    tz[i] = r.tz_offset;
    dur[i] = r.duration_ms;
    fpv[i] = r.fsrs_params_version;
    mode[i] = modes.get(r.answer_mode);
    if ('typed_answer' in r) typed[i] = r.typed_answer;
  });
  return {
    cardIds,
    counts,
    ids,
    rating,
    at,
    due,
    tz,
    dur,
    fpv,
    mode,
    modes: modes.list,
    typed,
    hlc: packHlcs(all.map((r) => r.hlc)),
    rawByCard,
  };
}
function unpackReviews(p: ReturnType<typeof packReviews>) {
  const out: Record<string, any[]> = {};
  let i = 0;
  p.cardIds.forEach((cid, ci) => {
    const raw = p.rawByCard[ci];
    if (raw) {
      out[cid] = raw;
      return;
    }
    const list = new Array(p.counts[ci]);
    for (let k = 0; k < list.length; k++, i++) {
      const t = p.typed[i];
      list[k] =
        t === undefined
          ? {
              review_id: uuidFrom(p.ids, i * 16),
              card_id: cid,
              rating: p.rating[i],
              reviewed_at: p.at[i],
              tz_offset: p.tz[i],
              duration_ms: p.dur[i],
              answer_mode: p.modes[p.mode[i]!],
              fsrs_params_version: p.fpv[i],
              resulting_due_at: p.due[i],
              hlc: unpackHlc(p.hlc, i),
            }
          : {
              review_id: uuidFrom(p.ids, i * 16),
              card_id: cid,
              rating: p.rating[i],
              reviewed_at: p.at[i],
              tz_offset: p.tz[i],
              duration_ms: p.dur[i],
              answer_mode: p.modes[p.mode[i]!],
              typed_answer: t,
              fsrs_params_version: p.fpv[i],
              resulting_due_at: p.due[i],
              hlc: unpackHlc(p.hlc, i),
            };
    }
    out[cid] = list;
  });
  return out;
}

/** fieldHlcs: keys grouped by `<kind>:<id>` prefix (sorted input keeps groups contiguous), HLCs via a dictionary. */
function packFieldHlcs(f: Record<string, string>) {
  const prefixes: string[] = [];
  const groupLen: number[] = [];
  const suffixes = new Dict();
  const suffixIdx: number[] = [];
  const hlcs = new Dict();
  const hlcIdx: number[] = [];
  let last = '';
  for (const [k, v] of Object.entries(f)) {
    const a = k.indexOf(':');
    const b = a < 0 ? -1 : k.indexOf(':', a + 1);
    const prefix = b < 0 ? k : k.slice(0, b);
    const suffix = b < 0 ? '' : k.slice(b + 1);
    if (prefix !== last || prefixes.length === 0) {
      prefixes.push(prefix);
      groupLen.push(0);
      last = prefix;
    }
    groupLen[groupLen.length - 1]!++;
    suffixIdx.push(suffixes.get(b < 0 ? '\u0000' : suffix));
    hlcIdx.push(hlcs.get(v));
  }
  return {
    prefixes,
    groupLen: Uint32Array.from(groupLen),
    suffixes: suffixes.list,
    suffixIdx: Uint32Array.from(suffixIdx),
    hlcDict: packHlcs(hlcs.list),
    hlcIdx: Uint32Array.from(hlcIdx),
  };
}
function unpackFieldHlcs(p: ReturnType<typeof packFieldHlcs>) {
  const dict = p.hlcDict.wall.map((_, i) => i) as unknown as number[];
  const hl: string[] = new Array(p.hlcDict.wall.length);
  for (let i = 0; i < hl.length; i++) hl[i] = unpackHlc(p.hlcDict, i);
  void dict;
  const out: Record<string, string> = {};
  let i = 0;
  p.prefixes.forEach((prefix, g) => {
    for (let k = 0; k < p.groupLen[g]!; k++, i++) {
      const s = p.suffixes[p.suffixIdx[i]!]!;
      out[s === '\u0000' ? prefix : `${prefix}:${s}`] = hl[p.hlcIdx[i]!]!;
    }
  });
  return out;
}

const CARD_KEYS = 'id,note_id,deck_id,layout_id,variant,schedule';
const SCHED = [
  'due',
  'stability',
  'difficulty',
  'scheduled_days',
  'learning_steps',
  'reps',
  'lapses',
  'state',
] as const;
function packCards(cards: any[]) {
  const n = cards.length;
  const ids = new Uint8Array(n * 16);
  const noteIds = new Uint8Array(n * 16);
  const decks = new Dict();
  const layouts = new Dict();
  const deck = new Uint16Array(n);
  const layout = new Uint16Array(n);
  const variant = new Uint16Array(n);
  const sched = new Float64Array(n * 8);
  const lastReview = new Float64Array(n).fill(NaN);
  const lastAt = new Float64Array(n).fill(NaN);
  const lastTz = new Int16Array(n);
  const flags = new Uint8Array(n); // 1 last_review, 2 last_reviewed_at, 4 last_reviewed_tz_offset, 8 empty
  const raw: Record<number, any> = {};
  cards.forEach((c, i) => {
    const keys = Object.keys(c);
    const base = keys.slice(0, 6).join(',');
    const skeys = Object.keys(c.schedule).join(',');
    const tail = keys.slice(6).join(',');
    const okTail = [
      '',
      'last_reviewed_at',
      'last_reviewed_at,last_reviewed_tz_offset',
      'empty',
      'last_reviewed_at,last_reviewed_tz_offset,empty',
    ].includes(tail);
    if (
      base !== CARD_KEYS ||
      !okTail ||
      !UUID.test(c.id) ||
      !UUID.test(c.note_id) ||
      (skeys !== SCHED.join(',') && skeys !== SCHED.join(',') + ',last_review') ||
      !Number.isInteger(c.variant) ||
      c.variant < 0 ||
      c.variant > 65535
    ) {
      raw[i] = c;
      return;
    }
    uuidInto(c.id, ids, i * 16);
    uuidInto(c.note_id, noteIds, i * 16);
    deck[i] = decks.get(c.deck_id);
    layout[i] = layouts.get(c.layout_id);
    variant[i] = c.variant;
    SCHED.forEach((k, j) => (sched[i * 8 + j] = c.schedule[k]));
    let f = 0;
    if ('last_review' in c.schedule) {
      f |= 1;
      lastReview[i] = c.schedule.last_review;
    }
    if ('last_reviewed_at' in c) {
      f |= 2;
      lastAt[i] = c.last_reviewed_at;
    }
    if ('last_reviewed_tz_offset' in c) {
      f |= 4;
      lastTz[i] = c.last_reviewed_tz_offset;
    }
    if ('empty' in c) f |= 8;
    flags[i] = f;
  });
  return {
    n,
    ids,
    noteIds,
    deck,
    decks: decks.list,
    layout,
    layouts: layouts.list,
    variant,
    sched,
    lastReview,
    lastAt,
    lastTz,
    flags,
    raw,
  };
}
function unpackCards(p: ReturnType<typeof packCards>) {
  const out = new Array(p.n);
  for (let i = 0; i < p.n; i++) {
    const r = p.raw[i];
    if (r) {
      out[i] = r;
      continue;
    }
    const o = i * 8;
    const s: any = {
      due: p.sched[o],
      stability: p.sched[o + 1],
      difficulty: p.sched[o + 2],
      scheduled_days: p.sched[o + 3],
      learning_steps: p.sched[o + 4],
      reps: p.sched[o + 5],
      lapses: p.sched[o + 6],
      state: p.sched[o + 7],
    };
    const f = p.flags[i]!;
    if (f & 1) s.last_review = p.lastReview[i];
    const c: any = {
      id: uuidFrom(p.ids, i * 16),
      note_id: uuidFrom(p.noteIds, i * 16),
      deck_id: p.decks[p.deck[i]!],
      layout_id: p.layouts[p.layout[i]!],
      variant: p.variant[i],
      schedule: s,
    };
    if (f & 2) c.last_reviewed_at = p.lastAt[i];
    if (f & 4) c.last_reviewed_tz_offset = p.lastTz[i];
    if (f & 8) c.empty = true;
    out[i] = c;
  }
  return out;
}

export function pack(snap: any) {
  const { reviewsByCard, fieldHlcs, cards, ...rest } = snap;
  return {
    ...rest,
    packedReviews: packReviews(reviewsByCard),
    packedFieldHlcs: packFieldHlcs(fieldHlcs),
    packedCards: packCards(cards),
  };
}
export function unpack(p: any) {
  const { packedReviews, packedFieldHlcs, packedCards, ...rest } = p;
  // Rebuild in the original key order of SerializedCollectionState.
  const out: any = {};
  const cards = unpackCards(packedCards);
  const reviewsByCard = unpackReviews(packedReviews);
  const fieldHlcs = unpackFieldHlcs(packedFieldHlcs);
  for (const k of [
    'formatVersion',
    'totalEvents',
    'watermarks',
    'noteTypes',
    'layouts',
    'decks',
    'notes',
    'deletedDecks',
    'deletedNotes',
  ])
    if (k in rest) out[k] = rest[k];
  out.cards = cards;
  out.reviewsByCard = reviewsByCard;
  for (const k of [
    'undoneReviewIds',
    'deckFsrsParams',
    'pages',
    'courses',
    'media',
    'ttsMediaByKey',
    'ttsMediaByLangKey',
    'preferences',
    'unknownEvents',
  ])
    if (k in rest) out[k] = rest[k];
  out.fieldHlcs = fieldHlcs;
  for (const k of ['noteArchivedState', 'pendingDeckPatches', 'pendingPagePatches'])
    if (k in rest) out[k] = rest[k];
  return out;
}
```

## pack-fast.mts

A faster review-column variant (joined fixed-width strings), used to show that decoding into objects costs about as much as cloning them.

```ts
// Faster review column variant: ids and HLC heads as joined fixed-width strings; decode by slice.
import { serialize } from 'node:v8';
export function packReviewsFast(byCard: Record<string, any[]>) {
  const cardIds = Object.keys(byCard);
  const counts = new Uint32Array(cardIds.length);
  const ids: string[] = [];
  const heads: string[] = [];
  const devs: string[] = [];
  const devIdx = new Map<string, number>();
  const n = Object.values(byCard).reduce((a, l) => a + l.length, 0);
  const num = new Float64Array(n * 2);
  const small = new Int32Array(n * 4); // rating, tz, dur, fpv
  const dev = new Uint16Array(n);
  let i = 0;
  cardIds.forEach((cid, ci) => {
    const list = byCard[cid]!;
    counts[ci] = list.length;
    for (const r of list) {
      ids.push(r.review_id);
      heads.push(r.hlc.slice(0, 18));
      const d = r.hlc.slice(18);
      let di = devIdx.get(d);
      if (di === undefined) {
        di = devs.length;
        devs.push(d);
        devIdx.set(d, di);
      }
      dev[i] = di;
      num[i * 2] = r.reviewed_at;
      num[i * 2 + 1] = r.resulting_due_at;
      small[i * 4] = r.rating;
      small[i * 4 + 1] = r.tz_offset;
      small[i * 4 + 2] = r.duration_ms;
      small[i * 4 + 3] = r.fsrs_params_version;
      i++;
    }
  });
  return { cardIds, counts, ids: ids.join(''), heads: heads.join(''), devs, dev, num, small };
}
export function unpackReviewsToMap(p: ReturnType<typeof packReviewsFast>) {
  const out = new Map<string, any[]>();
  const byId = new Map<string, string>();
  let i = 0;
  for (let ci = 0; ci < p.cardIds.length; ci++) {
    const cid = p.cardIds[ci]!;
    const len = p.counts[ci]!;
    const list = new Array(len);
    for (let k = 0; k < len; k++, i++) {
      const rid = p.ids.slice(i * 36, i * 36 + 36);
      list[k] = {
        review_id: rid,
        card_id: cid,
        rating: p.small[i * 4],
        reviewed_at: p.num[i * 2],
        tz_offset: p.small[i * 4 + 1],
        duration_ms: p.small[i * 4 + 2],
        answer_mode: 'flip',
        fsrs_params_version: p.small[i * 4 + 3],
        resulting_due_at: p.num[i * 2 + 1],
        hlc: p.heads.slice(i * 18, i * 18 + 18) + p.devs[p.dev[i]!],
      };
      byId.set(rid, cid);
    }
    out.set(cid, list);
  }
  return { out, byId };
}
export function sizeOf(x: unknown) {
  return serialize(x).length;
}
```

## rate-path.mts

Per-rating cost (one review applied, the study queue rebuilt), the Library per-deck cost and the 200-event serialize.

```ts
// Per-rating cost on a realistic collection: apply one ReviewRecorded + rebuild the study queue.
const REPO = `${process.cwd().replaceAll('\\', '/')}/packages/core/src`;
const core = await import(`file:///${REPO}/index.ts`);
const { listSuspendedCardIds } = await import(`file:///${REPO}/events/suspension.ts`);
const CARDS = Number(process.argv[2] ?? 20000);
const DECKS = Number(process.env.DECKS ?? 5),
  PER = CARDS / DECKS,
  DAY = 86_400_000,
  T0 = Date.UTC(2026, 0, 1, 10),
  RPC = 5;
const f = core.createEventFactory('dev-a', 0, core.createHlcState('dev-a', T0));
const ev: any[] = [];
const ids: string[] = [];
for (let d = 0; d < DECKS; d++) {
  const deckId = `deck-${d}`;
  ev.push(
    f.create(
      'DeckCreated',
      {
        deck_id: deckId,
        name: `D${d}`,
        note_type_id: core.BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
        language: 'ko',
        created_at: T0,
      },
      T0,
    ),
  );
  for (let i = 0; i < PER; i++) {
    const noteId = core.deriveNoteId(deckId, `n${i}`);
    ids.push(core.deriveCardId(noteId, 'layout:vocab-ko:recognition', 0));
    ev.push(
      f.create(
        'NoteUpserted',
        {
          note_id: noteId,
          deck_id: deckId,
          source_key: `n${i}`,
          fields: { word: `w${i}`, meaning: `m ${i}`, example: `e ${i}` },
          tags: ['t'],
        },
        T0,
      ),
    );
  }
}
// Review 60% of cards over 5 days; leave 40% new.
for (let r = 0; r < RPC; r++) {
  const at = T0 + (r + 1) * DAY;
  ids.forEach((cid, i) => {
    if (i % 5 < 2) return;
    ev.push(
      f.create(
        'ReviewRecorded',
        {
          review_id: core.uuidv7(at + i),
          card_id: cid,
          rating: ((i + r) % 4) + 1,
          reviewed_at: at + i,
          tz_offset: 0,
          duration_ms: 1000,
          answer_mode: 'flip',
          fsrs_params_version: 0,
          resulting_due_at: at,
        },
        at + i,
      ),
    );
  });
}
const state = core.applyEvents(core.createEmptyState(), ev);
const now = T0 + 12 * DAY;
console.log(`${CARDS} cards, fieldHlcs ${state.fieldHlcs.size}`);
const med = (fn: () => void, n = 30) => {
  for (let i = 0; i < 5; i++) fn();
  const t: number[] = [];
  for (let i = 0; i < n; i++) {
    const s = performance.now();
    fn();
    t.push(performance.now() - s);
  }
  t.sort((a, b) => a - b);
  return t[n >> 1]!.toFixed(2);
};
console.log(`listSuspendedCardIds: ${med(() => listSuspendedCardIds(state.fieldHlcs))} ms`);
console.log(
  `buildStudyQueue all decks: ${med(() => core.buildStudyQueue(state, { nowMs: now, tzOffsetMinutes: 0 }))} ms`,
);
console.log(
  `buildStudyQueue one deck: ${med(() => core.buildStudyQueue(state, { nowMs: now, tzOffsetMinutes: 0, deckId: 'deck-0' }))} ms`,
);
const deckIds = [...state.decks.keys()];
console.log(
  `Library: buildStudyQueue per deck x${deckIds.length}: ${med(() => {
    for (const d of deckIds)
      core.buildStudyQueue(state, { nowMs: now, tzOffsetMinutes: 0, deckId: d });
  }, 5)} ms`,
);
let k = 0;
console.log(
  `applyEventsWithDiff(1 review): ${med(() => {
    const cid = ids[(k++ * 7) % ids.length]!;
    core.applyEventsWithDiff(state, [
      f.create(
        'ReviewRecorded',
        {
          review_id: core.uuidv7(now + k),
          card_id: cid,
          rating: 3,
          reviewed_at: now + k,
          tz_offset: 0,
          duration_ms: 900,
          answer_mode: 'flip',
          fsrs_params_version: 0,
          resulting_due_at: now + DAY,
        },
        now + k,
      ),
    ]);
  })} ms`,
);
console.log(
  `serializeCollectionState (every 200 events, main thread): ${med(() => core.serializeCollectionState(state, {}), 5)} ms`,
);
```

## chunk-attr.mjs

Sourcemap byte attribution of the initial JS chunks, scaled to gzip size.

```js
// Attribute generated bytes of a chunk to its sources via the sourcemap; scale to gzip size.
import { readFileSync, readdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
const dir = process.argv[2];
const prefixes = process.argv.slice(3);
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const val = Object.fromEntries([...B64].map((c, i) => [c, i]));
function decodeSeg(s) {
  const out = [];
  let v = 0,
    shift = 0;
  for (const ch of s) {
    const d = val[ch];
    v += (d & 31) << shift;
    if (d & 32) shift += 5;
    else {
      out.push(v & 1 ? -(v >>> 1) : v >>> 1);
      v = 0;
      shift = 0;
    }
  }
  return out;
}
const files = readdirSync(`${dir}/assets`).filter(
  (f) => f.endsWith('.js') && prefixes.some((p) => f.startsWith(p)),
);
const total = new Map();
let gzTotal = 0;
for (const f of files) {
  const code = readFileSync(`${dir}/assets/${f}`, 'utf8');
  const map = JSON.parse(readFileSync(`${dir}/assets/${f}.map`, 'utf8'));
  const gz = gzipSync(code, { level: 9 }).length;
  gzTotal += gz;
  const lines = code.split('\n');
  const bySrc = new Map();
  let src = 0;
  map.mappings.split(';').forEach((line, li) => {
    const text = lines[li] ?? '';
    let col = 0;
    const segs = line ? line.split(',').map(decodeSeg) : [];
    let prevCol = 0,
      prevSrc = -1;
    for (const s of segs) {
      col += s[0];
      if (prevSrc >= 0) bySrc.set(prevSrc, (bySrc.get(prevSrc) ?? 0) + (col - prevCol));
      if (s.length > 1) {
        src += s[1];
        prevSrc = src;
      } else prevSrc = -2;
      prevCol = col;
      if (s.length > 1) {
        /* skip line/col deltas */
      }
    }
    if (prevSrc >= 0) bySrc.set(prevSrc, (bySrc.get(prevSrc) ?? 0) + (text.length - prevCol));
  });
  const raw = code.length;
  console.log(`${f}: raw ${(raw / 1024).toFixed(1)} KB, gz ${(gz / 1024).toFixed(2)} KB`);
  for (const [i, b] of bySrc) {
    const name = (map.sources[i] ?? '?')
      .replace(/^(\.\.\/)+/, '')
      .replace(/.*node_modules\/\.pnpm\/[^/]+\/node_modules\//, 'npm:');
    const e = total.get(name) ?? 0;
    total.set(name, e + (b / raw) * gz);
  }
}
console.log(`total gz ${(gzTotal / 1024).toFixed(2)} KB`);
const rows = [...total].sort((a, b) => b[1] - a[1]);
const top = Number(process.env.TOP ?? 70);
for (const [n, b] of rows.slice(0, top))
  console.log(`${(b / 1024).toFixed(2).padStart(6)} KB  ${n}`);
// grouped by package dir
const grp = new Map();
for (const [n, b] of rows) {
  const g = n.startsWith('npm:')
    ? n
        .split('/')
        .slice(0, n.startsWith('npm:@') ? 2 : 1)
        .join('/')
    : n.split('/').slice(0, 4).join('/');
  grp.set(g, (grp.get(g) ?? 0) + b);
}
console.log('--- grouped');
for (const [n, b] of [...grp].sort((a, b) => b[1] - a[1]).slice(0, 30))
  console.log(`${(b / 1024).toFixed(2).padStart(6)} KB  ${n}`);
```
