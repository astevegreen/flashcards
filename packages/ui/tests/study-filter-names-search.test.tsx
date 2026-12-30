// @vitest-environment happy-dom
// Filter panel fixes: the tag search box, the "Save as set" name built from the choice, and a
// save form whose name follows the filter until the user types their own.
import type { CategoryCount, CategoryCriterion } from '@flash/core';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CategoryPicker, filterTagOptions } from '../src/study/CategoryPicker.tsx';
import { SaveStudySetForm } from '../src/study/StudySetsSection.tsx';
import { studySetDefaultName } from '../src/study/studySetName.ts';
import { mountWithApp, must, typeInto, type Mounted } from './helpers/app-harness.tsx';
import { byTestId, click, teardownMounted } from './helpers/mounted-dom.ts';

let mounted: Mounted | undefined;
afterEach(async () => {
  mounted = await teardownMounted(mounted);
});

const tag = (name: string, noteCount = 1): CategoryCount => ({ tag: name, noteCount });

describe('studySetDefaultName', () => {
  it('names the set after its tags, with the deck first when one is chosen', () => {
    const economy: CategoryCriterion = { mode: 'any', tags: ['economy'] };
    expect(studySetDefaultName({ deckNames: [], categories: economy })).toBe('economy');
    expect(studySetDefaultName({ deckNames: ['Korean sentences'], categories: economy })).toBe(
      'Korean sentences · economy',
    );
  });

  it('reads the match mode into the tag list', () => {
    const tags = ['economy', 'news'];
    expect(studySetDefaultName({ deckNames: [], categories: { mode: 'any', tags } })).toBe(
      'economy, news',
    );
    expect(studySetDefaultName({ deckNames: [], categories: { mode: 'all', tags } })).toBe(
      'economy + news',
    );
    expect(studySetDefaultName({ deckNames: [], categories: { mode: 'none', tags } })).toBe(
      'not economy, news',
    );
  });

  it('shows a tag inside another as the app does, in the notes’ own spelling', () => {
    const labels = new Map([['topic::food', 'Topic::Food']]);
    expect(
      studySetDefaultName({
        deckNames: [],
        categories: { mode: 'any', tags: ['topic::food', 'grammar::particles'] },
        labelOf: (key) => labels.get(key) ?? key,
      }),
    ).toBe('Topic › Food, grammar › particles');
  });

  it('adds a preset after the deck and tags, and falls back when nothing was chosen', () => {
    expect(
      studySetDefaultName({
        deckNames: ['Korean sentences'],
        categories: { mode: 'any', tags: ['economy'] },
        presetName: 'Trouble cards',
      }),
    ).toBe('Korean sentences · economy · Trouble cards');
    expect(studySetDefaultName({ deckNames: [], presetName: 'Trouble cards' })).toBe(
      'Trouble cards',
    );
    expect(studySetDefaultName({ deckNames: ['Hanja'] })).toBe('Hanja');
    expect(studySetDefaultName({ deckNames: [] })).toBe('Filtered cards');
  });

  it('puts chosen card states after the tags', () => {
    expect(
      studySetDefaultName({
        deckNames: ['Hanja'],
        categories: { mode: 'any', tags: ['economy'] },
        stateNames: ['New', 'Due'],
      }),
    ).toBe('Hanja · economy · New, Due');
    expect(studySetDefaultName({ deckNames: [], stateNames: ['Leech'] })).toBe('Leech');
  });

  it('never suggests a name longer than a set may have', () => {
    const tags = Array.from({ length: 40 }, (_, i) => `a-long-tag-name-${i}`);
    const name = studySetDefaultName({ deckNames: [], categories: { mode: 'any', tags } });
    expect(name.length).toBeLessThanOrEqual(80);
    expect(name.endsWith('…')).toBe(true);
  });
});

describe('filterTagOptions', () => {
  const options = [tag('economy'), tag('grammar::particles'), tag('Food'), tag('leech')];

  it('matches a substring anywhere in the tag, case ignored, `::` paths included', () => {
    expect(filterTagOptions(options, 'ECO', new Set()).map((c) => c.tag)).toEqual(['economy']);
    expect(filterTagOptions(options, 'part', new Set()).map((c) => c.tag)).toEqual([
      'grammar::particles',
    ]);
    expect(filterTagOptions(options, 'oo', new Set()).map((c) => c.tag)).toEqual(['Food']);
  });

  it('matches a nested tag typed the way it is shown', () => {
    for (const query of ['grammar › part', 'Grammar::P']) {
      expect(filterTagOptions(options, query, new Set()).map((c) => c.tag)).toEqual([
        'grammar::particles',
      ]);
    }
  });

  it('shows everything for an empty search and keeps selected tags in view', () => {
    expect(filterTagOptions(options, '  ', new Set())).toHaveLength(4);
    expect(filterTagOptions(options, 'eco', new Set(['leech'])).map((c) => c.tag)).toEqual([
      'economy',
      'leech',
    ]);
  });
});

function PickerHarness() {
  const [value, setValue] = useState<CategoryCriterion | undefined>(undefined);
  return (
    <CategoryPicker
      categories={[tag('economy', 3), tag('grammar'), tag('news', 2)]}
      value={value}
      onChange={setValue}
      testIdPrefix="pick"
      defaultOpen
    />
  );
}

describe('CategoryPicker chips', () => {
  it('show a nested tag as "Topic › Food & drink" and filter by its key', async () => {
    const onChange = vi.fn();
    mounted = await mountWithApp(
      <CategoryPicker
        categories={[{ tag: 'topic::food & drink', label: 'Topic::Food & drink', noteCount: 4 }]}
        value={undefined}
        onChange={onChange}
        testIdPrefix="pick"
        defaultOpen
      />,
      { initialEvents: [] },
    );
    const option = must(byTestId(mounted, 'pick-option-topic::food & drink'));
    expect(option.closest('label')?.textContent).toBe('#Topic › Food & drink4');
    await click(option);
    expect(onChange).toHaveBeenCalledWith({ mode: 'any', tags: ['topic::food & drink'] });
  });
});

describe('CategoryPicker search', () => {
  it('filters the chips as you type and says when nothing matches', async () => {
    mounted = await mountWithApp(<PickerHarness />, { initialEvents: [] });
    const m = mounted;
    const search = must(byTestId<HTMLInputElement>(m, 'pick-search'));
    expect(byTestId(m, 'pick-option-grammar')).not.toBeNull();

    await typeInto(search, 'ne');
    expect(byTestId(m, 'pick-option-news')).not.toBeNull();
    expect(byTestId(m, 'pick-option-grammar')).toBeNull();

    // A chosen tag stays visible when the search moves on.
    await click(byTestId(m, 'pick-option-news'));
    await typeInto(search, 'zzz');
    expect(byTestId(m, 'pick-option-news')).not.toBeNull();
    expect(byTestId(m, 'pick-option-economy')).toBeNull();

    await click(byTestId(m, 'pick-option-news'));
    expect(byTestId(m, 'pick-empty')?.textContent).toBe('No tags match.');
  }, 30_000);
});

function InlineHarness({ count }: Readonly<{ count: number }>) {
  const [value, setValue] = useState<CategoryCriterion | undefined>(undefined);
  return (
    <CategoryPicker
      categories={Array.from({ length: count }, (_, i) => tag(`t${i}`))}
      value={value}
      onChange={setValue}
      testIdPrefix="pick"
      inline
    />
  );
}

describe('CategoryPicker inline', () => {
  it('shows the chips with no toggle, and Match and Clear only once a tag is chosen', async () => {
    mounted = await mountWithApp(<InlineHarness count={3} />, { initialEvents: [] });
    const m = mounted;
    expect(byTestId(m, 'pick-toggle')).toBeNull();
    expect(byTestId(m, 'pick-option-t0')).not.toBeNull();
    // Few tags: no search box; nothing chosen: no Match row, no Clear.
    expect(byTestId(m, 'pick-search')).toBeNull();
    expect(byTestId(m, 'pick-mode-any')).toBeNull();
    expect(byTestId(m, 'pick-clear')).toBeNull();

    await click(byTestId(m, 'pick-option-t1'));
    expect(byTestId(m, 'pick-mode-none')).not.toBeNull();
    await click(byTestId(m, 'pick-clear'));
    expect(byTestId<HTMLInputElement>(m, 'pick-option-t1')?.checked).toBe(false);
    expect(byTestId(m, 'pick-mode-any')).toBeNull();
  }, 30_000);

  it('offers search once there are many tags', async () => {
    mounted = await mountWithApp(<InlineHarness count={12} />, { initialEvents: [] });
    expect(byTestId(mounted, 'pick-search')).not.toBeNull();
  }, 30_000);
});

function FormHarness({ onSave }: Readonly<{ onSave: (name: string) => void }>) {
  const [name, setName] = useState('economy');
  return (
    <>
      <button type="button" data-testid="change" onClick={() => setName('economy, news')} />
      <SaveStudySetForm defaultName={name} onSave={onSave} onCancel={() => {}} />
    </>
  );
}

describe('SaveStudySetForm name', () => {
  it('follows the suggested name until the user types, then keeps theirs', async () => {
    const onSave = vi.fn();
    mounted = await mountWithApp(<FormHarness onSave={onSave} />, { initialEvents: [] });
    const m = mounted;
    const input = must(byTestId<HTMLInputElement>(m, 'study-set-name-input'));
    expect(input.value).toBe('economy');
    await click(byTestId(m, 'change'));
    expect(input.value).toBe('economy, news');

    await typeInto(input, 'My set');
    await click(byTestId(m, 'change'));
    expect(input.value).toBe('My set');
  }, 30_000);
});
