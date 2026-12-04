// Pull-to-sync is limited to Settings (owner, 2026-12-03): elsewhere a downward drag is a
// dictionary drawing or reads as a rating on the study card.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { NavTab } from '../src/layout/AppShell.tsx';
import { pullToSyncAllowed } from '../src/layout/pull-to-sync.ts';

describe('pull-to-sync', () => {
  it('works on Settings once a sync provider is connected', () => {
    expect(pullToSyncAllowed('settings', 'google-drive')).toBe(true);
    expect(pullToSyncAllowed('settings', 'none')).toBe(false);
  });

  it('never starts on the other tabs', () => {
    const others: NavTab[] = ['study', 'library', 'browse', 'stats'];
    for (const tab of others) expect(pullToSyncAllowed(tab, 'google-drive'), tab).toBe(false);
  });

  it('the shell gates the pull on it', () => {
    const src = readFileSync(new URL('../src/layout/AppShell.tsx', import.meta.url), 'utf8');
    expect(src).toMatch(/if \(!pullToSyncAllowed\(activeTab, syncState\.provider\)\) return;/);
  });
});
