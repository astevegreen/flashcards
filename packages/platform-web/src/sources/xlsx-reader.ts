/**
 * The one `.xlsx` reader, shared by the web folder adapter and the Tauri desktop shell (whose
 * webview runs it as-is). `read-excel-file` is imported on first use only, so it never enters the
 * initial study-screen bundle (§8).
 *
 * Every workbook is checked under the `.xlsx` archive caps first (`prepareXlsxArchive`, §13): the
 * reader's own unzip has no size cap, and inflates big parts in a `blob:` Worker the CSP refuses.
 */

export interface XlsxWorkbookSheet {
  name: string;
  rows: string[][];
}

function xlsxCellToString(cell: unknown): string {
  if (cell === null || cell === undefined) return '';
  if (typeof cell === 'string') return cell;
  if (typeof cell === 'number' || typeof cell === 'boolean') return String(cell);
  if (cell instanceof Date) {
    return Number.isNaN(cell.getTime()) ? '' : cell.toISOString().slice(0, 10);
  }
  return String(cell);
}

/** The capped, stored-only archive the reader gets; throws `XlsxArchiveError` past a cap. */
async function checkedArchive(bytes: Uint8Array): Promise<Uint8Array> {
  const { prepareXlsxArchive } = await import('@flash/core/xlsx-archive');
  return prepareXlsxArchive(bytes);
}

/** The workbook's first sheet as text cells. */
export async function readXlsxFirstSheet(bytes: Uint8Array): Promise<string[][]> {
  const archive = await checkedArchive(bytes);
  const { readSheet } = await import('read-excel-file/universal');
  const rows = await readSheet(archive);
  return rows.map((row) => row.map(xlsxCellToString));
}

/** Every sheet of the workbook, in workbook order, as text cells. */
export async function readXlsxWorkbook(bytes: Uint8Array): Promise<XlsxWorkbookSheet[]> {
  const archive = await checkedArchive(bytes);
  const { default: readXlsxFile } = await import('read-excel-file/universal');
  const sheets = await readXlsxFile(archive);
  return sheets.map(({ sheet, data }) => ({
    name: sheet,
    rows: data.map((row) => row.map(xlsxCellToString)),
  }));
}
