import { compareCodeUnits } from '../compare.ts';
import { compareHlc } from '../hlc.ts';
import type { UnknownEvent } from './types.ts';

/** Total order on events used for LWW: HLC first, event id as the tiebreak. */
export function compareEventOrder(a: UnknownEvent, b: UnknownEvent): number {
  return compareHlc(a.hlc, b.hlc) || compareCodeUnits(a.id, b.id);
}
