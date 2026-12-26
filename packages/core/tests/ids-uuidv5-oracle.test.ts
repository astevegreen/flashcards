import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { deriveCardId, uuidv5 } from '../src/ids.ts';
import golden from './fixtures/uuidv5-golden.json' with { type: 'json' };

/*
 * Card and note ids are stored in every event, so the scratch-buffer uuidv5 must give exactly the
 * ids the allocating version gave. The fixture holds ids that version (ids.ts at 1926ffa) produced
 * for random UUID and non-UUID namespaces, names up to 300 chars (2-, 3- and 4-byte UTF-8, lone
 * surrogates) and several `layout:variant` card names. Never regenerate it from the current code.
 */
interface Case {
  run: () => string;
  id: string;
}

const all: Case[] = [
  ...golden.uuidv5.map((c) => ({ run: () => uuidv5(c.namespace, c.name), id: c.id })),
  ...golden.deriveCardId.map((c) => ({
    run: () => deriveCardId(c.noteId, c.layoutId, c.variant),
    id: c.id,
  })),
];

describe('uuidv5 and deriveCardId give the ids of the allocating implementation', () => {
  it('matches the RFC 4122 known answer', () => {
    expect(uuidv5('6ba7b810-9dad-11d1-80b4-00c04fd430c8', 'www.example.com')).toBe(
      '2ed6657d-e927-568b-95e1-2665a8aea6a2',
    );
  });

  it('matches every golden vector in fixture order', () => {
    expect(all).toHaveLength(400);
    expect(all.map((c) => c.run())).toEqual(all.map((c) => c.id));
  });

  it('matches in any interleaved order (cached names, reused and growing scratch buffer)', async () => {
    await fc.assert(
      fc.property(fc.shuffledSubarray(all, { minLength: 1 }), (cases) => {
        expect(cases.map((c) => c.run())).toEqual(cases.map((c) => c.id));
      }),
      { numRuns: 50 },
    );
  });
});
