import {
  compareCodeUnits,
  normalizeLanguage,
  type Deck,
  type Layout,
  type NoteType,
} from '@flash/core';
import { languageName } from './languageName.ts';

/**
 * A deck's study direction, made from its built-in Recognition (word on the front) and Production
 * (meaning on the front) layouts. Each is its own card with its own FSRS schedule; a direction only
 * changes which of them the deck enables (`enabled_layout_ids`), so no new event or schedule.
 * `other` = neither of the two, only the deck's other layouts (Typed, Draw, a custom one).
 */
export type StudyDirection = 'recognition' | 'production' | 'both' | 'other';

export interface DirectionLayouts {
  recognitionId: string;
  productionId: string;
}

/** Lowest id first, so every device picks the same layout when two share a name. */
function byName(layouts: readonly Layout[], name: string): Layout | undefined {
  return layouts
    .filter((l) => l.name.trim().toLowerCase() === name)
    .sort((a, b) => compareCodeUnits(a.id, b.id))[0];
}

/** The deck's Recognition and Production layouts, or undefined when it lacks either one. */
export function findDirectionLayouts(layouts: readonly Layout[]): DirectionLayouts | undefined {
  const recognition = byName(layouts, 'recognition');
  const production = byName(layouts, 'production');
  if (!recognition || !production) return undefined;
  return { recognitionId: recognition.id, productionId: production.id };
}

/**
 * The direction the enabled layouts show. Undefined when they match no option (nothing enabled),
 * so the control shows no choice instead of pretending one.
 */
export function directionOf(
  enabledIds: ReadonlySet<string>,
  pair: DirectionLayouts,
): StudyDirection | undefined {
  const rec = enabledIds.has(pair.recognitionId);
  const prod = enabledIds.has(pair.productionId);
  if (rec && prod) return 'both';
  if (rec) return 'recognition';
  if (prod) return 'production';
  return hasOtherLayouts(enabledIds, pair) ? 'other' : undefined;
}

/** True when a layout other than Recognition and Production is enabled. */
export function hasOtherLayouts(enabledIds: Iterable<string>, pair: DirectionLayouts): boolean {
  for (const id of enabledIds) {
    if (id !== pair.recognitionId && id !== pair.productionId) return true;
  }
  return false;
}

/**
 * The enabled layout ids after picking `direction`: Recognition and Production set as asked, every
 * other enabled layout kept. Undefined when nothing changes, or when `other` would leave the deck
 * with no layout at all.
 */
export function enabledIdsForDirection(
  current: readonly string[],
  pair: DirectionLayouts,
  direction: StudyDirection,
): string[] | undefined {
  const others = current.filter((id) => id !== pair.recognitionId && id !== pair.productionId);
  if (direction === 'other' && others.length === 0) return undefined;
  const next = [...others];
  if (direction === 'recognition' || direction === 'both') next.push(pair.recognitionId);
  if (direction === 'production' || direction === 'both') next.push(pair.productionId);
  const before = new Set(current);
  if (next.length === before.size && next.every((id) => before.has(id))) return undefined;
  return next;
}

export interface DirectionLabels {
  recognition: string;
  production: string;
}

/**
 * Option labels from the deck's language and the language of the Production card's front field
 * ("Korean → English"). "Word → Meaning" when either is unknown or both are the same language.
 */
export function directionLabels(
  deck: Pick<Deck, 'language'>,
  noteType: NoteType | undefined,
  production: Pick<Layout, 'front_fields'> | undefined,
): DirectionLabels {
  const frontKey = production?.front_fields[0];
  const meaningLang = noteType?.fields.find((f) => f.key === frontKey)?.lang ?? '';
  const word = normalizeLanguage(deck.language);
  const meaning = normalizeLanguage(meaningLang);
  if (word === '' || meaning === '' || word === meaning) {
    return { recognition: 'Word → Meaning', production: 'Meaning → Word' };
  }
  const w = languageName(deck.language);
  const m = languageName(meaningLang);
  return { recognition: `${w} → ${m}`, production: `${m} → ${w}` };
}
