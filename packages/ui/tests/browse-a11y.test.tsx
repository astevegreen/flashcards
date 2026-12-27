// @vitest-environment happy-dom
// Accessibility of Browse, the tag manager and the duplicate finder: list semantics for the
// windowed rows, checkbox names, live regions, tag filter.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DuplicateFinderPanel } from '../src/browse/DuplicateFinderPanel.tsx';
import { TagManagerPanel } from '../src/browse/TagManagerPanel.tsx';
import { TAGS_GUIDE_DISMISSED_KEY } from '../src/browse/tagsGuide.ts';
import { BrowseScreen } from '../src/screens/BrowseScreen.tsx';
import {
  flush,
  mountWithApp,
  sampleEvents,
  typeInto,
  type Mounted,
} from './helpers/app-harness.tsx';
import { byTestId, teardownMounted } from './helpers/mounted-dom.ts';

let mounted: Mounted | undefined;
afterEach(async () => {
  mounted = await teardownMounted(mounted);
  localStorage.clear();
});
beforeEach(() => {
  localStorage.setItem(TAGS_GUIDE_DISMISSED_KEY, '1');
});

describe('Browse list semantics', () => {
  it('exposes a list of listitems with set size and position, and names each checkbox', async () => {
    mounted = await mountWithApp(<BrowseScreen />, { initialEvents: sampleEvents() });
    await flush();
    const m = mounted;
    const list = m.container.querySelector('[role="list"][aria-label="Notes"]');
    expect(list).not.toBeNull();
    const items = [...(list?.querySelectorAll(':scope > [role="listitem"]') ?? [])];
    expect(items.length).toBeGreaterThan(0);
    const size = Number(items[0]?.getAttribute('aria-setsize'));
    expect(size).toBeGreaterThanOrEqual(items.length);
    items.forEach((el, i) => {
      expect(Number(el.getAttribute('aria-posinset'))).toBeGreaterThanOrEqual(1);
      expect(Number(el.getAttribute('aria-setsize'))).toBe(size);
      if (i > 0) {
        expect(Number(el.getAttribute('aria-posinset'))).toBe(
          Number(items[i - 1]?.getAttribute('aria-posinset')) + 1,
        );
      }
    });
    const names = [...(list?.querySelectorAll('input[type="checkbox"]') ?? [])].map((c) =>
      c.getAttribute('aria-label'),
    );
    expect(names).toHaveLength(items.length);
    for (const n of names) {
      expect(n).toMatch(/^Select .+/);
      expect(n).not.toBe('Select note');
    }
    expect(new Set(names).size).toBeGreaterThan(1);
  });
});

describe('Tag manager', () => {
  it('keeps one always-mounted live region and filters the tag list', async () => {
    mounted = await mountWithApp(<TagManagerPanel onClose={() => {}} />, {
      initialEvents: sampleEvents(),
    });
    const m = mounted;
    const live = byTestId(m, 'tag-manager-live');
    expect(live?.getAttribute('role')).toBe('status');
    expect(live?.getAttribute('aria-live')).toBe('polite');
    const rows = () => m.container.querySelectorAll('[data-testid^="tag-row-"]').length;
    const all = rows();
    expect(all).toBeGreaterThan(1);
    const filter = byTestId<HTMLInputElement>(m, 'tag-manager-filter');
    expect(filter?.getAttribute('aria-label')).toBe('Filter tags');
    if (!filter) throw new Error('no filter');
    await typeInto(filter, ' DAILY ');
    expect(byTestId(m, 'tag-row-daily')).not.toBeNull();
    expect(rows()).toBeLessThan(all);
    expect(byTestId(m, 'tag-manager-filter-count')?.textContent).toBe(
      `${rows()} of ${all} tags shown`,
    );
    await typeInto(filter, 'zzz-no-such-tag');
    expect(rows()).toBe(0);
    expect(byTestId(m, 'tag-manager-filter-empty')?.textContent).toBe('No tags match.');
    await typeInto(filter, '');
    expect(rows()).toBe(all);
  });
});

describe('Duplicate finder', () => {
  it('announces its result through a status live region', async () => {
    mounted = await mountWithApp(<DuplicateFinderPanel onOpen={() => {}} onClose={() => {}} />, {
      initialEvents: sampleEvents(),
    });
    const live = byTestId(mounted, 'duplicate-live');
    expect(live?.getAttribute('role')).toBe('status');
    expect(live?.getAttribute('aria-live')).toBe('polite');
    expect(byTestId(mounted, 'duplicate-summary')?.textContent).toMatch(
      /^(No duplicates found\.|\d+ duplicate groups? found\.)$/,
    );
  });
});
