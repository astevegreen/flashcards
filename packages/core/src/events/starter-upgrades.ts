import { compareHlc } from '../hlc.ts';
import type { Note } from '../model/types.ts';
import { comparePackageVersions } from '../sources/package-version.ts';
import type { CollectionState } from './replay.ts';
import type { UnknownEvent } from './types.ts';

/**
 * `StarterNoteUpgraded`: the starter-deck upgrade's field writes (`starters/upgrade.ts`), ordered
 * so that a user's edit of a field always wins over the upgrade of that field.
 *
 * The upgrade replaces text an older starter release generated. It writes, per field, the new
 * value and `base_hlc`: the HLC of the field register (`note:<id>:field:<name>`) it saw holding
 * the old text. It never writes that register. The field shows the upgrade's value while the
 * register is no newer than `base_hlc`, that is while no `NoteUpserted` the upgrading device had
 * not seen has written the field. So:
 *
 * - an edit the upgrading device had not seen (made offline on another device, with any HLC)
 *   is newer than `base_hlc` (HLCs grow along causality), and wins in every delivery order;
 * - an edit made after the upgrade synced is newer too, and wins;
 * - the seed's own write, even when it arrives after the upgrade, is not, so the upgrade shows;
 * - a seed is never an edit, even when it is newer than `base_hlc`:
 *   - a register stamped at `STARTER_SEED_EPOCH_MS` (any build's seed on a device with no
 *     earlier events: two devices that seed a deck before syncing differ only by node id);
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
 * Known gap: the field registers themselves are plain last-writer-wins, and a seed is ordered
 * against an edit by HLC alone (the marker orders a seed only against upgrades). So an edit not
 * yet synced can lose to another device's seed of the same deck stamped at a later clock (a
 * device with earlier events seeds at its own clock, not the epoch): that field shows the seed's
 * text, and the edit stays in the log. Whether a seed should ever beat an edit is the owner's
 * call (`docs/follow-ups.md`); the order is left as it is until then.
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

interface FieldUpgrade {
  id: string;
  hlc: string;
  release: string;
  value: string;
  base: string;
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
  /** noteId -> field -> upgrades. */
  byNote: Map<string, Map<string, FieldUpgrade[]>>;
  seeds: SeedRange[];
}

const indexes = new WeakMap<CollectionState, UpgradeIndex>();

/** Reads one event's field upgrades defensively (any build, or a hand-edited log, wrote it). */
function readUpgrade(ev: UnknownEvent): { noteId: string; fields: [string, FieldUpgrade][] } {
  const p = ev.payload as { note_id?: unknown; fields?: unknown; package_version?: unknown } | null;
  const fields: [string, FieldUpgrade][] = [];
  if (typeof p !== 'object' || p === null || typeof p.note_id !== 'string') {
    return { noteId: '', fields };
  }
  if (typeof p.fields !== 'object' || p.fields === null || typeof ev.hlc !== 'string') {
    return { noteId: p.note_id, fields };
  }
  const release =
    typeof p.package_version === 'string' ? p.package_version : UNVERSIONED_UPGRADE_RELEASE;
  for (const [field, raw] of Object.entries(p.fields as Record<string, unknown>)) {
    const f = raw as { value?: unknown; base_hlc?: unknown } | null;
    if (typeof f !== 'object' || f === null) continue;
    if (typeof f.value !== 'string' || typeof f.base_hlc !== 'string') continue;
    fields.push([field, { id: ev.id, hlc: ev.hlc, release, value: f.value, base: f.base_hlc }]);
  }
  return { noteId: p.note_id, fields };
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
  const { noteId, fields } = readUpgrade(ev);
  if (fields.length === 0) return;
  let byField = index.byNote.get(noteId);
  if (!byField) {
    byField = new Map();
    index.byNote.set(noteId, byField);
  }
  for (const [field, upgrade] of fields) {
    const list = byField.get(field);
    if (list) list.push(upgrade);
    else byField.set(field, [upgrade]);
  }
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

/** Whether `upgrade` shows over the field register `register` (see the module doc). */
function upgradeApplies(
  index: UpgradeIndex,
  register: string | undefined,
  upgrade: FieldUpgrade,
): boolean {
  if (register === undefined || compareHlc(register, upgrade.base) <= 0) return true;
  if (register.startsWith(SEED_WALL)) return true;
  const seeded = markedSeedRelease(index, register);
  return seeded !== undefined && comparePackageVersions(seeded, upgrade.release) < 0;
}

/**
 * Whether the field register `register` holds a starter seed's write (stamped at the seed epoch,
 * or covered by a seed marker) rather than an edit. A seed from a build without markers on a
 * device with earlier events reads as an edit.
 */
export function isStarterSeedRegister(state: CollectionState, register: string): boolean {
  return (
    register.startsWith(SEED_WALL) || markedSeedRelease(upgradeIndex(state), register) !== undefined
  );
}

/** `a` is ordered after `b` by `(release, hlc, id)`. */
function isLater(a: FieldUpgrade, b: FieldUpgrade): boolean {
  const release = comparePackageVersions(a.release, b.release);
  if (release !== 0) return release > 0;
  const cmp = compareHlc(a.hlc, b.hlc);
  return cmp > 0 || (cmp === 0 && a.id > b.id);
}

/**
 * Sets every upgraded field of `note` to the upgrade value that currently wins (see the module
 * doc); fields with no applicable upgrade keep the register's value. Returns true when a field
 * changed. Safe after any event: it depends only on the registers and the retained events.
 */
export function applyStarterNoteUpgrades(state: CollectionState, note: Note): boolean {
  const index = upgradeIndex(state);
  const byField = index.byNote.get(note.id);
  if (!byField) return false;
  let changed = false;
  for (const [field, upgrades] of byField) {
    const register = state.fieldHlcs.get(noteFieldRegisterKey(note.id, field));
    let winner: FieldUpgrade | undefined;
    for (const upgrade of upgrades) {
      if (!upgradeApplies(index, register, upgrade)) continue;
      if (winner === undefined || isLater(upgrade, winner)) winner = upgrade;
    }
    if (winner !== undefined && note.fields[field] !== winner.value) {
      note.fields[field] = winner.value;
      changed = true;
    }
  }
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
