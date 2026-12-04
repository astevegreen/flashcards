// The deck Study direction mapping: enabled layouts -> option, option -> enabled layouts, labels.
import {
  BUILTIN_LAYOUTS,
  BUILTIN_NOTE_TYPES,
  BUILTIN_NOTE_TYPE_IDS,
  type Layout,
} from '@flash/core';
import { describe, expect, it } from 'vitest';
import {
  directionLabels,
  directionOf,
  enabledIdsForDirection,
  findDirectionLayouts,
  hasOtherLayouts,
  type DirectionLayouts,
} from '../src/library/studyDirection.ts';

const REC = 'layout:vocab-ko:recognition';
const PROD = 'layout:vocab-ko:production';
const pair: DirectionLayouts = { recognitionId: REC, productionId: PROD };
const koLayouts = BUILTIN_LAYOUTS.filter((l) => l.note_type_id === BUILTIN_NOTE_TYPE_IDS.VOCAB_KO);
const noteType = (id: string) => BUILTIN_NOTE_TYPES.find((n) => n.id === id);
const layoutById = (id: string) => BUILTIN_LAYOUTS.find((l) => l.id === id);

describe('findDirectionLayouts', () => {
  it('finds the Recognition and Production layouts of a note type', () => {
    expect(findDirectionLayouts(koLayouts)).toEqual(pair);
  });

  it('is undefined when the note type lacks one (Cloze has no Production)', () => {
    const cloze = BUILTIN_LAYOUTS.filter((l) => l.note_type_id === BUILTIN_NOTE_TYPE_IDS.CLOZE);
    expect(findDirectionLayouts(cloze)).toBeUndefined();
    expect(findDirectionLayouts([])).toBeUndefined();
  });

  it('matches names case-insensitively and picks the lowest id when two share a name', () => {
    const base = koLayouts[0] as Layout;
    const layouts: Layout[] = [
      { ...base, id: 'b-rec', name: ' recognition ' },
      { ...base, id: 'a-rec', name: 'Recognition' },
      { ...base, id: 'p', name: 'PRODUCTION' },
    ];
    expect(findDirectionLayouts(layouts)).toEqual({ recognitionId: 'a-rec', productionId: 'p' });
  });
});

describe('directionOf (enabled layouts -> option)', () => {
  it('maps each Recognition / Production combination', () => {
    expect(directionOf(new Set([REC]), pair)).toBe('recognition');
    expect(directionOf(new Set([PROD]), pair)).toBe('production');
    expect(directionOf(new Set([PROD, REC]), pair)).toBe('both');
  });

  it('other layouts beside them do not change the direction', () => {
    expect(directionOf(new Set([REC, 'draw']), pair)).toBe('recognition');
    expect(directionOf(new Set([PROD, REC, 'typed']), pair)).toBe('both');
  });

  it('is `other` with only other layouts, and no option with nothing enabled', () => {
    expect(directionOf(new Set(['draw']), pair)).toBe('other');
    expect(directionOf(new Set(), pair)).toBeUndefined();
    expect(hasOtherLayouts(new Set([REC, PROD]), pair)).toBe(false);
    expect(hasOtherLayouts(new Set([REC, 'x']), pair)).toBe(true);
  });
});

describe('enabledIdsForDirection (option -> enabled layouts)', () => {
  it('enables exactly the layouts of the picked direction', () => {
    expect(enabledIdsForDirection([REC], pair, 'production')).toEqual([PROD]);
    expect(enabledIdsForDirection([PROD], pair, 'recognition')).toEqual([REC]);
    expect(enabledIdsForDirection([REC], pair, 'both')).toEqual([REC, PROD]);
    expect(enabledIdsForDirection([REC, PROD], pair, 'production')).toEqual([PROD]);
  });

  it('keeps every other enabled layout', () => {
    expect(enabledIdsForDirection(['draw', REC], pair, 'both')).toEqual(['draw', REC, PROD]);
    expect(enabledIdsForDirection(['draw', REC, PROD], pair, 'other')).toEqual(['draw']);
  });

  it('is undefined when nothing changes or the deck would be left with no layout', () => {
    expect(enabledIdsForDirection([REC], pair, 'recognition')).toBeUndefined();
    expect(enabledIdsForDirection([PROD, REC], pair, 'both')).toBeUndefined();
    expect(enabledIdsForDirection([REC], pair, 'other')).toBeUndefined();
    expect(enabledIdsForDirection(['draw'], pair, 'other')).toBeUndefined();
  });

  it('picks a direction from nothing enabled', () => {
    expect(enabledIdsForDirection([], pair, 'recognition')).toEqual([REC]);
  });
});

describe('directionLabels', () => {
  it('names the deck language and the meaning language', () => {
    expect(
      directionLabels(
        { language: 'ko' },
        noteType(BUILTIN_NOTE_TYPE_IDS.VOCAB_KO),
        layoutById(PROD),
      ),
    ).toEqual({ recognition: 'Korean → English', production: 'English → Korean' });
    expect(
      directionLabels(
        { language: 'zh-Hans' },
        noteType(BUILTIN_NOTE_TYPE_IDS.VOCAB_ZH),
        layoutById('layout:vocab-zh:production'),
      ),
    ).toEqual({ recognition: 'Chinese → English', production: 'English → Chinese' });
  });

  it('falls back to Word / Meaning when a language is unknown or both are the same', () => {
    const fallback = { recognition: 'Word → Meaning', production: 'Meaning → Word' };
    const sentence = noteType(BUILTIN_NOTE_TYPE_IDS.SENTENCE);
    const sentenceProd = layoutById('layout:sentence:production');
    expect(directionLabels({ language: 'en' }, sentence, sentenceProd)).toEqual(fallback);
    expect(directionLabels({ language: '' }, sentence, sentenceProd)).toEqual(fallback);
    expect(directionLabels({ language: 'ko' }, undefined, undefined)).toEqual(fallback);
    expect(directionLabels({ language: 'ja' }, sentence, sentenceProd)).toEqual({
      recognition: 'Japanese → English',
      production: 'English → Japanese',
    });
  });
});
