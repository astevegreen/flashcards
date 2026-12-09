/**
 * The one `.xlsx` reader, shared by the web folder adapter and the Tauri desktop shell (whose
 * webview runs it as-is). `read-excel-file` is imported on first use only, so it never enters the
 * initial study-screen bundle (§8).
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

/** The workbook's first sheet as text cells. */
export async function readXlsxFirstSheet(bytes: Uint8Array): Promise<string[][]> {
  const { readSheet } = await import('read-excel-file/universal');
  const rows = await readSheet(bytes);
  return rows.map((row) => row.map(xlsxCellToString));
}

/** Every sheet of the workbook, in workbook order, as text cells. */
export async function readXlsxWorkbook(bytes: Uint8Array): Promise<XlsxWorkbookSheet[]> {
  const { default: readXlsxFile } = await import('read-excel-file/universal');
  const sheets = await readXlsxFile(bytes);
  return sheets.map(({ sheet, data }) => ({
    name: sheet,
    rows: data.map((row) => row.map(xlsxCellToString)),
  }));
}
