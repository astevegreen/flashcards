import type { NavTab } from './AppShell.tsx';

/**
 * Pull-to-sync works only on Settings, and only once a sync provider is connected. Elsewhere a
 * downward drag means something else: drawing a character to search in the dictionary, or a swipe
 * that reads as a rating on the study card (owner, 2026-12-03).
 */
export function pullToSyncAllowed(activeTab: NavTab, provider: string): boolean {
  return activeTab === 'settings' && provider !== 'none';
}
