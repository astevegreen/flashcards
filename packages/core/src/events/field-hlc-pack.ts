/**
 * `fieldHlcs` in a local snapshot packed by `<kind>:<id>` prefix groups + HLC dictionary
 * (perf plan item 6).
 *
 * One `NoteUpserted` writes ~6 registers sharing the same `note:<uuid>` prefix and identical HLC.
 * Grouping prefixes and indexing suffixes + packed HLCs shrinks `fieldHlcs` ~4x in storage and
 * Capacitor SQLite bridge chunks while round-tripping every possible string key/value losslessly.
 */
import { compareCodeUnits } from '../compare.ts';
import {
  StringDict,
  formatPackedHlc,
  indexesFit,
  isInt,
  parseCanonicalHlc,
  sortIfNeeded,
} from './pack-util.ts';

/**
 * Sentinel value in `suffixIdx` meaning the key has fewer than two colons (`key === prefix`).
 * Real suffixes occupy indices `1..suffixes.length`, so even empty or `\0` suffixes stay lossless.
 */
const NO_SUFFIX = 0;

/** Each column's typed-array constructor. */
export const FIELD_HLC_COLUMNS = {
  groupLen: Uint32Array,
  suffixIdx: Uint32Array,
  hlcIdx: Uint32Array,
  hlcWall: Float64Array,
  hlcCounter: Uint16Array,
  hlcDevice: Uint16Array,
} as const;

export type FieldHlcColumns = {
  [K in keyof typeof FIELD_HLC_COLUMNS]: InstanceType<(typeof FIELD_HLC_COLUMNS)[K]>;
};

export const FIELD_HLC_COLUMN_NAMES = Object.keys(FIELD_HLC_COLUMNS) as (keyof FieldHlcColumns)[];

/** Structured-cloneable packed representation of `CollectionState.fieldHlcs`. */
export interface PackedFieldHlcs {
  prefixes: string[];
  suffixes: string[];
  devices: string[];
  /** `[hlcIndex, rawHlc]` for HLCs that do not match the canonical `<12hex>-<4hex>-<device>` form. */
  rawHlcs: [index: number, hlc: string][];
  columns: FieldHlcColumns;
}

function packHlcDictionary(hlcValues: readonly string[]) {
  const uniqueCount = hlcValues.length;
  const hlcWall = new Float64Array(uniqueCount);
  const hlcCounter = new Uint16Array(uniqueCount);
  const hlcDevice = new Uint16Array(uniqueCount);
  const devices = new StringDict([], 1 << 16);
  const rawHlcs: PackedFieldHlcs['rawHlcs'] = [];

  for (let i = 0; i < uniqueCount; i++) {
    const h = hlcValues[i] as string;
    const parsed = parseCanonicalHlc(h);
    const devIdx = parsed ? devices.indexOf(parsed.device) : -1;
    if (parsed && devIdx >= 0) {
      hlcWall[i] = parsed.wall;
      hlcCounter[i] = parsed.counter;
      hlcDevice[i] = devIdx;
    } else {
      rawHlcs.push([i, h]);
    }
  }
  return { devices: devices.values, rawHlcs, hlcWall, hlcCounter, hlcDevice };
}

/** Packs `fieldHlcs` into prefix groups + suffix & HLC dictionaries in sorted key order. */
export function packFieldHlcs(fieldHlcs: ReadonlyMap<string, string>): PackedFieldHlcs {
  const keys = sortIfNeeded([...fieldHlcs.keys()], compareCodeUnits);
  const count = keys.length;
  const prefixes: string[] = [];
  const groupLens: number[] = [];
  const suffixes = new StringDict([], 0xffffffff);
  const suffixIdx = new Uint32Array(count);
  const hlcs = new StringDict([], 0xffffffff);
  const hlcIdx = new Uint32Array(count);

  let lastPrefix = '';
  let currentGroupLen = 0;
  for (let i = 0; i < count; i++) {
    const key = keys[i] as string;
    const hlc = fieldHlcs.get(key) as string;
    const firstColon = key.indexOf(':');
    const secondColon = firstColon < 0 ? -1 : key.indexOf(':', firstColon + 1);
    const prefix = secondColon < 0 ? key : key.slice(0, secondColon);
    if (prefixes.length === 0 || prefix !== lastPrefix) {
      if (prefixes.length > 0) groupLens.push(currentGroupLen);
      prefixes.push(prefix);
      currentGroupLen = 1;
      lastPrefix = prefix;
    } else {
      currentGroupLen += 1;
    }
    suffixIdx[i] = secondColon < 0 ? NO_SUFFIX : suffixes.indexOf(key.slice(secondColon + 1)) + 1;
    hlcIdx[i] = hlcs.indexOf(hlc);
  }
  if (prefixes.length > 0) groupLens.push(currentGroupLen);

  const { devices, rawHlcs, hlcWall, hlcCounter, hlcDevice } = packHlcDictionary(hlcs.values);

  return {
    prefixes,
    suffixes: suffixes.values,
    devices,
    rawHlcs,
    columns: {
      groupLen: Uint32Array.from(groupLens),
      suffixIdx,
      hlcIdx,
      hlcWall,
      hlcCounter,
      hlcDevice,
    },
  };
}

/** Validates structural integrity of `packed` before hydration. */
export function packedFieldHlcsIntact(packed: PackedFieldHlcs): boolean {
  if (!packed || typeof packed !== 'object') return false;
  const { prefixes, suffixes, devices, rawHlcs, columns } = packed;
  if (
    !Array.isArray(prefixes) ||
    !Array.isArray(suffixes) ||
    !Array.isArray(devices) ||
    !Array.isArray(rawHlcs) ||
    !columns
  ) {
    return false;
  }
  if (!FIELD_HLC_COLUMN_NAMES.every((name) => columns[name] instanceof FIELD_HLC_COLUMNS[name])) {
    return false;
  }
  if (columns.groupLen.length !== prefixes.length) return false;
  const entryCount = columns.suffixIdx.length;
  if (columns.hlcIdx.length !== entryCount) return false;
  let sum = 0;
  for (const len of columns.groupLen) sum += len;
  if (sum !== entryCount) return false;
  const uniqueCount = columns.hlcWall.length;
  if (columns.hlcCounter.length !== uniqueCount || columns.hlcDevice.length !== uniqueCount) {
    return false;
  }
  let prevRaw = -1;
  for (const entry of rawHlcs) {
    if (
      !Array.isArray(entry) ||
      !isInt(entry[0], prevRaw + 1, uniqueCount - 1) ||
      typeof entry[1] !== 'string'
    ) {
      return false;
    }
    prevRaw = entry[0];
  }
  return (
    // Suffixes are numbered from 1 (`NO_SUFFIX` is 0).
    indexesFit(columns.suffixIdx, suffixes.length + 1) &&
    indexesFit(columns.hlcIdx, uniqueCount) &&
    indexesFit(columns.hlcDevice, devices.length, rawHlcs.length)
  );
}

/** Streams unpacked `[key, hlc]` pairs in sorted key order to `visit` (zero intermediate Record). */
export function forEachUnpackedFieldHlc(
  packed: PackedFieldHlcs,
  visit: (key: string, hlc: string) => void,
): void {
  const { prefixes, suffixes, devices, rawHlcs, columns: c } = packed;
  const uniqueCount = c.hlcWall.length;
  const hlcDict = new Array<string>(uniqueCount);
  let rawPos = 0;
  for (let i = 0; i < uniqueCount; i++) {
    const rawEntry = rawHlcs[rawPos];
    if (rawEntry?.[0] === i) {
      rawPos += 1;
      hlcDict[i] = rawEntry[1];
    } else {
      hlcDict[i] = formatPackedHlc(
        c.hlcWall[i] ?? 0,
        c.hlcCounter[i] ?? 0,
        devices[c.hlcDevice[i] ?? 0] ?? '',
      );
    }
  }
  let entry = 0;
  for (let g = 0; g < prefixes.length; g++) {
    const prefix = prefixes[g] as string;
    const len = c.groupLen[g] ?? 0;
    for (let k = 0; k < len; k++, entry++) {
      const sIdx = c.suffixIdx[entry] ?? 0;
      const key = sIdx === NO_SUFFIX ? prefix : `${prefix}:${suffixes[sIdx - 1] ?? ''}`;
      visit(key, hlcDict[c.hlcIdx[entry] ?? 0] ?? '');
    }
  }
}
