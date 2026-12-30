import { getDeckDescription } from '../decks/description.ts';
import type { CollectionState, EventFactory } from '../events/replay.ts';
import { compareCodeUnits } from '../compare.ts';
import type {
  DeckDescriptionChangedPayload,
  KnownEvent,
  StarterDeckSeededPayload,
  StarterDeckUpgradedPayload,
  StarterFieldUpgrade,
  StarterNoteUpgradedPayload,
  StarterTagsUpgrade,
  StudySetSavedPayload,
} from '../events/types.ts';
import { parseMediaHashUri } from '../audio/tts.ts';
import {
  isStarterSeedRegister,
  isStarterSeedTagsRegister,
  noteFieldRegisterKey,
  noteTagsRegisterKey,
} from '../events/starter-upgrades.ts';
import { deriveNoteId } from '../ids.ts';
import type { MediaEntry, Note } from '../model/types.ts';
import { comparePackageVersions, shouldUpgradePackage } from '../sources/package-version.ts';
import { listStudySets } from '../study/custom-study.ts';
import type { CardFilter } from '../study/filter.ts';
import { normalizeCardFilter } from '../study/filter-normalize.ts';
import { normalizeTagList, tagKey } from '../tags/index.ts';
import { STARTER_DECKS, starterDeckId, starterMediaEntry } from './index.ts';
import { STARTER_PACKAGE_ID_PREFIX } from './marker.ts';
import type {
  StarterDeckContent,
  StarterDeckInfo,
  StarterLegacyGlosses,
  StarterLegacyTags,
  StarterNote,
} from './types.ts';

/**
 * The starter-deck upgrade step. Seeding happens once, at onboarding, so a deck seeded from an
 * older starter release keeps that release's generated text: the 1.0.0 glosses (reworded in
 * 1.1.0) and, before 1.2.0, a licence credit in every note's Notes field (credits are deck-level
 * since 1.2.0). This step brings such a deck up to the current release without touching anything
 * the user changed:
 *
 * - A field changes only while it still exactly equals a value an older release generated for
 *   that note (`retiredStarterValues`); an edited field stays as it is.
 * - Each note's new text is one `StarterNoteUpgraded` with only the changed fields, each with
 *   the HLC of the field register that held the old text. It never writes a note's deck, source
 *   key or field registers, so it never moves back a note another device moved, and replay shows
 *   it only while no edit the upgrading device had not seen wrote the field: a user's edit, made
 *   offline on another device before the upgrade synced, always wins (`events/starter-upgrades.ts`).
 * - A note's tags change only while it still has every tag the older release gave it: those are
 *   swapped for the new ones, and any the user added stay. A note whose tags the user cut down
 *   keeps them as they are. A saved Study Set that names an old tag gets the new one
 *   (`planStudySetTags`).
 * - It runs once per release: the deck's release is the newer of its
 *   `DeckCreated.source.package_version` and any `StarterDeckUpgraded` (`starterDeckVersion`),
 *   compared with the catalog's (`shouldUpgradePackage`). The upgrade ends with a
 *   `StarterDeckUpgraded`, a log-retained event that writes no register (a `SourceLinked` would
 *   rewrite the deck's source and could undo another device's unlink). A relaunch, or another
 *   device once it has synced, sees the new release and does nothing. Two devices that upgrade
 *   before syncing write the same values, so they converge.
 * - It also writes the fields that already show the current release's text (a deck seeded from
 *   1.1.0 has 1.0.0's glosses replaced already), so that another device's seed of an older
 *   release, synced later, cannot leave its text there (replay never lets a seed hide an
 *   upgrade of a newer release, `events/starter-upgrades.ts`).
 * - A deck already at the catalog's release is checked again when the log holds a release record
 *   (a seed marker or a `StarterDeckUpgraded`) of an older release that no upgrade had seen: a
 *   device that seeded an older release before syncing with this one. Only fields whose register
 *   is a seed (`isStarterSeedRegister`) still at an older release's text change then, never an
 *   edit back to that text, and the `StarterDeckUpgraded` lists what it saw.
 *
 * The older texts are rebuilt from the current deck data: the credit formats of 1.0.0 and 1.1.0
 * (`content/starters/README.md`) from `meaningSource`/`meaningEdited`, and the 1.0.0 glosses from
 * the generated `legacy-glosses.ts` table (loaded on demand, like the deck content). The tags up to
 * 1.4.0 are in the generated `legacy-tags.ts`.
 *
 * The rebuilt values are only right against the release they are written for
 * (`STARTER_UPGRADE_TARGET`). A catalog at any other release gets no upgrade at all, rather than a
 * deck stamped as current while it still shows text this step cannot recognise. To ship the next
 * release: add the outgoing one to `LegacyStarterVersion` with a way to rebuild its values (a
 * formula over the new deck data, or a table the build writes before the data changes, as
 * `legacy-glosses.ts` does for 1.0.0), then set `STARTER_UPGRADE_TARGET` to the new release.
 * `starter-upgrade.test.ts` fails until the target matches the catalog.
 */

export { STARTER_PACKAGE_ID_PREFIX };

/** The starter release the rebuilt values below are written against (see the module comment). */
export const STARTER_UPGRADE_TARGET = '1.5.0';

/** Starter releases whose generated text the upgrade recognises (each rebuilt below). */
export type LegacyStarterVersion = '1.0.0' | '1.1.0' | '1.2.0' | '1.3.0' | '1.4.0';
const LEGACY_VERSIONS: readonly LegacyStarterVersion[] = [
  '1.0.0',
  '1.1.0',
  '1.2.0',
  '1.3.0',
  '1.4.0',
];

/**
 * Notes whose gloss override first shipped in 1.4.0 (`content/starters/gloss-overrides.json`), by
 * deck slug. Every older release showed the upstream gloss for them, which the generated
 * `legacy-glosses.ts` table holds for each reworded note.
 */
const REWORDED_IN_1_4_0: Readonly<Record<string, ReadonlySet<string>>> = {
  'starter-zh-common': new Set([
    'unihan:U+662F',
    'unihan:U+53BB',
    'unihan:U+4EEC',
    'unihan:U+81EA',
    'unihan:U+9762',
    'unihan:U+529B',
    'unihan:U+8D70',
  ]),
};

/**
 * Fields no release before 1.3.0 wrote: the photos (`image`) on a few Korean notes. The upgrade
 * fills one only while no event ever wrote that field of the note (`planStarterNoteUpgrade`), so
 * an image the user set, or cleared, always stays.
 */
const FIELDS_ADDED_IN_1_3_0: ReadonlySet<string> = new Set(['image']);

/** Whether the note's meaning was reworded in 1.4.0 (older releases show the upstream gloss). */
export function isRewordedIn1_4_0(slug: string, key: string): boolean {
  return REWORDED_IN_1_4_0[slug]?.has(key) === true;
}

/** The per-note credit an older release put in Notes, by deck slug. */
const LEGACY_CREDITS: Readonly<
  Record<string, (note: StarterNote, credited: { edited: boolean }) => string>
> = {
  'starter-ko-core': (note, { edited }) =>
    `Word list: NIKL 한국어 학습용 어휘 목록 (2003), KOGL Type 1. English: ${note.meaningSource} (CC0)${edited ? ', edited by this app' : ''}.`,
  'starter-zh-common': (note, { edited }) => {
    const also = note.fields['notes'] ?? '';
    const prefix = also === '' ? '' : `${also} `;
    return `${prefix}Source: Unicode Unihan 17.0.0 (kHanyuPinlu, kMandarin, kDefinition), Unicode License v3${edited ? '; meaning edited by this app' : ''}.`;
  },
};

/**
 * The fields an older starter release seeded `note` with, rebuilt from the current release's
 * note, or undefined for a deck that release did not have. 1.0.0 had no gloss overrides (every
 * meaning was the upstream gloss, and no credit said "edited"); 1.1.0 had today's meanings; both
 * put the credit in Notes (after the Mandarin "Also read: …"). 1.2.0 had today's fields but no
 * photos, and none of them had the fields 1.3.0 added. 1.3.0 had today's fields too. Every
 * release before 1.4.0 showed the upstream gloss on the notes in `REWORDED_IN_1_4_0`; 1.4.0 had all
 * of today's fields (only its tags differed).
 */
export function legacyStarterFields(
  slug: string,
  note: StarterNote,
  legacyGlosses: StarterLegacyGlosses,
  version: LegacyStarterVersion,
): Record<string, string> | undefined {
  const credit = LEGACY_CREDITS[slug];
  if (credit === undefined) return undefined;
  if (version === '1.4.0') return { ...note.fields };
  const reworded = isRewordedIn1_4_0(slug, note.key);
  const edited = note.meaningEdited === true && !reworded;
  const hasPhotos = version === '1.3.0';
  const fields = Object.fromEntries(
    Object.entries(note.fields).filter(([field]) => hasPhotos || !FIELDS_ADDED_IN_1_3_0.has(field)),
  );
  if (reworded) {
    const gloss = legacyGlosses[slug]?.[note.key];
    if (gloss === undefined) return undefined;
    fields['meaning'] = gloss;
  }
  if (version === '1.2.0' || version === '1.3.0') return fields;
  if (version === '1.0.0') {
    if (edited) {
      const gloss = legacyGlosses[slug]?.[note.key];
      if (gloss === undefined) return undefined;
      fields['meaning'] = gloss;
    }
    fields['notes'] = credit(note, { edited: false });
  } else {
    fields['notes'] = credit(note, { edited });
  }
  return fields;
}

/**
 * Per field, the values older releases generated for this note that differ from today's: the
 * values the upgrade may replace. Anything else in the field is the user's and is kept.
 */
export function retiredStarterValues(
  slug: string,
  note: StarterNote,
  legacyGlosses: StarterLegacyGlosses,
): Map<string, Set<string>> {
  const retired = new Map<string, Set<string>>();
  for (const version of LEGACY_VERSIONS) {
    const old = legacyStarterFields(slug, note, legacyGlosses, version);
    if (old === undefined) continue;
    for (const [field, value] of Object.entries(old)) {
      if (value === note.fields[field]) continue;
      const set = retired.get(field) ?? new Set<string>();
      set.add(value);
      retired.set(field, set);
    }
  }
  return retired;
}

/**
 * The release a starter deck's text is at: the newer of the release it was seeded from and every
 * release a `StarterDeckUpgraded` recorded. Undefined for a deck that is not that starter deck.
 */
export function starterDeckVersion(
  state: CollectionState,
  info: StarterDeckInfo,
): string | undefined {
  const deckId = starterDeckId(info.slug);
  const source = state.decks.get(deckId)?.source;
  if (source?.package_id !== `${STARTER_PACKAGE_ID_PREFIX}${info.slug}`) return undefined;
  let version = source.package_version ?? '0';
  for (const ev of state.unknownEvents) {
    if (ev.type !== 'StarterDeckUpgraded') continue;
    const p = ev.payload as Partial<StarterDeckUpgradedPayload> | null;
    if (p?.deck_id !== deckId || typeof p.package_version !== 'string') continue;
    if (comparePackageVersions(p.package_version, version) > 0) version = p.package_version;
  }
  return version;
}

/** A deck's release records: its seed markers and `StarterDeckUpgraded` events. */
interface ReleaseRecords {
  /** Ids and releases of every record. */
  records: { id: string; release: string }[];
  /** Ids some `StarterDeckUpgraded` listed as seen, with the release it upgraded to. */
  seenBy: Map<string, string[]>;
}

function releaseRecords(state: CollectionState, deckId: string): ReleaseRecords {
  const records: { id: string; release: string }[] = [];
  const seenBy = new Map<string, string[]>();
  for (const ev of state.unknownEvents) {
    if (ev.type !== 'StarterDeckUpgraded' && ev.type !== 'StarterDeckSeeded') continue;
    const p = ev.payload as Partial<StarterDeckUpgradedPayload & StarterDeckSeededPayload> | null;
    if (p?.deck_id !== deckId || typeof p.package_version !== 'string') continue;
    records.push({ id: ev.id, release: p.package_version });
    if (ev.type === 'StarterDeckUpgraded') addSeen(seenBy, p.seen, p.package_version);
  }
  return { records, seenBy };
}

/** Records that an upgrade to `release` saw each id of `seen` (read defensively). */
function addSeen(seenBy: Map<string, string[]>, seen: unknown, release: string): void {
  if (!Array.isArray(seen)) return;
  for (const id of seen) {
    if (typeof id !== 'string') continue;
    const by = seenBy.get(id);
    if (by) by.push(release);
    else seenBy.set(id, [release]);
  }
}

/**
 * Whether the deck holds a release record older than `release` that no upgrade to `release` (or
 * later) had seen: another device's seed of an older release, synced after this deck reached it.
 */
function hasUnseenOlderRecord(state: CollectionState, deckId: string, release: string): boolean {
  const { records, seenBy } = releaseRecords(state, deckId);
  return records.some(
    (r) =>
      comparePackageVersions(r.release, release) < 0 &&
      !(seenBy.get(r.id) ?? []).some((v) => comparePackageVersions(v, release) >= 0),
  );
}

/** How this build would upgrade a deck at `version`, if at all. */
function upgradeMode(
  state: CollectionState,
  version: string | undefined,
  info: StarterDeckInfo,
): 'release' | 'recheck' | undefined {
  if (version === undefined || info.version !== STARTER_UPGRADE_TARGET) return undefined;
  if (shouldUpgradePackage(version, info.version)) return 'release';
  if (comparePackageVersions(version, info.version) !== 0) return undefined;
  return hasUnseenOlderRecord(state, starterDeckId(info.slug), info.version)
    ? 'recheck'
    : undefined;
}

/**
 * Starter decks in the collection that were seeded from an older release than the catalog's, or
 * that another device seeded from one before syncing (see the module comment).
 */
export function starterDecksDueForUpgrade(state: CollectionState): StarterDeckInfo[] {
  return STARTER_DECKS.filter(
    (info) => upgradeMode(state, starterDeckVersion(state, info), info) !== undefined,
  );
}

/** Whether the user ever wrote (or cleared) this deck's description: theirs always wins. */
function hasUserDescription(state: CollectionState, deckId: string): boolean {
  return state.unknownEvents.some((ev) => {
    if (ev.type !== 'DeckDescriptionChanged') return false;
    const p = ev.payload as { deck_id?: unknown; from_package?: unknown } | null;
    return p?.deck_id === deckId && p.from_package !== true;
  });
}

/** What the upgrade writes for one deck (see `buildStarterDeckUpgradeEvents`). */
export interface StarterDeckUpgradePlan {
  deckId: string;
  /** One per note with a field or tags still at an older release's value: only those. */
  notes: StarterNoteUpgradedPayload[];
  /**
   * The catalog description (it carries the deck's credits since 1.2.0), when it differs and the
   * user never wrote or cleared one.
   */
  description?: DeckDescriptionChangedPayload;
  /** Records the new release, so the upgrade runs once per release. */
  upgraded: StarterDeckUpgradedPayload;
  /**
   * The photos the planned fields reference (`MediaAdded` before the notes, so a concurrent media
   * removal never drops a file a note now uses). Store their bytes before emitting the events.
   */
  media: MediaEntry[];
  /** The Study Sets that named a tag this release replaced, with their new filter. */
  studySets: StudySetSavedPayload[];
}

/**
 * The note's tags with the older release's swapped for the current ones, or undefined when there is
 * nothing to change: the user took one of the old tags off, or the tags are already other ones.
 * Tags already at the current release's are written too, like a field's (see the module comment).
 */
function planStarterTags(
  state: CollectionState,
  note: Note,
  starter: StarterNote,
  oldTags: readonly string[] | undefined,
  mode: 'release' | 'recheck',
): StarterTagsUpgrade | undefined {
  const base = state.fieldHlcs.get(noteTagsRegisterKey(note.id));
  if (oldTags === undefined || base === undefined) return undefined;
  if (mode === 'recheck' && !isStarterSeedTagsRegister(state, note.id)) return undefined;
  const old = new Set(oldTags.map(tagKey));
  const has = new Set(note.tags.map(tagKey));
  if ([...old].every((key) => has.has(key))) {
    const added = note.tags.filter((tag) => !old.has(tagKey(tag)));
    return { value: normalizeTagList([...starter.tags, ...added]), base_hlc: base };
  }
  const isCurrent =
    has.size === starter.tags.length && starter.tags.every((tag) => has.has(tagKey(tag)));
  return mode === 'release' && isCurrent ? { value: [...starter.tags], base_hlc: base } : undefined;
}

/**
 * `filter` with the tags this release replaced, or undefined when it names none of them or is not
 * about this deck. A filter of this deck alone gets the new tags in place of the old. One that
 * reaches other decks keeps the old ones as well, since those decks may use them; an "all of these
 * tags" one is left alone then, because no filter of that kind can ask for either.
 */
function upgradeFilterTags(
  filter: CardFilter,
  deckId: string,
  renames: ReadonlyMap<string, string>,
): CardFilter | undefined {
  const { categories, deckIds = [] } = filter;
  if (categories === undefined || (deckIds.length > 0 && !deckIds.includes(deckId))) {
    return undefined;
  }
  const keys = categories.tags.map(tagKey);
  if (!keys.some((key) => renames.has(key))) return undefined;
  const onlyThisDeck = deckIds.length === 1;
  if (!onlyThisDeck && categories.mode === 'all') return undefined;
  const renamed = keys.map((key) => renames.get(key) ?? key);
  const tags = [...new Set(onlyThisDeck ? renamed : [...keys, ...renamed])];
  return normalizeCardFilter({ ...filter, categories: { ...categories, tags } });
}

/** The saved Study Sets to bring along with the tags (see `upgradeFilterTags`). */
function planStudySetTags(
  state: CollectionState,
  deckId: string,
  legacyTags: StarterLegacyTags[string] | undefined,
): StudySetSavedPayload[] {
  if (legacyTags === undefined) return [];
  const renames = new Map(
    Object.entries(legacyTags.renames).map(([from, to]) => [tagKey(from), tagKey(to)]),
  );
  const out: StudySetSavedPayload[] = [];
  for (const set of listStudySets(state)) {
    const filter = upgradeFilterTags(set.filter, deckId, renames);
    if (filter) out.push({ set_id: set.id, filter, tag_rewrite: true });
  }
  return out;
}

/**
 * Adds to `fields` each field 1.3.0 added (a photo) that no event ever wrote for this note: no
 * register, so the empty `base_hlc`, which every write is newer than. Replay then shows it until
 * any write of the field, even one the upgrading device had not seen (`events/starter-upgrades.ts`).
 */
function addNewStarterFields(
  state: CollectionState,
  note: { id: string; fields: Record<string, string> },
  starter: StarterNote,
  fields: Record<string, StarterFieldUpgrade>,
): void {
  for (const field of FIELDS_ADDED_IN_1_3_0) {
    const next = starter.fields[field];
    if (next === undefined || next === '' || (note.fields[field] ?? '') !== '') continue;
    if (state.fieldHlcs.has(noteFieldRegisterKey(note.id, field))) continue;
    fields[field] = { value: next, base_hlc: '' };
  }
}

/** One note's fields and tags still at an older release's, or undefined when there are none. */
function planStarterNoteUpgrade(
  state: CollectionState,
  deckId: string,
  slug: string,
  starter: StarterNote,
  legacyGlosses: StarterLegacyGlosses,
  legacyTags: StarterLegacyTags[string] | undefined,
  release: string,
  mode: 'release' | 'recheck',
): StarterNoteUpgradedPayload | undefined {
  // The id never changes, so a note the user moved to another deck is still found. The event
  // names no deck, so the note stays where it is, even after a move that hasn't synced yet.
  const note = state.notes.get(deriveNoteId(deckId, starter.key));
  if (note === undefined) return undefined;
  const fields: Record<string, StarterFieldUpgrade> = {};
  for (const [field, values] of retiredStarterValues(slug, starter, legacyGlosses)) {
    const value = note.fields[field];
    const next = starter.fields[field];
    const base = state.fieldHlcs.get(noteFieldRegisterKey(note.id, field));
    if (value === undefined || next === undefined || base === undefined) continue;
    // A recheck changes only a seed's old text, never an edit back to it.
    if (
      mode === 'recheck' &&
      !(values.has(value) && isStarterSeedRegister(state, note.id, field))
    ) {
      continue;
    }
    if (values.has(value) || value === next) {
      fields[field] = { value: next, base_hlc: base };
    }
  }
  if (mode === 'release') addNewStarterFields(state, note, starter, fields);
  const tags = planStarterTags(state, note, starter, legacyTags?.notes[starter.key], mode);
  if (Object.keys(fields).length === 0 && tags === undefined) return undefined;
  return {
    note_id: note.id,
    fields,
    ...(tags === undefined ? {} : { tags }),
    package_version: release,
  };
}

/**
 * Plans the upgrade of one starter deck to `info`'s release, or undefined when the deck is not
 * in the collection, is not that starter deck, or is already at (or past) that release.
 */
export function planStarterDeckUpgrade(
  state: CollectionState,
  info: StarterDeckInfo,
  content: StarterDeckContent,
  legacyGlosses: StarterLegacyGlosses,
  legacyTags: StarterLegacyTags,
): StarterDeckUpgradePlan | undefined {
  const deckId = starterDeckId(info.slug);
  const mode = upgradeMode(state, starterDeckVersion(state, info), info);
  if (mode === undefined) return undefined;
  if (content.slug !== info.slug) throw new Error(`Starter deck content is not "${info.slug}"`);

  const notes: StarterNoteUpgradedPayload[] = [];
  for (const starter of content.notes) {
    const upgrade = planStarterNoteUpgrade(
      state,
      deckId,
      info.slug,
      starter,
      legacyGlosses,
      legacyTags[info.slug],
      info.version,
      mode,
    );
    if (upgrade !== undefined) notes.push(upgrade);
  }

  const seen = releaseRecords(state, deckId)
    .records.map((r) => r.id)
    .sort(compareCodeUnits);
  // A starter photo's field is exactly `media:<sha256>`. (`forEachMediaRef` would split
  // events/media-refs.ts into a chunk the initial bundle lists, §8.)
  const used = new Set<string>();
  for (const note of notes) {
    for (const f of Object.values(note.fields)) {
      const hash = parseMediaHashUri(f.value);
      if (hash !== null) used.add(hash);
    }
  }
  const plan: StarterDeckUpgradePlan = {
    deckId,
    notes,
    upgraded: { deck_id: deckId, package_version: info.version, seen },
    media: (content.media ?? []).filter((m) => used.has(m.hash)).map(starterMediaEntry),
    studySets: mode === 'release' ? planStudySetTags(state, deckId, legacyTags[info.slug]) : [],
  };
  // A description the user wrote (or cleared) always wins over a package one, so none is written
  // over it: such an event would only sit in the log.
  const description = info.description.trim();
  if (
    description !== '' &&
    !hasUserDescription(state, deckId) &&
    getDeckDescription(state, deckId) !== description
  ) {
    plan.description = { deck_id: deckId, description, from_package: true };
  }
  return plan;
}

/**
 * The plan's events, all stamped `nowMs`: the photos, then the notes and Study Sets, the version
 * record last.
 */
export function buildStarterDeckUpgradeEvents(
  eventFactory: EventFactory,
  plan: StarterDeckUpgradePlan,
  nowMs: number,
): KnownEvent[] {
  const events: KnownEvent[] = plan.media.map((media) =>
    eventFactory.create('MediaAdded', { media }, nowMs),
  );
  for (const payload of plan.notes) {
    events.push(eventFactory.create('StarterNoteUpgraded', payload, nowMs));
  }
  for (const payload of plan.studySets) {
    events.push(eventFactory.create('StudySetSaved', payload, nowMs));
  }
  if (plan.description !== undefined) {
    events.push(eventFactory.create('DeckDescriptionChanged', plan.description, nowMs));
  }
  events.push(eventFactory.create('StarterDeckUpgraded', plan.upgraded, nowMs));
  return events;
}

/** The generated 1.0.0 gloss table (its own chunk: only an upgrade loads it). */
export async function loadStarterLegacyGlosses(): Promise<StarterLegacyGlosses> {
  return (await import('./generated/legacy-glosses.ts')).default;
}

/** The generated tags up to 1.4.0 (its own chunk too). */
export async function loadStarterLegacyTags(): Promise<StarterLegacyTags> {
  return (await import('./generated/legacy-tags.ts')).default;
}
