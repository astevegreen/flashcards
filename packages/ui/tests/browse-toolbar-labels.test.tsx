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
  it('shows "Deck" and "State" beside the two filters, which keep their accessible names', async () => {
    mounted = await mountWithApp(<BrowseScreen />, { initialEvents: sampleEvents() });
    const m = mounted;
    await flush();
    const find = (id: string) => m.container.querySelector(`[data-testid="${id}"]`);
    expect(find('browse-deck-filter-label')?.textContent).toBe('Deck');
    expect(find('browse-state-filter-label')?.textContent).toBe('State');
    expect(m.container.querySelector('select[aria-label="Filter by deck"]')).not.toBeNull();
    expect(find('browse-state-filter')?.getAttribute('aria-label')).toBe('Filter by card state');
  });
});
