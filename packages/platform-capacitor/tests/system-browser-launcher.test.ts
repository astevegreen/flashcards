import { describe, expect, it, vi } from 'vitest';
import { PICKER_CALLBACK_REFUSED } from '../src/native/deep-links.ts';
import { createSystemBrowserLauncher } from '../src/native/plugins.ts';

/** Fake `@capacitor/app` + `@capacitor/browser`: `openUrl` fires `appUrlOpen` like a deep link. */
function fakePlugins() {
  const listeners = new Map<string, (e: { url: string }) => void>();
  const remove = vi.fn(async () => undefined);
  const addListener = vi.fn(async (name: string, cb: (e: { url: string }) => void) => {
    listeners.set(name, cb);
    return { remove };
  });
  const browser = {
    addListener,
    open: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined),
  };
  return {
    plugins: { app: { addListener } as never, browser: browser as never },
    browser,
    remove,
    openUrl: (url: string) => listeners.get('appUrlOpen')?.({ url }),
  };
}

const tick = () => new Promise((r) => setTimeout(r, 0));
const pick = {
  url: 'https://picker.example/picker.html',
  callbackScheme: 'flashcards',
  state: 's1',
};

describe('createSystemBrowserLauncher: picker deep link', () => {
  it('resolves with a callback that carries this pick’s state', async () => {
    const f = fakePlugins();
    const result = createSystemBrowserLauncher(f.plugins).openAndAwaitDeepLink(pick);
    f.openUrl('flashcards://picker-callback?files=[]&state=s1');
    await expect(result).resolves.toBe('flashcards://picker-callback?files=[]&state=s1');
    expect(f.browser.close).toHaveBeenCalled();
  });

  it('ends the pick unlinked when the callback has no state (a stale picker page)', async () => {
    const f = fakePlugins();
    const result = createSystemBrowserLauncher(f.plugins).openAndAwaitDeepLink(pick);
    const outcome = result.then(
      (url) => ({ resolved: url }),
      (err: unknown) => ({ rejected: (err as Error).message }),
    );
    f.openUrl('flashcards://picker-callback?files=%5B%7B%22id%22%3A%22x%22%7D%5D');
    // A later matching callback can no longer settle it.
    f.openUrl('flashcards://picker-callback?files=[]&state=s1');
    expect(await outcome).toEqual({ rejected: PICKER_CALLBACK_REFUSED });
    expect(f.browser.close).toHaveBeenCalled();
    await tick();
    expect(f.remove).toHaveBeenCalled();
  });

  it('ignores other deep links and keeps waiting', async () => {
    const f = fakePlugins();
    let settled = false;
    const result = createSystemBrowserLauncher(f.plugins).openAndAwaitDeepLink(pick);
    void result.finally(() => {
      settled = true;
    });
    f.openUrl('flashcards://oauth/microsoft');
    f.openUrl('flashcards://picker-callback.evil?state=s1');
    await tick();
    expect(settled).toBe(false);
    expect(f.browser.close).not.toHaveBeenCalled();
    f.openUrl('flashcards://picker-callback?state=s1');
    await expect(result).resolves.toBe('flashcards://picker-callback?state=s1');
  });
});
