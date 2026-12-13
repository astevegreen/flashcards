// @vitest-environment happy-dom
import { tagKey, type FlashEvent } from '@flash/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TagManagerPanel } from '../src/browse/TagManagerPanel.tsx';
import { TAGS_GUIDE_DISMISSED_KEY } from '../src/browse/tagsGuide.ts';
import {
  createMemoryStorage,
  createTestPlatform,
  flush,
  mountWithApp,
  must,
  sampleEvents,
  typeInto,
  type MemoryStorage,
  type Mounted,
} from './helpers/app-harness.tsx';
import { byTestId, click, teardownMounted } from './helpers/mounted-dom.ts';

let mounted: Mounted | undefined;
let storage: MemoryStorage;

beforeEach(() => {
  // The guide is open by default; most tests start with it dismissed so the list is all there is.
  localStorage.setItem(TAGS_GUIDE_DISMISSED_KEY, '1');
});

afterEach(async () => {
  mounted = await teardownMounted(mounted);
  localStorage.clear();
});

async function mount(onClose: () => void = () => {}): Promise<Mounted> {
  storage = createMemoryStorage();
  mounted = await mountWithApp(<TagManagerPanel onClose={onClose} />, {
    platform: createTestPlatform(storage),
    initialEvents: sampleEvents(),
  });
  return mounted;
}

const appended = (): FlashEvent[] => storage.appended.flat();
const message = (m: Mounted) => byTestId(m, 'tag-manager-message');

/** Notes in the collection that carry `tag` (by tag key). */
function notesTagged(m: Mounted, tag: string): number {
  let n = 0;
  for (const note of m.app().state.notes.values()) {
    if (note.tags.some((t) => tagKey(t) === tag)) n += 1;
  }
  return n;
}

/** Flushes until `read` finds something, failing after 10 s (the clock is never faked here). */
async function waitFor<T>(read: () => T | null | undefined, what: string): Promise<T> {
  const deadline = performance.now() + 10_000;
  for (;;) {
    const value = read();
    if (value !== null && value !== undefined) return value;
    if (performance.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await flush(1);
  }
}

async function submit(m: Mounted, id: string): Promise<void> {
  await click(byTestId(m, id));
  await flush();
}

describe('TagManagerPanel', () => {
  it('lists every sample tag with its note count and closes on Done', async () => {
    const onClose = vi.fn();
    const m = await mount(onClose);
    const daily = notesTagged(m, 'daily');
    expect(daily).toBeGreaterThan(0);
    expect(byTestId(m, 'tag-count-daily')?.textContent).toBe(String(daily));
    expect(byTestId(m, 'tag-row-hanja')?.textContent).toContain('#hanja');
    expect(byTestId(m, 'tag-manager-message')).toBeNull();
    await click(byTestId(m, 'tag-manager-close'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('renames a tag on every note in one batch and reports how many changed', async () => {
    const m = await mount();
    const daily = notesTagged(m, 'daily');
    const before = appended().length;
    await click(byTestId(m, 'tag-rename-daily'));
    const input = must(byTestId<HTMLInputElement>(m, 'tag-rename-input'), 'rename input');
    expect(input.value).toBe('daily');
    expect(document.activeElement).toBe(input);
    await typeInto(input, '  everyday ');
    await submit(m, 'tag-rename-submit');

    expect(message(m)?.closest('[role="status"]')).not.toBeNull();
    expect(message(m)?.textContent).toBe(
      `Renamed "daily" to "everyday" on ${daily} note${daily === 1 ? '' : 's'}.`,
    );
    const batch = appended().slice(before);
    expect(batch).toHaveLength(daily);
    expect(batch.every((e) => e.type === 'NoteUpserted')).toBe(true);
    expect(notesTagged(m, 'daily')).toBe(0);
    expect(notesTagged(m, 'everyday')).toBe(daily);
    expect(byTestId(m, 'tag-rename-input')).toBeNull();
    expect(byTestId(m, 'tag-row-everyday')).not.toBeNull();
  });

  it('refuses invalid names with an alert and changes nothing', async () => {
    const m = await mount();
    const before = appended().length;
    await click(byTestId(m, 'tag-rename-daily'));
    const input = must(byTestId<HTMLInputElement>(m, 'tag-rename-input'), 'rename input');

    await typeInto(input, '   ');
    await submit(m, 'tag-rename-submit');
    expect(message(m)?.getAttribute('role')).toBe('alert');
    expect(message(m)?.textContent).toBe('Enter a tag name.');

    await typeInto(input, 'a,b');
    await submit(m, 'tag-rename-submit');
    expect(message(m)?.textContent).toContain('cannot contain "," or ";"');

    await typeInto(input, 'grammar::');
    await submit(m, 'tag-rename-submit');
    expect(message(m)?.textContent).toBe('Each part of a "::" tag needs a name.');

    // The form stays open for another try, and nothing was written.
    expect(byTestId(m, 'tag-rename-input')).not.toBeNull();
    expect(appended()).toHaveLength(before);
  });

  it('refuses renaming a tag into its own "::" branch', async () => {
    const m = await mount();
    await click(byTestId(m, 'tag-rename-hanja'));
    await typeInto(must(byTestId<HTMLInputElement>(m, 'tag-rename-input')), 'hanja::korean');
    await submit(m, 'tag-rename-submit');
    expect(message(m)?.getAttribute('role')).toBe('alert');
    expect(message(m)?.textContent).toContain('same "::" branch');
    expect(notesTagged(m, 'hanja')).toBeGreaterThan(0);
  });

  it('cancelling a rename restores the row without writing', async () => {
    const m = await mount();
    const before = appended().length;
    await click(byTestId(m, 'tag-rename-daily'));
    const cancel = [...m.container.querySelectorAll('button')].find(
      (b) => b.textContent === 'Cancel',
    );
    await click(must(cancel, 'Cancel button'));
    expect(byTestId(m, 'tag-rename-input')).toBeNull();
    expect(byTestId(m, 'tag-rename-daily')).not.toBeNull();
    expect(appended()).toHaveLength(before);
  });

  it('deletes a tag only after the confirm step', async () => {
    const m = await mount();
    const daily = notesTagged(m, 'daily');
    await click(byTestId(m, 'tag-delete-daily'));
    const confirm = must(byTestId(m, 'tag-delete-confirm-daily'), 'confirm button');
    expect(confirm.textContent).toBe(`Remove from ${daily} note${daily === 1 ? '' : 's'}?`);
    expect(notesTagged(m, 'daily')).toBe(daily);

    // Opening a rename on the row withdraws the pending confirm.
    await click(byTestId(m, 'tag-rename-daily'));
    expect(byTestId(m, 'tag-delete-confirm-daily')).toBeNull();
    const cancel = [...m.container.querySelectorAll('button')].find(
      (b) => b.textContent === 'Cancel',
    );
    await click(must(cancel));

    await click(byTestId(m, 'tag-delete-daily'));
    await submit(m, 'tag-delete-confirm-daily');
    expect(message(m)?.textContent).toBe(
      `Removed "daily" from ${daily} note${daily === 1 ? '' : 's'}.`,
    );
    expect(notesTagged(m, 'daily')).toBe(0);
    expect(byTestId(m, 'tag-row-daily')).toBeNull();
  });

  it('merges two or more selected tags into one name', async () => {
    const m = await mount();
    expect(byTestId(m, 'tag-manager-merge-input')).toBeNull();
    await click(byTestId(m, 'tag-merge-topik-1'));
    // One selected tag is not a merge yet.
    expect(byTestId(m, 'tag-manager-merge-input')).toBeNull();
    await click(byTestId(m, 'tag-merge-topik-2'));
    const input = must(byTestId<HTMLInputElement>(m, 'tag-manager-merge-input'), 'merge input');
    const options = [...m.container.querySelectorAll('#tag-manager-merge-options option')].map(
      (o) => o.getAttribute('value'),
    );
    expect(options).toEqual(['topik-1', 'topik-2']);

    // An empty target is refused and keeps the selection.
    await submit(m, 'tag-manager-merge-submit');
    expect(message(m)?.textContent).toBe('Enter a tag name.');
    expect(byTestId(m, 'tag-manager-merge-input')).not.toBeNull();

    const union = new Set<string>();
    for (const note of m.app().state.notes.values()) {
      if (note.tags.some((t) => ['topik-1', 'topik-2'].includes(tagKey(t)))) union.add(note.id);
    }
    await typeInto(input, 'topik');
    await submit(m, 'tag-manager-merge-submit');
    expect(message(m)?.textContent).toBe(
      `Merged 2 tags into "topik" on ${union.size} note${union.size === 1 ? '' : 's'}.`,
    );
    expect(notesTagged(m, 'topik')).toBe(union.size);
    expect(notesTagged(m, 'topik-1')).toBe(0);
    expect(notesTagged(m, 'topik-2')).toBe(0);
    expect(byTestId(m, 'tag-manager-merge-input')).toBeNull();
  });

  it('deselecting a merge tag hides the merge form again', async () => {
    const m = await mount();
    await click(byTestId(m, 'tag-merge-topik-1'));
    await click(byTestId(m, 'tag-merge-topik-2'));
    expect(byTestId(m, 'tag-manager-merge-input')).not.toBeNull();
    await click(byTestId(m, 'tag-merge-topik-2'));
    expect(byTestId(m, 'tag-manager-merge-input')).toBeNull();
  });

  it('keeps filtered-out merge picks, names them in the merge bar and merges exactly those', async () => {
    const m = await mount();
    await click(byTestId(m, 'tag-merge-topik-1'));
    await click(byTestId(m, 'tag-merge-topik-2'));
    const picks = () => byTestId(m, 'tag-manager-merge-picks')?.textContent;
    expect(picks()).toBe('#topik-1, #topik-2');

    await typeInto(must(byTestId<HTMLInputElement>(m, 'tag-manager-filter')), 'topik-2');
    expect(byTestId(m, 'tag-row-topik-1')).toBeNull();
    expect(picks()).toBe('#topik-1, #topik-2 (1 hidden by the filter)');
    expect(byTestId(m, 'tag-manager-filter-count')?.textContent).toContain(
      '1 picked for merge hidden',
    );
    expect(byTestId(m, 'tag-manager-merge-input')).not.toBeNull();

    const union = new Set<string>();
    for (const note of m.app().state.notes.values()) {
      if (note.tags.some((t) => ['topik-1', 'topik-2'].includes(tagKey(t)))) union.add(note.id);
    }
    await typeInto(must(byTestId<HTMLInputElement>(m, 'tag-manager-merge-input')), 'topik');
    await submit(m, 'tag-manager-merge-submit');
    expect(message(m)?.textContent).toBe(
      `Merged 2 tags into "topik" on ${union.size} note${union.size === 1 ? '' : 's'}.`,
    );
    expect(notesTagged(m, 'topik-1')).toBe(0);
    expect(notesTagged(m, 'topik-2')).toBe(0);
  });

  it('shows the guide until it is dismissed, and remembers that on this device', async () => {
    localStorage.removeItem(TAGS_GUIDE_DISMISSED_KEY);
    const m = await mount();
    const toggle = must(byTestId(m, 'tag-manager-guide'));
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    // The guide is a lazy chunk: its first import can outlast a fixed number of flushes under load.
    await waitFor(() => byTestId(m, 'tags-guide'), 'the tags guide');
    await click(byTestId(m, 'tags-guide-dismiss'));
    expect(byTestId(m, 'tags-guide')).toBeNull();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(localStorage.getItem(TAGS_GUIDE_DISMISSED_KEY)).toBe('1');
    // The header button reopens it for this visit.
    await click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    await waitFor(() => byTestId(m, 'tags-guide'), 'the reopened tags guide');
  });
});
