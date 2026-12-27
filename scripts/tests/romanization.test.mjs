// The Korean starter words' sounds in English letters: the rules, and the check that every note
// has a spelling the rules agree with.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { KO_ROMANIZATION_FILE } from '../build-starter-decks.mjs';
import { checkedSounds, romanize } from '../starters/romanization.mjs';

describe('romanize', () => {
  // The examples the standard itself gives, plus the changes this deck's words use.
  it.each([
    ['백마', 'baengma'],
    ['신라', 'silla'],
    ['별내', 'byeollae'],
    ['종로', 'jongno'],
    ['왕십리', 'wangsimni'],
    ['독립문', 'dongnimmun'],
    ['해돋이', 'haedoji'],
    ['같이', 'gachi'],
    ['굳히다', 'guchida'],
    ['좋고', 'joko'],
    ['놓다', 'nota'],
    ['잡혀', 'japyeo'],
    ['압구정', 'apgujeong'],
    ['팔당', 'paldang'],
    ['작년', 'jangnyeon'],
    ['괜찮다', 'gwaenchanta'],
    ['않다', 'anta'],
    ['밝다', 'bakda'],
    ['여덟', 'yeodeol'],
    ['없어', 'eopseo'],
    ['못하다', 'motada'],
    ['졸업하다', 'joreopada'],
    ['좋아', 'joa'],
    ['싫어', 'sireo'],
  ])('%s is %s', (word, sound) => {
    expect(romanize(word)).toBe(sound);
  });

  it('keeps the h of a noun', () => {
    expect(romanize('묵호', { isNoun: true })).toBe('mukho');
    expect(romanize('집현전', { isNoun: true })).toBe('jiphyeonjeon');
  });
});

describe('checkedSounds', () => {
  const note = { key: 'nikl:작년:noun', fields: { word: '작년' }, tags: ['noun'] };
  const check = (entry) => () => checkedSounds([note], entry ? { [note.key]: entry } : {});

  it('returns the word and its sound for every note', () => {
    expect(check({ word: '작년', sound: 'jangnyeon' })()).toEqual({
      [note.key]: { word: '작년', sound: 'jangnyeon' },
    });
  });

  it('refuses a missing, misplaced, unused or wrong spelling', () => {
    expect(check()).toThrow('no spelling for "작년"');
    expect(check({ word: '올해', sound: 'olhae' })).toThrow('written for "올해"');
    expect(check({ word: '작년', sound: 'jaknyeon' })).toThrow('the rules give "jangnyeon"');
    expect(check({ word: '작년', sound: 'Jangnyeon' })).toThrow('is not a-z');
    expect(() => checkedSounds([], { x: { word: '작년', sound: 'jangnyeon' } })).toThrow(
      'x: not in the deck',
    );
  });

  it('takes a sound the rules miss only with a reason, and only when it differs', () => {
    const exception = 'an added ㄴ';
    expect(check({ word: '작년', sound: 'jangyeon', exception })).not.toThrow();
    expect(check({ word: '작년', sound: 'jangnyeon', exception })).toThrow('needs no exception');
  });

  it('holds for the committed spellings, without the source cache', () => {
    const spellings = JSON.parse(readFileSync(KO_ROMANIZATION_FILE, 'utf8'));
    const notes = Object.entries(spellings).map(([key, { word }]) => ({
      key,
      fields: { word },
      tags: [key.endsWith('noun') && !key.endsWith('pronoun') ? 'noun' : 'other'],
    }));
    expect(notes).toHaveLength(145);
    expect(Object.keys(checkedSounds(notes, spellings))).toHaveLength(145);
  });
});
