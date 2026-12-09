import type { Browser, BrowserContext, Page } from '@playwright/test';

/**
 * Starts a spec with every Settings section already open (About & legal aside, which specs open
 * themselves), as a device that left them open would. For specs about what is inside a section;
 * `settings-sections.spec.ts` covers the closed default and the jump list.
 */
export async function keepSettingsOpen(target: BrowserContext | Page): Promise<void> {
  await target.addInitScript(() => {
    const key = 'flash:settings:sections';
    try {
      if (localStorage.getItem(key) !== null) return;
      const open = ['study', 'appearance', 'sync', 'languages', 'data', 'advanced'];
      localStorage.setItem(key, JSON.stringify(Object.fromEntries(open.map((id) => [id, true]))));
    } catch {
      // A frame without storage (about:blank, a sandbox).
    }
  });
}

/** A fresh browser context (a second device, say) that starts with every Settings section open. */
export async function newContextKeepingSettingsOpen(
  browser: Browser,
  options?: Parameters<Browser['newContext']>[0],
): Promise<BrowserContext> {
  const context = await browser.newContext(options);
  await keepSettingsOpen(context);
  return context;
}
