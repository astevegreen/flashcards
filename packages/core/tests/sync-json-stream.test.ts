import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { encodeUtf8 } from '../src/ids.ts';
import { createJsonStreamParser } from '../src/sync/json-stream.ts';
import { decodeUtf8 } from '../src/utf8-decode.ts';

/** Built from code points: escapes for these are easy to lose in an edit. */
const BOM = String.fromCharCode(0xfeff);
const FFFD = String.fromCharCode(0xfffd);

/** `bytes` parsed in pieces cut at `cuts`. */
function parseInPieces(bytes: Uint8Array, cuts: readonly number[]): unknown {
  const parser = createJsonStreamParser();
  let start = 0;
  for (const cut of [...new Set(cuts)].sort((a, b) => a - b)) {
    const end = Math.min(cut, bytes.byteLength);
    if (end <= start) continue;
    parser.push(bytes.subarray(start, end));
    start = end;
  }
  parser.push(bytes.subarray(start));
  return parser.end();
}

/** What the old whole-file decode gave: the value, or that it threw a `SyntaxError`. */
function reference(bytes: Uint8Array): { ok: unknown } | { err: true } {
  try {
    return { ok: JSON.parse(decodeUtf8(bytes)) as unknown };
  } catch (err) {
    expect(err).toBeInstanceOf(SyntaxError);
    return { err: true };
  }
}

function streamed(bytes: Uint8Array, cuts: readonly number[]): { ok: unknown } | { err: true } {
  try {
    return { ok: parseInPieces(bytes, cuts) };
  } catch (err) {
    expect(err).toBeInstanceOf(SyntaxError);
    return { err: true };
  }
}

/** Same result, key order and `-0` included. */
function expectSame(actual: ReturnType<typeof streamed>, expected: ReturnType<typeof reference>) {
  expect('err' in actual).toBe('err' in expected);
  if ('ok' in actual && 'ok' in expected) {
    expect(actual.ok).toStrictEqual(expected.ok);
    expect(JSON.stringify(actual.ok)).toBe(JSON.stringify(expected.ok));
  }
}

/** Every split of `bytes` into two pieces, and the one-byte-at-a-time split. */
function everySplit(bytes: Uint8Array): number[][] {
  const splits: number[][] = [[]];
  for (let at = 1; at < bytes.byteLength; at++) splits.push([at]);
  splits.push(Array.from({ length: bytes.byteLength }, (_, i) => i + 1));
  return splits;
}

const cutsArb = fc.array(fc.nat({ max: 400 }), { maxLength: 30 });

describe('createJsonStreamParser gives what JSON.parse(decodeUtf8(bytes)) gives', () => {
  it('for any JSON value, written compact or indented, cut anywhere', async () => {
    await fc.assert(
      fc.property(
        fc.jsonValue({ maxDepth: 4 }),
        fc.constantFrom(undefined, 2, '\t'),
        cutsArb,
        (value, indent, cuts) => {
          const bytes = encodeUtf8(JSON.stringify(value, null, indent));
          expectSame(streamed(bytes, cuts), reference(bytes));
        },
      ),
      { numRuns: 300 },
    );
  });

  it('for any string, including lone surrogates and control characters', async () => {
    await fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 60 }), cutsArb, (text, cuts) => {
        const bytes = encodeUtf8(JSON.stringify({ [text]: [text] }));
        expectSame(streamed(bytes, cuts), reference(bytes));
      }),
      { numRuns: 300 },
    );
  });

  it('refuses exactly what it refuses: damaged JSON, invalid UTF-8, any bytes', async () => {
    const damaged = fc
      .tuple(
        fc.jsonValue({ maxDepth: 3 }),
        fc.array(fc.tuple(fc.nat(), fc.nat({ max: 255 })), { maxLength: 3 }),
        fc.option(fc.nat(), { nil: undefined }),
      )
      .map(([value, edits, truncate]) => {
        const bytes = encodeUtf8(JSON.stringify(value)).slice();
        for (const [at, byte] of edits) bytes[at % bytes.byteLength] = byte;
        return truncate === undefined ? bytes : bytes.slice(0, truncate % (bytes.byteLength + 1));
      });
    // Short runs from a JSON-heavy alphabet hit valid and invalid tokens alike.
    const tokens = fc
      .array(
        fc.constantFrom(
          ...'{}[]:," \\/u0123456789abcdefABCDEF.-+eEtruefalsn\n\r\t'.split(''),
          'é',
          '한',
          '\u{1f600}',
          BOM,
          '\u0000',
        ),
        { maxLength: 24 },
      )
      .map((parts) => encodeUtf8(parts.join('')));
    await fc.assert(
      fc.property(
        fc.oneof(damaged, tokens, fc.uint8Array({ maxLength: 24 })),
        cutsArb,
        (bytes, cuts) => {
          expectSame(streamed(bytes, cuts), reference(bytes));
        },
      ),
      { numRuns: 2000 },
    );
  });

  it('at every cut through multi-byte UTF-8, escapes, numbers and literals', () => {
    const samples = [
      '{"한국어":"단어 😀 é","n":-12.5e+3,"t":true,"f":false,"z":null}',
      '["\\u00e9\\ud83d\\ude00\\"\\\\\\/\\b\\f\\n\\r\\t", 0, -0, 1E400, 0.000001]',
      '{"a":"é\\n한"}',
      '  [ 12345678901234567890 , "x" ]  ',
    ];
    for (const text of samples) {
      const bytes = encodeUtf8(text);
      const expected = reference(bytes);
      expect('ok' in expected).toBe(true);
      for (const cuts of everySplit(bytes)) expectSame(streamed(bytes, cuts), expected);
    }
  });

  it('keeps invalid UTF-8 inside a string as U+FFFD, wherever the chunks split it', () => {
    // A truncated 3-byte sequence before an escape, a stray continuation byte, a 4-byte one cut short.
    const bytes = Uint8Array.from([
      0x5b, 0x22, 0xe3, 0x81, 0x5c, 0x6e, 0x80, 0x22, 0x2c, 0x22, 0xf0, 0x9f, 0x98, 0x22, 0x5d,
    ]);
    const expected = reference(bytes);
    expect(expected).toEqual({ ok: [`${FFFD}\n${FFFD}`, FFFD] });
    for (const cuts of everySplit(bytes)) expectSame(streamed(bytes, cuts), expected);
  });

  it('makes "__proto__" an own property, as JSON.parse does, and keeps key order', () => {
    const parsed = parseInPieces(
      encodeUtf8('{"b":1,"__proto__":{"polluted":true},"a":2,"b":3,"1":4}'),
      [5, 17],
    ) as Record<string, unknown>;
    expect(Object.getPrototypeOf(parsed)).toBe(Object.prototype);
    expect(Object.keys(parsed)).toEqual(['1', 'b', '__proto__', 'a']);
    expect(parsed['b']).toBe(3);
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });

  it('parses deep nesting without recursion', () => {
    const depth = 200_000;
    const bytes = encodeUtf8('['.repeat(depth) + ']'.repeat(depth));
    let value = parseInPieces(bytes, [depth - 1, depth + 1]);
    let levels = 0;
    while (Array.isArray(value) && value.length > 0) {
      value = value[0];
      levels++;
    }
    expect(levels).toBe(depth - 1);
  });

  it.each([
    [''],
    ['   '],
    ['{"a":1,}'],
    ['[1,]'],
    ['[01]'],
    ['[1.]'],
    ['[-]'],
    ['[.5]'],
    ['tru'],
    ['nul'],
    ['"abc'],
    ['"a\tb"'],
    ['"\\x"'],
    ['"\\u12G4"'],
    [`${BOM}{}`],
    ['{} {}'],
    ['{"a" 1}'],
    ['{1:2}'],
    ['[1}'],
    ['{"a":1]'],
    [']'],
    ['1 2'],
  ])('refuses %j', (text) => {
    const bytes = encodeUtf8(text);
    expect(reference(bytes)).toEqual({ err: true });
    for (const cuts of everySplit(bytes)) {
      expect(() => parseInPieces(bytes, cuts)).toThrow(SyntaxError);
    }
  });

  it('fails as soon as the bytes cannot be JSON, without waiting for the end', () => {
    const parser = createJsonStreamParser();
    parser.push(encodeUtf8('{"state":{"cards":['));
    expect(() => parser.push(encodeUtf8('1,x'))).toThrow(/byte 21/);
  });
});

describe('runs past the engine argument limit (~65k in JavaScriptCore, ~125k in V8)', () => {
  const RUN = 200_000;
  /** One chunk, chunks splitting the run, and 4096-byte slice boundaries off by one. */
  const cutsFor = (length: number) => [[], [1, 70_000, 140_001], [4095, 4096, 4097, length - 1]];

  it.each([
    ['a long integer', `[${'9'.repeat(RUN)}]`],
    ['a long fraction and exponent', `{"n":-0.${'1'.repeat(RUN)}e-${'0'.repeat(RUN)}5}`],
    ['a long ASCII string', `["${'x'.repeat(RUN)}"]`],
  ])('parses %s as JSON.parse does', (_label, text) => {
    const bytes = encodeUtf8(text);
    const expected = reference(bytes);
    expect('ok' in expected).toBe(true);
    for (const cuts of cutsFor(bytes.byteLength)) expectSame(streamed(bytes, cuts), expected);
  });

  it.each([
    ['leading zeros', `[0${'0'.repeat(RUN)}1]`],
    ['two decimal points', `[1.${'2'.repeat(RUN)}.3]`],
    ['a dangling exponent', `[${'7'.repeat(RUN)}e]`],
    ['signs and digits mixed', `[${'1-+'.repeat(RUN / 3)}]`],
  ])('refuses a long run with %s as JSON.parse does', (_label, text) => {
    const bytes = encodeUtf8(text);
    expect(reference(bytes)).toEqual({ err: true });
    for (const cuts of cutsFor(bytes.byteLength)) {
      expect(() => parseInPieces(bytes, cuts)).toThrow(SyntaxError);
    }
  });
});
