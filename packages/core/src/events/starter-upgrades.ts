import { compareHlc } from '../hlc.ts';
import type { Note } from '../model/types.ts';
import { comparePackageVersions } from '../sources/package-version.ts';
import type { CollectionState } from './replay.ts';
import { canonicalizeNoteTags } from './tag-adds.ts';
import type { UnknownEvent } from './types.ts';

/**
 * `StarterNoteUpgraded`: the starter-deck upgrade's field writes (`starters/upgrade.ts`), ordered
 * so that a user's edit of a field always wins over the upgrade of that field.
 *
 * The upgrade replaces text an older starter release generated. It writes, per field, the new
 * value and `base_hlc`: the HLC of the field register (`note:<id>:field:<name>`) it saw holding
 * the old text. It never writes that register. The field shows the upgrade's value while the
 * register holds `base_hlc` (or, for a seed, anything older), that is while no `NoteUpserted` the
 * upgrading device had not seen has written the field. So:
 *
 * - an edit the upgrading device had not seen (made offline on another device, with any HLC)
 *   wins in every delivery order: it is newer than `base_hlc` (HLCs grow along causality), or
 *   older than a seed's `base_hlc` and so hidden from that device behind a seed it beats (below);
 * - an edit made after the upgrade synced is newer too, and wins;
 * - the seed's own write, even when it arrives after the upgrade, is not, so the upgrade shows;
 * - a seed is never an edit, even when it is newer than `base_hlc`:
 *   - a register stamped at `STARTER_SEED_EPOCH_MS` (any build's seed on a device with no
 *     earlier events: two devices that seed a deck before syncing differ only by node id);
 *   - a register holding a `starter_seed` write, ordered against the upgrade like any seed;
 *   - a register a seed marker (`StarterDeckSeeded`) covers, whatever the device clock was,
 *     when the marker's release is older than the upgrade's. A seed of the upgrade's release or
 *     newer wins as LWW, as before: its text is at least as new.
 *
 * A marker only ever makes an upgrade show, never hides one that showed (a register at the epoch
 * shows the upgrade with or without a marker), because the register's own value is gone once an
 * upgrade showed over it, and a marker can arrive after its seed. So a fresh device's seed of a
 * newer release than an upgrade (a future release) can show the older upgrade's text until a
 * device at the newer release checks the deck again (`starters/upgrade.ts`).
 *
 * A user's edit always wins over a starter seed, whatever the clocks (the owner's call, 30 Nov
 * 2026). The field register (`note:<id>:field:<name>`) holds the newest edit when there is one,
 * else the newest seed: a seed write is a `NoteUpserted` marked `starter_seed`, or one stamped at
 * `STARTER_SEED_EPOCH_MS` (any HLC past the epoch is newer, so those already lost to every
 * edit). `note:<id>:seedfield:<name>` is an LWW register of the newest marked seed write off the
 * epoch, so the field register holds a seed exactly when it equals that register (or is at the
 * epoch). Both are plain registers over the set of writes, so any delivery order, duplicate,
 * snapshot or worker patch gives the same answer. Snapshots carry the seed register from format 4
 * (`snapshot-format.ts`); an older one with an off-epoch field register is replayed from the log
 * once. So an edit not yet synced wins over another device's later seed (a device with earlier
 * events seeds at its own clock, not the epoch). A note's tags and its deck follow the same order,
 * with a seed register each (`seedtags`, `seeddeck`).
 *
 * An upgrade may also carry the note's tags (`tags`, since 1.5.0), ordered against the tags
 * register (`note:<id>:tags`) by the same rules, so a user's tag edit always wins over it. The
 * tags added with `NoteTagsAdded` then go on top, as they do on the register (`tag-adds.ts`).
 *
 * Seeds written before `starter_seed` (and off the epoch) still read as edits for this order:
 * their marker cannot stand in, as it may arrive after an edit has already been ordered against
 * the seed, and the result would then depend on the delivery order. An older build orders the
 * marked writes by HLC alone, as before.
 *
 * When several upgrades apply to a field, the one with the greatest `(release, hlc, id)` shows.
 * Every input is an event in the log and the register is LWW, so any delivery order, duplicate
 * or chunking gives the same fields.
 *
 * Log-retained like `StarterDeckUpgraded`: the events stay in `unknownEvents` (absent from
 * `isKnownEventType`), so the snapshot and sync formats are unchanged, and an older build keeps
 * them verbatim (it shows the old text until it updates; hydration then re-applies them). An
 * older build ignores `StarterDeckSeeded` and the new optional fields, so it orders by the
 * registers alone, as before (a field may keep an older release's text there), and loses no data.
 */
export const STARTER_NOTE_UPGRADED = 'StarterNoteUpgraded';

/** The seed marker (`StarterDeckSeededPayload`). */
export const STARTER_DECK_SEEDED = 'StarterDeckSeeded';

/** The release of a `StarterNoteUpgraded` written before it recorded one: all targeted 1.2.0. */
const UNVERSIONED_UPGRADE_RELEASE = '1.2.0';

/**
 * Fixed seed time for starter-deck events (like the sample decks): re-seeding the same deck on
 * another device produces the same timestamps, so it never overwrites a user's later edits (LWW).
 * `starters/index.ts` re-exports it; it lives here so replay loads no starter catalog.
 */
export const STARTER_SEED_EPOCH_MS = Date.UTC(2025, 0, 1, 0, 0, 0);

/** The wall-time prefix of an HLC stamped at `STARTER_SEED_EPOCH_MS` (see `formatHlc`). */
const SEED_WALL = `${STARTER_SEED_EPOCH_MS.toString(16).padStart(12, '0')}-`;

/** `<12-hex wall>-<4-hex counter>-`: what precedes the node id in an HLC (see `formatHlc`). */
const HLC_NODE_OFFSET = 18;

/** The register a `NoteUpserted` writes for one note field (see `applyNoteUpserted`). */
export function noteFieldRegisterKey(noteId: string, field: string): string {
  return `note:${noteId}:field:${field}`;
}

/** The register of the newest `starter_seed` write of one note field off the epoch. */
export function noteFieldSeedRegisterKey(noteId: string, field: string): string {
  return `note:${noteId}:seedfield:${field}`;
}

/** The register a `NoteUpserted` writes for a note's tags. */
export function noteTagsRegisterKey(noteId: string): string {
  return `note:${noteId}:tags`;
}

/** The register of the newest `starter_seed` write of a note's tags off the epoch. */
export function noteTagsSeedRegisterKey(noteId: string): string {
  return `note:${noteId}:seedtags`;
}

/** The register of the newest `starter_seed` write of a note's deck off the epoch. */
export function noteDeckSeedRegisterKey(noteId: string): string {
  return `note:${noteId}:seeddeck`;
}

/** Whether a `NoteUpserted` stamped `hlc` writes its fields as a starter seed (module doc). */
export function isStarterSeedWrite(payload: { starter_seed?: unknown }, hlc: string): boolean {
  return payload.starter_seed === true || hlc.startsWith(SEED_WALL);
}

/** Whether a write stamped `hlc` is at the seed epoch (its seed register is not needed). */
export function isAtStarterSeedEpoch(hlc: string): boolean {
  return hlc.startsWith(SEED_WALL);
}

/** Whether `register` is at the seed epoch or equals the seed register `seedKey`. */
export function registerHoldsSeed(
  state: CollectionState,
  seedKey: string,
  register: string,
): boolean {
  return register.startsWith(SEED_WALL) || state.fieldHlcs.get(seedKey) === register;
}

interface Upgrade<T> {
  id: string;
  hlc: string;
  release: string;
  value: T;
  base: string;
}

/** One note's upgrades. */
interface NoteUpgrades {
  fields: Map<string, Upgrade<string>[]>;
  tags: Upgrade<string[]>[];
}

/** The HLC range one device stamped a seed in: `[from, to)` on node `node`. */
interface SeedRange {
  node: string;
  from: string;
  to: string;
  release: string;
}

interface UpgradeIndex {
  /** The `unknownEvents` array indexed so far (hydration replaces it). */
  events: readonly UnknownEvent[];
  scanned: number;
  byNote: Map<string, NoteUpgrades>;
  seeds: SeedRange[];
}

const indexes = new WeakMap<CollectionState, UpgradeIndex>();

const isString = (value: unknown): value is string => typeof value === 'string';
const isStringList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(isString);

/**
 * Reads one event's field and tag upgrades defensively (any build, or a hand-edited log, wrote
 * it), or undefined when it holds none.
 */
function readUpgrade(ev: UnknownEvent):
  | {
      noteId: string;
      fields: [string, Upgrade<string>][];
      tags: Upgrade<string[]> | undefined;
    }
  | undefined {
  const p = ev.payload as {
    note_id?: unknown;
    fields?: unknown;
    tags?: unknown;
    package_version?: unknown;
  } | null;
  if (typeof p !== 'object' || p === null || typeof p.note_id !== 'string') return undefined;
  if (typeof ev.hlc !== 'string') return undefined;
  const release =
    typeof p.package_version === 'string' ? p.package_version : UNVERSIONED_UPGRADE_RELEASE;
  const read = <T>(raw: unknown, isValue: (value: unknown) => value is T) => {
    const u = raw as { value?: unknown; base_hlc?: unknown } | null | undefined;
    if (typeof u !== 'object' || u === null) return undefined;
    if (!isValue(u.value) || typeof u.base_hlc !== 'string') return undefined;
    return { id: ev.id, hlc: ev.hlc, release, value: u.value, base: u.base_hlc };
  };
  const fields: [string, Upgrade<string>][] = [];
  if (typeof p.fields === 'object' && p.fields !== null) {
    for (const [field, raw] of Object.entries(p.fields)) {
      const upgrade = read(raw, isString);
      if (upgrade) fields.push([field, upgrade]);
    }
  }
  const tags = read(p.tags, isStringList);
  if (fields.length === 0 && tags === undefined) return undefined;
  return { noteId: p.note_id, fields, tags };
}

/** Reads a seed marker defensively, or undefined for a malformed one. */
function readSeedRange(ev: UnknownEvent): SeedRange | undefined {
  const p = ev.payload as { package_version?: unknown; from_hlc?: unknown } | null;
  if (typeof p !== 'object' || p === null || typeof ev.hlc !== 'string') return undefined;
  if (typeof p.package_version !== 'string' || typeof p.from_hlc !== 'string') return undefined;
  const node = ev.hlc.slice(HLC_NODE_OFFSET);
  if (node === '' || p.from_hlc.slice(HLC_NODE_OFFSET) !== node) return undefined;
  return { node, from: p.from_hlc, to: ev.hlc, release: p.package_version };
}

function indexUpgrade(index: UpgradeIndex, ev: UnknownEvent): void {
  const read = readUpgrade(ev);
  if (!read) return;
  let note = index.byNote.get(read.noteId);
  if (!note) {
    note = { fields: new Map(), tags: [] };
    index.byNote.set(read.noteId, note);
  }
  for (const [field, upgrade] of read.fields) {
    const list = note.fields.get(field);
    if (list) list.push(upgrade);
    else note.fields.set(field, [upgrade]);
  }
  if (read.tags) note.tags.push(read.tags);
}

/** The upgrade index of `state`, brought up to date with `state.unknownEvents`. */
function upgradeIndex(state: CollectionState): UpgradeIndex {
  let index = indexes.get(state);
  const events = state.unknownEvents;
  if (index?.events !== events || index.scanned > events.length) {
    index = { events, scanned: 0, byNote: new Map(), seeds: [] };
    indexes.set(state, index);
  }
  for (; index.scanned < events.length; index.scanned += 1) {
    const ev = events[index.scanned];
    if (ev?.type === STARTER_NOTE_UPGRADED) {
      indexUpgrade(index, ev);
    } else if (ev?.type === STARTER_DECK_SEEDED) {
      const range = readSeedRange(ev);
      if (range) index.seeds.push(range);
    }
  }
  return index;
}

/** The release of the seed marker covering `register`, if one does. */
function markedSeedRelease(index: UpgradeIndex, register: string): string | undefined {
  const node = register.slice(HLC_NODE_OFFSET);
  let release: string | undefined;
  for (const seed of index.seeds) {
    if (seed.node !== node) continue;
    if (compareHlc(register, seed.from) < 0 || compareHlc(register, seed.to) >= 0) continue;
    // Two markers never cover one HLC; should a hand-edited log hold them, take the older.
    if (release === undefined || comparePackageVersions(seed.release, release) < 0) {
      release = seed.release;
    }
  }
  return release;
}

/**
 * Whether `upgrade` shows over the register `register` (see the module doc); `seed` is
 * whether the register holds a `starter_seed` write.
 */
function upgradeApplies(
  index: UpgradeIndex,
  register: string | undefined,
  seed: boolean,
  upgrade: Pick<Upgrade<unknown>, 'base' | 'release'>,
): boolean {
  if (register === undefined) return true;
  const cmp = compareHlc(register, upgrade.base);
  if (cmp === 0 || register.startsWith(SEED_WALL)) return true;
  const marked = markedSeedRelease(index, register);
  // An edit shows unless the upgrade saw it. One older than `base_hlc` was hidden from the
  // upgrading device behind a seed it beats (with plain LWW registers it could not be older).
  if (!seed && marked === undefined) return false;
  if (cmp < 0) return true;
  return marked !== undefined && comparePackageVersions(marked, upgrade.release) < 0;
}

/**
 * Whether the field register of `noteId`'s `field` holds a starter seed's write (marked
 * `starter_seed`, stamped at the seed epoch, or covered by a seed marker) rather than an edit. A
 * seed from a build without markers on a device with earlier events reads as an edit.
 */
export function isStarterSeedRegister(
  state: CollectionState,
  noteId: string,
  field: string,
): boolean {
  return holdsStarterSeed(
    state,
    noteFieldRegisterKey(noteId, field),
    noteFieldSeedRegisterKey(noteId, field),
  );
}

/** `isStarterSeedRegister` for the note's tags. */
export function isStarterSeedTagsRegister(state: CollectionState, noteId: string): boolean {
  return holdsStarterSeed(state, noteTagsRegisterKey(noteId), noteTagsSeedRegisterKey(noteId));
}

function holdsStarterSeed(state: CollectionState, key: string, seedKey: string): boolean {
  const register = state.fieldHlcs.get(key);
  if (register === undefined) return false;
  return (
    registerHoldsSeed(state, seedKey, register) ||
    markedSeedRelease(upgradeIndex(state), register) !== undefined
  );
}

/** `a` is ordered after `b` by `(release, hlc, id)`. */
function isLater(a: Upgrade<unknown>, b: Upgrade<unknown>): boolean {
  const release = comparePackageVersions(a.release, b.release);
  if (release !== 0) return release > 0;
  const cmp = compareHlc(a.hlc, b.hlc);
  return cmp > 0 || (cmp === 0 && a.id > b.id);
}

/** The upgrade that shows over the register `key` (its seed register is `seedKey`), if any. */
function winningUpgrade<T>(
  state: CollectionState,
  index: UpgradeIndex,
  key: string,
  seedKey: string,
  upgrades: readonly Upgrade<T>[],
): Upgrade<T> | undefined {
  const register = state.fieldHlcs.get(key);
  const seed = register !== undefined && registerHoldsSeed(state, seedKey, register);
  let winner: Upgrade<T> | undefined;
  for (const upgrade of upgrades) {
    if (!upgradeApplies(index, register, seed, upgrade)) continue;
    if (winner === undefined || isLater(upgrade, winner)) winner = upgrade;
  }
  return winner;
}

/** Sets the note's tags to `value` with the added tags on top; true when they changed. */
function setUpgradedTags(state: CollectionState, note: Note, value: readonly string[]): boolean {
  const before = note.tags;
  note.tags = [...value];
  canonicalizeNoteTags(state, note);
  return note.tags.length !== before.length || note.tags.some((tag, i) => tag !== before[i]);
}

/**
 * Sets every upgraded field of `note`, and its tags, to the upgrade value that currently wins (see
 * the module doc); one with no applicable upgrade keeps the register's value. Returns true when
 * something changed. Safe after any event: it depends only on the registers and the retained
 * events. After a write of the tags register, call it once `note.tags` holds the written tags.
 */
export function applyStarterNoteUpgrades(state: CollectionState, note: Note): boolean {
  const index = upgradeIndex(state);
  const upgraded = index.byNote.get(note.id);
  if (!upgraded) return false;
  let changed = false;
  for (const [field, upgrades] of upgraded.fields) {
    const winner = winningUpgrade(
      state,
      index,
      noteFieldRegisterKey(note.id, field),
      noteFieldSeedRegisterKey(note.id, field),
      upgrades,
    );
    if (winner !== undefined && note.fields[field] !== winner.value) {
      note.fields[field] = winner.value;
      changed = true;
    }
  }
  const tags = winningUpgrade(
    state,
    index,
    noteTagsRegisterKey(note.id),
    noteTagsSeedRegisterKey(note.id),
    upgraded.tags,
  );
  if (tags !== undefined && setUpgradedTags(state, note, tags.value)) changed = true;
  return changed;
}

/** The note a retained `StarterNoteUpgraded` names, or undefined for any other event. */
export function starterUpgradeNoteId(ev: UnknownEvent): string | undefined {
  if (ev.type !== STARTER_NOTE_UPGRADED) return undefined;
  const noteId = (ev.payload as { note_id?: unknown } | null)?.note_id;
  return typeof noteId === 'string' ? noteId : undefined;
}

/** Note ids with at least one retained upgrade (snapshot hydration re-applies them). */
export function starterUpgradedNoteIds(state: CollectionState): Iterable<string> {
  return upgradeIndex(state).byNote.keys();
}
