import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { deriveCardId, deriveNoteId, FLASH_NAMESPACE_UUID, uuidv5 } from '../src/ids.ts';
import { referenceDeriveCardId, referenceUuidv5 } from './helpers/uuidv5-reference.ts';

/*
 * Card and note ids are stored in every event, so the scratch-buffer uuidv5 must give exactly the
 * ids the allocating version gave. The oracle is that version, copied verbatim into the helper.
 */
const RFC_DNS_NAMESPACE = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';
const RFC_EXAMPLE_ID = '2ed6657d-e927-568b-95e1-2665a8aea6a2';

const uuidArb = fc
  .uuid()
  .map((u) => u.toUpperCase())
  .chain((u) => fc.constantFrom(u, u.toLowerCase()));
const namespaceArb = fc.oneof(uuidArb, fc.string(), fc.string({ unit: 'binary', maxLength: 80 }));
// Up to 300 chars crosses the 64-byte block edges and makes the scratch message buffer grow.
const nameArb = fc.oneof(
  fc.string({ maxLength: 300 }),
  fc.string({ unit: 'binary', maxLength: 300 }),
  fc.string({ unit: 'grapheme', maxLength: 120 }),
);

describe('uuidv5 matches the allocating implementation', () => {
  it('pins known card and note ids', () => {
    // RFC 4122 known answer, for both the oracle and the current code.
    expect(referenceUuidv5(RFC_DNS_NAMESPACE, 'www.example.com')).toBe(RFC_EXAMPLE_ID);
    expect(uuidv5(RFC_DNS_NAMESPACE, 'www.example.com')).toBe(RFC_EXAMPLE_ID);
    const noteId = deriveNoteId(FLASH_NAMESPACE_UUID, 'row-1');
    expect(noteId).toBe(referenceUuidv5(FLASH_NAMESPACE_UUID, 'row-1'));
    expect(deriveCardId(noteId, 'layout:vocab-ko:recognition', 0)).toBe(
      referenceDeriveCardId(noteId, 'layout:vocab-ko:recognition', 0),
    );
  });

  it('uuidv5 equals the oracle for random namespaces and names', () => {
    fc.assert(
      fc.property(namespaceArb, nameArb, (ns, name) => {
        expect(uuidv5(ns, name)).toBe(referenceUuidv5(ns, name));
      }),
      { numRuns: 2000 },
    );
  });

  it('deriveCardId equals the oracle across interleaved calls (cached names, reused scratch)', () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(namespaceArb, nameArb, fc.nat({ max: 12 })), {
          minLength: 1,
          maxLength: 40,
        }),
        (calls) => {
          for (const [noteId, layoutId, variant] of calls) {
            expect(deriveCardId(noteId, layoutId, variant)).toBe(
              referenceDeriveCardId(noteId, layoutId, variant),
            );
            // A long uuidv5 in between must not disturb the next card id.
            expect(uuidv5(noteId, layoutId.repeat(3))).toBe(
              referenceUuidv5(noteId, layoutId.repeat(3)),
            );
          }
        },
      ),
      { numRuns: 300 },
    );
  });
});
