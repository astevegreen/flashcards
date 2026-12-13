import { describe, expect, it } from 'vitest';
import { decodeText, decodeTextOrThrow } from '../src/sources/decodeText.ts';
import {
  CP1252_BYTES,
  SHIFT_JIS_BYTES,
  utf16Bytes,
  utf8BomBytes,
} from './helpers/text-encoding-fixtures.ts';

describe('decodeText', () => {
  it('reads UTF-16LE and UTF-16BE by their byte order mark', () => {
    for (const order of ['le', 'be'] as const) {
      const res = decodeText(utf16Bytes('Front\tBack\r\n日本語\t意味\r\n', order), 'cards.txt');
      expect(res).toEqual({
        ok: true,
        text: 'Front\tBack\r\n日本語\t意味\r\n',
        encoding: order === 'le' ? 'utf-16le' : 'utf-16be',
        bom: true,
        lineEnding: '\r\n',
      });
    }
  });

  it('reads UTF-8 and remembers its byte order mark and line ending', () => {
    const plain = decodeText(new TextEncoder().encode('a,b\n한국어,뜻\n'), 'x.csv');
    expect(plain).toMatchObject({
      ok: true,
      text: 'a,b\n한국어,뜻\n',
      bom: false,
      lineEnding: '\n',
    });
    const withBom = utf8BomBytes('a,b\r\n');
    expect(decodeTextOrThrow(withBom, 'x.csv')).toEqual({
      text: 'a,b\r\n',
      encoding: 'utf-8',
      bom: true,
      lineEnding: '\r\n',
    });
  });

  it('refuses Shift_JIS and cp1252 with the encoding message naming the file', () => {
    for (const [bytes, name] of [
      [SHIFT_JIS_BYTES, 'vocab.csv'],
      [CP1252_BYTES, 'french.csv'],
    ] as const) {
      const res = decodeText(bytes, name);
      expect(res.ok).toBe(false);
      if (res.ok) continue;
      expect(res.message).toContain(`"${name}"`);
      expect(res.message).toContain('CSV UTF-8');
      expect(() => decodeTextOrThrow(bytes, name)).toThrow(res.message);
    }
  });
});
