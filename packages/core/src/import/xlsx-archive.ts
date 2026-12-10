import { zipSync, type Zippable } from 'fflate';
import { safeUnzip, type ArchiveErrorFactory, type ArchiveLimits } from './safe-unzip.ts';

/**
 * An untrusted `.xlsx` is a zip archive (§13). The Excel reader (`read-excel-file`) unzips it
 * with fflate's `unzip()`, which has no size cap, and inflates big entries in a `blob:` Worker
 * that the CSP (`worker-src 'self'`) refuses. So every workbook goes through `safeUnzip` under
 * the caps below first, and the reader gets back only the parts it reads (`.xml`, `.xml.rels`),
 * re-zipped uncompressed (stored): nothing left to inflate, so no Worker and no second bomb.
 */

/**
 * Caps for one workbook. A real deck sheet is well under them: 20,000 rows of a few columns is
 * about 5 MB of sheet XML, and a workbook has tens of parts (hundreds with embedded pictures).
 * - 2,000 entries: room for many sheets and pictures, far below a zip of empty files.
 * - 50 MB a part: ten times the biggest sheet XML a deck makes.
 * - 100 MB inflated in all: two such parts, plus pictures; the parts kept for the reader are
 *   copied once more while re-zipping, so peak memory stays a few hundred MB at most.
 * - 50 MB compressed: a workbook bigger than that is mostly pictures, which no deck reads.
 */
export const XLSX_ARCHIVE_LIMITS: ArchiveLimits = {
  maxFiles: 2_000,
  maxSingleFileBytes: 50 * 1024 * 1024,
  maxTotalUncompressedBytes: 100 * 1024 * 1024,
  maxCompressedBytes: 50 * 1024 * 1024,
};

/** Why a workbook was refused: `unsafe` (a cap or unsafe path) or `invalid` (not a readable zip). */
export class XlsxArchiveError extends Error {
  readonly code: 'unsafe' | 'invalid';

  constructor(code: 'unsafe' | 'invalid', message: string) {
    super(message);
    this.name = 'XlsxArchiveError';
    this.code = code;
  }
}

const XLSX_ARCHIVE_ERRORS: ArchiveErrorFactory = {
  security: (message) =>
    new XlsxArchiveError(
      'unsafe',
      `This Excel file is too large or unsafe to read: ${message} Save it as CSV and use that instead.`,
    ),
  invalid: (message) =>
    new XlsxArchiveError('invalid', `This is not a readable Excel file (${message}).`),
};

/** The parts `read-excel-file` reads (`.xml`, `.xml.rels`; `.rels` kept too); it skips the rest. */
function readerPart(name: string): boolean {
  return name.endsWith('.xml') || name.endsWith('.rels');
}

/**
 * Checks an untrusted `.xlsx` under {@link XLSX_ARCHIVE_LIMITS} and returns the archive to hand
 * the Excel reader: its `.xml` and `.xml.rels` parts, stored uncompressed. Throws
 * {@link XlsxArchiveError} when a cap is crossed or the archive can't be read.
 */
export function prepareXlsxArchive(
  bytes: Uint8Array,
  limits: ArchiveLimits = XLSX_ARCHIVE_LIMITS,
): Uint8Array {
  const entries = safeUnzip(bytes, limits, XLSX_ARCHIVE_ERRORS, 'Excel file');
  const kept: Zippable = {};
  for (const [name, data] of entries) {
    if (readerPart(name)) kept[name] = data;
  }
  // A file that isn't a zip at all streams no entries rather than failing.
  if (Object.keys(kept).length === 0) throw XLSX_ARCHIVE_ERRORS.invalid('it holds no workbook');
  return zipSync(kept, { level: 0 });
}
