import { describe, expect, it } from 'vitest';
import { loadStarterDeck } from '../src/starters/index.ts';
import { starterSound } from '../src/starters/sounds.ts';

describe('starterSound', () => {
  it('knows every word of the Korean starter deck', async () => {
    const { notes } = await loadStarterDeck('starter-ko-core');
    const silent = notes.filter((n) => !starterSound({ source_key: n.key, fields: n.fields }));
    expect(notes.length).toBeGreaterThan(0);
    expect(silent.map((n) => n.key)).toEqual([]);
  });

  it('says nothing for a word the user changed, or for any other card', () => {
    const fields = { word: '사람' };
    expect(starterSound({ source_key: 'nikl:사람:noun', fields })).toBe('saram');
    expect(
      starterSound({ source_key: 'nikl:사람:noun', fields: { word: '사람들' } }),
    ).toBeUndefined();
    expect(starterSound({ source_key: 'my-own', fields })).toBeUndefined();
    expect(starterSound({ source_key: 'toString', fields })).toBeUndefined();
  });
});
