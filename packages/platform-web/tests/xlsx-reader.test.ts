import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { XlsxArchiveError } from '@flash/core/xlsx-archive';
import { unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { readXlsxFirstSheet, readXlsxWorkbook } from '../src/sources/xlsx-reader.ts';

const FIXTURE = fileURLToPath(
  new URL('../../../tests/fixtures/bring/korean-words.xlsx', import.meta.url),
);

function workbook(extra: Record<string, Uint8Array> = {}): Uint8Array {
  return zipSync({ ...unzipSync(readFileSync(FIXTURE)), ...extra }, { level: 9 });
}

describe('xlsx-reader checks every workbook under the archive caps (§13)', () => {
  it('reads a workbook, extra parts and all', async () => {
    const bytes = workbook({ 'xl/media/image1.png': new Uint8Array(2048).fill(1) });
    const [sheet] = await readXlsxWorkbook(bytes);
    expect(sheet?.rows.slice(0, 2)).toEqual([
      ['단어', '뜻', '예문', '주제'],
      ['사과', 'apple', '사과를 먹어요.', 'food'],
    ]);
    expect(await readXlsxFirstSheet(bytes)).toHaveLength(3);
  });

  it('refuses a zip bomb before the Excel reader sees it, on both readers', async () => {
    // 60 MB of zeros deflates to about 60 KB: past the 50 MB a part cap.
    const bomb = workbook({ 'xl/media/image1.png': new Uint8Array(60 * 1024 * 1024) });
    expect(bomb.byteLength).toBeLessThan(1024 * 1024);
    await expect(readXlsxWorkbook(bomb)).rejects.toBeInstanceOf(XlsxArchiveError);
    await expect(readXlsxFirstSheet(bomb)).rejects.toThrow(/too large or unsafe to read/);
  });
});
