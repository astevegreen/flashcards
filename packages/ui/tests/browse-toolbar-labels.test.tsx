// @vitest-environment happy-dom
// The Words toolbar names its two filters in words ("Deck", "State"); the selects keep their
// longer accessible names.
import { afterEach, describe, expect, it } from 'vitest';
import { BrowseScreen } from '../src/screens/BrowseScreen.tsx';
import { flush, mountWithApp, sampleEvents, type Mounted } from './helpers/app-harness.tsx';

let mounted: Mounted | undefined;
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
});

describe('Browse toolbar labels', () => {
  it('shows "Deck" and "Filter" above the search bar, inline Tags + Options menu, and no per-row Hide button', async () => {
    mounted = await mountWithApp(<BrowseScreen />, { initialEvents: sampleEvents() });
    const m = mounted;
    await flush();
    const find = (id: string) => m.container.querySelector(`[data-testid="${id}"]`);
    expect(find('browse-deck-filter-label')?.textContent).toBe('Deck');
    expect(find('browse-state-filter-label')?.textContent).toBe('Filter');
    const deckSelect = m.container.querySelector('select[aria-label="Filter by deck"]');
    const searchInput = m.container.querySelector('input[type="search"]');
    expect(deckSelect).not.toBeNull();
    expect(searchInput).not.toBeNull();
    expect(find('browse-state-filter')?.getAttribute('aria-label')).toBe('Filter cards');
    // Deck & Filter sit above Search + Draw.
    expect(
      Boolean(
        deckSelect &&
        searchInput &&
        deckSelect.compareDocumentPosition(searchInput) & Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true);
    // Tags and Options live in-line, with Manage tags / How tags work / Find duplicates inside Options.
    expect(find('browse-category-toggle')).not.toBeNull();
    expect(find('browse-options-btn')).not.toBeNull();
    const optionsMenu = find('browse-options-menu');
    expect(optionsMenu?.querySelector('[data-testid="open-tag-manager"]')).not.toBeNull();
    expect(optionsMenu?.querySelector('[data-testid="open-tags-guide"]')).not.toBeNull();
    expect(optionsMenu?.querySelector('[data-testid="open-duplicate-finder"]')).not.toBeNull();
    // Per-row "Hide from study" button is removed from the default list view.
    expect(m.container.querySelector('[data-testid^="browse-suspend-note-"]')).toBeNull();
  });
});
