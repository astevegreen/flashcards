import { unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  prepareXlsxArchive,
  XLSX_ARCHIVE_LIMITS,
  XlsxArchiveError,
} from '../src/import/xlsx-archive.ts';
import { compareCodeUnits, encodeUtf8 } from '../src/index.ts';

const MB = 1024 * 1024;

const WORKBOOK_PARTS = {
  '[Content_Types].xml': encodeUtf8('<Types/>'),
  '_rels/.rels': encodeUtf8('<Relationships/>'),
  'xl/workbook.xml': encodeUtf8('<workbook/>'),
  'xl/_rels/workbook.xml.rels': encodeUtf8('<Relationships/>'),
  'xl/worksheets/sheet1.xml': encodeUtf8('<worksheet><sheetData/></worksheet>'),
};

function refusal(run: () => unknown): XlsxArchiveError {
  try {
    run();
  } catch (err) {
    expect(err).toBeInstanceOf(XlsxArchiveError);
    return err as XlsxArchiveError;
  }
  throw new Error('expected the workbook to be refused');
}

/** Compression method of every local header (0 = stored, 8 = deflate). */
function localHeaderMethods(zip: Uint8Array): number[] {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const methods: number[] = [];
  let offset = 0;
  while (offset + 30 <= zip.byteLength && view.getUint32(offset, true) === 0x04034b50) {
    methods.push(view.getUint16(offset + 8, true));
    const size = view.getUint32(offset + 18, true);
    offset += 30 + view.getUint16(offset + 26, true) + view.getUint16(offset + 28, true) + size;
  }
  return methods;
}

describe('prepareXlsxArchive (.xlsx caps, §13)', () => {
  it('keeps the .xml and .xml.rels parts, stored uncompressed, and drops the rest', () => {
    const input = zipSync(
      { ...WORKBOOK_PARTS, 'xl/media/image1.png': new Uint8Array(1000).fill(7) },
      { level: 9 },
    );
    const out = prepareXlsxArchive(input);
    const parts = unzipSync(out);
    const names = (o: object) => Object.keys(o).sort(compareCodeUnits);
    expect(names(parts)).toEqual(names(WORKBOOK_PARTS));
    expect(parts['xl/worksheets/sheet1.xml']).toEqual(WORKBOOK_PARTS['xl/worksheets/sheet1.xml']);
    expect(localHeaderMethods(out)).toEqual(Object.keys(WORKBOOK_PARTS).map(() => 0));
  });

  it('refuses a high-ratio sheet over the per-part cap under the real caps', () => {
    // 51 MB of one byte deflates to about 50 KB: a 1000:1 bomb, built here rather than committed.
    const bomb = zipSync(
      { ...WORKBOOK_PARTS, 'xl/worksheets/sheet1.xml': new Uint8Array(51 * MB).fill(0x20) },
      { level: 9 },
    );
    expect(bomb.byteLength).toBeLessThan(MB);
    const err = refusal(() => prepareXlsxArchive(bomb));
    expect(err.code).toBe('unsafe');
    expect(err.message).toMatch(/too large or unsafe to read.*Save it as CSV/);
  });

  it('refuses a workbook whose parts together cross the total cap', () => {
    const part = new Uint8Array(4 * MB);
    const bomb = zipSync({ 'a.xml': part, 'b.xml': part, 'c.xml': part }, { level: 9 });
    const limits = { ...XLSX_ARCHIVE_LIMITS, maxTotalUncompressedBytes: 10 * MB };
    expect(refusal(() => prepareXlsxArchive(bomb, limits)).code).toBe('unsafe');
  });

  it('refuses too many entries and an oversized archive', () => {
    const many: Record<string, Uint8Array> = {};
    for (let i = 0; i < 5; i += 1) many[`xl/p${i}.xml`] = new Uint8Array(1);
    const zip = zipSync(many);
    expect(
      refusal(() => prepareXlsxArchive(zip, { ...XLSX_ARCHIVE_LIMITS, maxFiles: 4 })).code,
    ).toBe('unsafe');
    const small = { ...XLSX_ARCHIVE_LIMITS, maxCompressedBytes: zip.byteLength - 1 };
    expect(refusal(() => prepareXlsxArchive(zip, small)).code).toBe('unsafe');
  });

  it('says a file that is not a zip is not a readable Excel file', () => {
    const err = refusal(() => prepareXlsxArchive(encodeUtf8('Front,Back\nhello,world\n')));
    expect(err.code).toBe('invalid');
    expect(err.message).toMatch(/not a readable Excel file/);
  });

  it('caps at 2,000 entries, 50 MB a part, 100 MB inflated and 50 MB compressed', () => {
    expect(XLSX_ARCHIVE_LIMITS).toEqual({
      maxFiles: 2_000,
      maxSingleFileBytes: 50 * MB,
      maxTotalUncompressedBytes: 100 * MB,
      maxCompressedBytes: 50 * MB,
    });
  });
});
