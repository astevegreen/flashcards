import { zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { createTauriPlatform, type TauriFsBridge } from '../src/index.ts';
import { memoryTauriDb } from './support/memory-tauri-db.ts';

const utf8 = (s: string) => new TextEncoder().encode(s);
const xmlText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

type Cell = string | number;

/** A minimal `.xlsx` with one worksheet per entry, written here so no binary fixture is needed. */
function buildWorkbook(sheets: ReadonlyArray<{ name: string; rows: Cell[][] }>): Uint8Array {
  const sheetXml = (rows: Cell[][]) =>
    rows
      .map((cells, r) => {
        const xml = cells
          .map((v, c) => {
            const ref = `${String.fromCodePoint(65 + c)}${r + 1}`;
            return typeof v === 'number'
              ? `<c r="${ref}"><v>${v}</v></c>`
              : `<c r="${ref}" t="inlineStr"><is><t>${xmlText(v)}</t></is></c>`;
          })
          .join('');
        return `<row r="${r + 1}">${xml}</row>`;
      })
      .join('');
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': utf8(
      '<?xml version="1.0" encoding="UTF-8"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        sheets
          .map(
            (_, i) =>
              `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
          )
          .join('') +
        '</Types>',
    ),
    '_rels/.rels': utf8(
      '<?xml version="1.0" encoding="UTF-8"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
        '</Relationships>',
    ),
    'xl/workbook.xml': utf8(
      '<?xml version="1.0" encoding="UTF-8"?>' +
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
        sheets
          .map((s, i) => `<sheet name="${xmlText(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
          .join('') +
        '</sheets></workbook>',
    ),
    'xl/_rels/workbook.xml.rels': utf8(
      '<?xml version="1.0" encoding="UTF-8"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        sheets
          .map(
            (_, i) =>
              `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
          )
          .join('') +
        '</Relationships>',
    ),
  };
  sheets.forEach((s, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = utf8(
      '<?xml version="1.0" encoding="UTF-8"?>' +
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
        `<sheetData>${sheetXml(s.rows)}</sheetData></worksheet>`,
    );
  });
  return zipSync(files);
}

const NOUNS = [
  ['Word', 'Meaning'],
  ['나무', 'tree'],
  ['물', 'water'],
];
const VERBS: Cell[][] = [
  ['Word', 'Meaning', 'Level'],
  ['먹다', 'to eat', 1],
];

function folderBridge(files: Map<string, Uint8Array>): TauriFsBridge {
  return {
    pickDirectory: async () => ({ path: '/decks', name: 'Decks' }),
    listDirectoryFiles: async (root) =>
      [...files.keys()]
        .filter((k) => k.startsWith(`${root}/`))
        .map((abs) => {
          const rel = abs.slice(root.length + 1);
          return {
            relativePath: rel,
            name: rel,
            size: files.get(abs)?.byteLength ?? 0,
            lastModified: 1,
          };
        }),
    readFileBytes: async (abs) => files.get(abs) ?? new Uint8Array(),
    writeFileBytes: async () => undefined,
    moveFile: async () => undefined,
  };
}

describe('desktop folder Excel files', () => {
  it('reads every sheet of a linked-folder workbook, and the first sheet alone', async () => {
    const book = buildWorkbook([
      { name: 'Nouns', rows: NOUNS },
      { name: 'Verbs', rows: VERBS },
    ]);
    const platform = createTauriPlatform({
      sqlDb: memoryTauriDb(),
      deviceId: 'tauri-pc-1',
      fsBridge: folderBridge(new Map([['/decks/korean.xlsx', book]])),
    });
    const folder = await platform.getLocalFolderSources();
    // A device that can't read Excel says so; the desktop now can.
    expect(folder.canParseXlsx?.() ?? true).toBe(true);
    expect(folder.parseXlsxSheets).toBeTypeOf('function');

    const picked = await folder.pickFolder();
    const id = picked?.id ?? '';
    expect((await folder.listFolderFiles(id)).map((f) => [f.relativePath, f.kind])).toEqual([
      ['korean.xlsx', 'xlsx'],
    ]);
    const bytes = await folder.readFileBytes(id, 'korean.xlsx');

    expect(await folder.parseXlsxSheets?.(bytes)).toEqual([
      { name: 'Nouns', rows: NOUNS },
      { name: 'Verbs', rows: [VERBS[0], ['먹다', 'to eat', '1']] },
    ]);
    expect(await folder.parseXlsxBytes(bytes)).toEqual(NOUNS);
  });

  it('reads a cloud-downloaded workbook through the same adapter (linked OneDrive/Dropbox/Drive files)', async () => {
    // `readCloudTable` and `readLinkedWorkbook` in @flash/ui ask `getLocalFolderSources()` to parse
    // the downloaded bytes, so this works with no folder linked and no filesystem bridge.
    const platform = createTauriPlatform({ sqlDb: memoryTauriDb(), deviceId: 'tauri-pc-2' });
    const folder = await platform.getLocalFolderSources();
    const book = buildWorkbook([
      { name: 'Only', rows: NOUNS },
      { name: 'Empty', rows: [] },
    ]);
    const sheets = await folder.parseXlsxSheets?.(book);
    expect(sheets?.map((s) => s.name)).toEqual(['Only', 'Empty']);
    expect(sheets?.[0]?.rows).toEqual(NOUNS);
  });

  it('rejects bytes that are not a workbook', async () => {
    const platform = createTauriPlatform({ sqlDb: memoryTauriDb(), deviceId: 'tauri-pc-3' });
    const folder = await platform.getLocalFolderSources();
    await expect(folder.parseXlsxSheets?.(utf8('Word,Meaning\n'))).rejects.toThrow();
  });
});
