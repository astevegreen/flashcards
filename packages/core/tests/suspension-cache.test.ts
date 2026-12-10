import { describe, expect, it } from 'vitest';
import { RegisterMap } from '../src/events/register-map.ts';
import { createEmptyState } from '../src/events/replay.ts';
import { deserializeCollectionState, serializeCollectionState } from '../src/events/snapshot.ts';
import {
  applySuspensionRegister,
  listSuspendedCardIds,
  suspendRegisterKey,
} from '../src/events/suspension.ts';

const HLC_1 = '000000001000:0000:dev-a';
const HLC_2 = '000000002000:0000:dev-a';

describe('suspended-card cache', () => {
  it('sees a new suspend register after a delete keeps the size the same', () => {
    const { fieldHlcs } = createEmptyState();
    fieldHlcs.set('deck:d1:name', HLC_1);
    applySuspensionRegister(fieldHlcs, 'CardSuspended', { card_id: 'c1' }, HLC_1);
    expect([...listSuspendedCardIds(fieldHlcs)]).toEqual(['c1']);

    const size = fieldHlcs.size;
    fieldHlcs.delete('deck:d1:name');
    applySuspensionRegister(fieldHlcs, 'CardSuspended', { card_id: 'c2' }, HLC_2);
    expect(fieldHlcs.size).toBe(size);
    expect([...listSuspendedCardIds(fieldHlcs)]).toEqual(['c1', 'c2']);
  });

  it('drops a candidate whose register a delete removed, when an add keeps the size', () => {
    const { fieldHlcs } = createEmptyState();
    applySuspensionRegister(fieldHlcs, 'CardSuspended', { card_id: 'c1' }, HLC_1);
    expect([...listSuspendedCardIds(fieldHlcs)]).toEqual(['c1']);
    fieldHlcs.delete(suspendRegisterKey('c1'));
    fieldHlcs.set('deck:d1:name', HLC_2);
    expect(listSuspendedCardIds(fieldHlcs).size).toBe(0);
  });

  it('sees a clear then the same number of new registers', () => {
    const { fieldHlcs } = createEmptyState();
    applySuspensionRegister(fieldHlcs, 'CardSuspended', { card_id: 'c1' }, HLC_1);
    expect([...listSuspendedCardIds(fieldHlcs)]).toEqual(['c1']);
    fieldHlcs.clear();
    applySuspensionRegister(fieldHlcs, 'CardSuspended', { card_id: 'c2' }, HLC_1);
    expect([...listSuspendedCardIds(fieldHlcs)]).toEqual(['c2']);
  });

  it('a hydrated state counts deletes too', () => {
    const state = createEmptyState();
    state.fieldHlcs.set('deck:d1:name', HLC_1);
    const { fieldHlcs } = deserializeCollectionState(serializeCollectionState(state));
    expect(fieldHlcs).toBeInstanceOf(RegisterMap);
    expect(listSuspendedCardIds(fieldHlcs).size).toBe(0);
    fieldHlcs.delete('deck:d1:name');
    applySuspensionRegister(fieldHlcs, 'CardSuspended', { card_id: 'c1' }, HLC_1);
    expect([...listSuspendedCardIds(fieldHlcs)]).toEqual(['c1']);
  });

  it('counts only deletes that removed a key; set costs nothing extra', () => {
    const registers = new RegisterMap([['a', HLC_1]]);
    registers.delete('missing');
    registers.set('b', HLC_1);
    registers.set('a', HLC_2);
    expect(registers.deletions).toBe(0);
    registers.delete('a');
    new RegisterMap().clear();
    expect(registers.deletions).toBe(1);
  });

  it('a plain Map (hand-built state) still refreshes when its size changes', () => {
    const fieldHlcs = new Map<string, string>();
    expect(listSuspendedCardIds(fieldHlcs).size).toBe(0);
    applySuspensionRegister(fieldHlcs, 'CardSuspended', { card_id: 'c1' }, HLC_1);
    expect([...listSuspendedCardIds(fieldHlcs)]).toEqual(['c1']);
  });
});
