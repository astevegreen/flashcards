import { describe, expect, it } from 'vitest';
import { compareCodeUnits } from '../src/compare.ts';
import { RegisterMap } from '../src/events/register-map.ts';
import { createEmptyState } from '../src/events/replay.ts';
import { deserializeCollectionState, serializeCollectionState } from '../src/events/snapshot.ts';
import {
  applyTagAddRegisters,
  noteHasTagAdds,
  recordTagAddKeys,
  tagAddIndex,
  tagAddRegisterKey,
} from '../src/events/tag-adds.ts';

const HLC_1 = '000000001000:0000:dev-a';
const HLC_2 = '000000002000:0000:dev-a';

describe('tag-add index', () => {
  it('drops a note whose only add register a delete removed', () => {
    const state = createEmptyState();
    applyTagAddRegisters(state, { note_id: 'n1', tags: ['leech'] }, HLC_1);
    expect(noteHasTagAdds(state, 'n1')).toBe(true);
    state.fieldHlcs.delete(tagAddRegisterKey('n1', 'leech'));
    expect(noteHasTagAdds(state, 'n1')).toBe(false);
  });

  it('sees a delete followed by an add that keeps the size the same', () => {
    const state = createEmptyState();
    applyTagAddRegisters(state, { note_id: 'n1', tags: ['leech', 'hard'] }, HLC_1);
    expect([...(tagAddIndex(state).get('n1') ?? [])].sort(compareCodeUnits)).toEqual([
      'hard',
      'leech',
    ]);
    const size = state.fieldHlcs.size;
    state.fieldHlcs.delete(tagAddRegisterKey('n1', 'hard'));
    // Written straight into the registry (as a Worker patch does), then recorded.
    state.fieldHlcs.set(tagAddRegisterKey('n2', 'leech'), HLC_2);
    recordTagAddKeys(state, [tagAddRegisterKey('n2', 'leech')]);
    expect(state.fieldHlcs.size).toBe(size);
    expect([...(tagAddIndex(state).get('n1') ?? [])]).toEqual(['leech']);
    expect([...(tagAddIndex(state).get('n2') ?? [])]).toEqual(['leech']);
  });

  it('sees a clear of the registry', () => {
    const state = createEmptyState();
    applyTagAddRegisters(state, { note_id: 'n1', tags: ['leech'] }, HLC_1);
    expect(noteHasTagAdds(state, 'n1')).toBe(true);
    state.fieldHlcs.clear();
    expect(noteHasTagAdds(state, 'n1')).toBe(false);
  });

  it('a hydrated state (index seeded from the snapshot scan) sees a delete too', () => {
    const state = createEmptyState();
    applyTagAddRegisters(state, { note_id: 'n1', tags: ['leech'] }, HLC_1);
    const hydrated = deserializeCollectionState(serializeCollectionState(state));
    expect(hydrated.fieldHlcs).toBeInstanceOf(RegisterMap);
    expect(noteHasTagAdds(hydrated, 'n1')).toBe(true);
    hydrated.fieldHlcs.delete(tagAddRegisterKey('n1', 'leech'));
    expect(noteHasTagAdds(hydrated, 'n1')).toBe(false);
  });

  it('rebuilds when the state gets another registry map', () => {
    const state = createEmptyState();
    applyTagAddRegisters(state, { note_id: 'n1', tags: ['leech'] }, HLC_1);
    expect(noteHasTagAdds(state, 'n1')).toBe(true);
    state.fieldHlcs = new RegisterMap([[tagAddRegisterKey('n2', 'leech'), HLC_2]]);
    expect(noteHasTagAdds(state, 'n1')).toBe(false);
    expect(noteHasTagAdds(state, 'n2')).toBe(true);
  });
});
