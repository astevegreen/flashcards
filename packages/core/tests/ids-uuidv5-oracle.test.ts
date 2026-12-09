import { createHash } from 'node:crypto';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { deriveCardId, deriveNoteId, FLASH_NAMESPACE_UUID, uuidv5 } from '../src/ids.ts';

/*
 * Card and note ids are stored in every event, so the scratch-buffer uuidv5 must give exactly the
 * ids the allocating version gave. This oracle is that version's logic (regex namespace check,
 * non-UUID namespaces hashed first, UTF-8 with lone surrogates as 3 bytes) over Node's SHA-1.
 */
function oracleUtf8(str: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < str.length; i++) {
    const c = str.codePointAt(i) ?? 0;
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    else if (c > 0xffff) {
      i++;
      out.push(
        0xf0 | (c >> 18),
        0x80 | ((c >> 12) & 0x3f),
        0x80 | ((c >> 6) & 0x3f),
        0x80 | (c & 0x3f),
      );
    } else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
  }
  return Uint8Array.from(out);
}

function oracleUuidv5(namespace: string, name: string): string {
  const ns = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(namespace)
    ? namespace
    : oracleUuidv5(FLASH_NAMESPACE_UUID, namespace);
  const nsBytes = Buffer.from(ns.replace(/-/g, ''), 'hex');
  // eslint-disable-next-line sonarjs/hashing -- RFC 4122 defines UUIDv5 over SHA-1; no secrecy here
  const sha1 = createHash('sha1'); // NOSONAR
  const hash = sha1.update(nsBytes).update(oracleUtf8(name)).digest();
  const b = hash.subarray(0, 16);
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x50;
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  const hex = b.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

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
    const noteId = deriveNoteId(FLASH_NAMESPACE_UUID, 'row-1');
    expect(noteId).toBe(oracleUuidv5(FLASH_NAMESPACE_UUID, 'row-1'));
    expect(deriveCardId(noteId, 'layout:vocab-ko:recognition', 0)).toBe(
      oracleUuidv5(noteId, 'layout:vocab-ko:recognition:0'),
    );
    expect(uuidv5('6ba7b810-9dad-11d1-80b4-00c04fd430c8', 'www.example.com')).toBe(
      '2ed6657d-e927-568b-95e1-2665a8aea6a2',
    );
  });

  it('uuidv5 equals the oracle for random namespaces and names', () => {
    fc.assert(
      fc.property(namespaceArb, nameArb, (ns, name) => {
        expect(uuidv5(ns, name)).toBe(oracleUuidv5(ns, name));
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
              oracleUuidv5(noteId, `${layoutId}:${variant}`),
            );
            // A long uuidv5 in between must not disturb the next card id.
            expect(uuidv5(noteId, layoutId.repeat(3))).toBe(
              oracleUuidv5(noteId, layoutId.repeat(3)),
            );
          }
        },
      ),
      { numRuns: 300 },
    );
  });
});
