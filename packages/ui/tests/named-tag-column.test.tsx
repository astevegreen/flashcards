// @vitest-environment happy-dom
// A column of tags keeps its name ("Tag under “Lesson”") or becomes plain tags, as the user picks,
// and a file linked before names were kept opens on the plain choice it was linked with.
import { BUILTIN_NOTE_TYPES, type Deck, type SourceColumnMapping } from '@flash/core';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import LinkedFileMapping from '../src/sources/LinkedFileMapping.tsx';
import { must } from './helpers/app-harness.tsx';

vi.mock('../src/state/AppContext.tsx', () => ({
  useApp: () => ({ state: { noteTypes: new Map(BUILTIN_NOTE_TYPES.map((nt) => [nt.id, nt])) } }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const GRID = [
  ['Word', 'Meaning', 'Lesson'],
  ['나무', 'tree', '3'],
  ['물', 'water', '4'],
];

let root: Root | undefined;
let host: HTMLElement | undefined;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
});

function mount(columnMap?: SourceColumnMapping[]) {
  const onLink = vi.fn();
  const existingDeck = columnMap
    ? ({
        name: 'Words',
        note_type_id: 'preset:vocab-ko',
        source: { column_map: columnMap },
      } as unknown as Deck)
    : undefined;
  const el = document.createElement('div');
  host = el;
  document.body.append(el);
  root = createRoot(el);
  act(() =>
    root?.render(
      <LinkedFileMapping
        fileName="words.csv"
        grid={GRID}
        existingDeck={existingDeck}
        busy={false}
        testIdPrefix="test"
        onLink={onLink}
        onCancel={() => {}}
      />,
    ),
  );
  const select = must(
    el.querySelector<HTMLSelectElement>('select[aria-label="Where the column “Lesson” goes"]'),
    'the Lesson column',
  );
  const link = () => {
    act(() =>
      must(
        el.querySelector<HTMLButtonElement>('[data-testid="test-link-confirm-btn"]'),
        'Link',
      ).click(),
    );
    return onLink.mock.calls[0]?.[0].columnMap[2];
  };
  return { select, link };
}

describe('a tag column in the mapping step', () => {
  it('keeps its name by default', () => {
    const { select, link } = mount();
    expect(select.selectedOptions[0]?.textContent).toBe('Tag under “Lesson”');
    expect(link()).toEqual({ header: 'Lesson', target: 'tags', tag_parent: 'Lesson' });
  });

  it('can become plain tags', () => {
    const { select, link } = mount();
    act(() => {
      select.value = 'tags';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(select.selectedOptions[0]?.textContent).toBe('Tag');
    expect(link()).toEqual({ header: 'Lesson', target: 'tags' });
  });

  it('opens on plain tags for a file linked that way, with the named choice on offer', () => {
    const { select } = mount([
      { header: 'Word', target: 'field', field: 'word' },
      { header: 'Meaning', target: 'field', field: 'meaning' },
      { header: 'Lesson', target: 'tags' },
    ] as SourceColumnMapping[]);
    expect(select.selectedOptions[0]?.textContent).toBe('Tag');
    expect([...select.options].map((o) => o.textContent)).toContain('Tag under “Lesson”');
  });
});
