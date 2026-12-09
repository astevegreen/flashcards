// @vitest-environment happy-dom
// Bring my cards › a pasted Google Sheets link (owner's Android tests, 5 Dec 2026): after
// "Connect Google" signs in (or a sign-in finished elsewhere and the window gets focus back),
// "Read the Sheet" turns on without leaving the panel; and the done
// line counts every note the Sheet's decks hold, one deck per tab.
import type { Auth, GoogleSheetGrid, PlatformServices } from '@flash/platform';
import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import BringMyCardsPanel from '../src/import/BringMyCardsPanel.tsx';
import {
  createMemoryStorage,
  createTestPlatform,
  flush,
  mountWithApp,
  must,
  type Mounted,
} from './helpers/app-harness.tsx';

const SHEET_ID = 'bringSheetR2';
const SHEET_MIME = 'application/vnd.google-apps.spreadsheet';
const HEADERS = ['Word', 'Meaning', 'Card ID'];
const TABS = [
  {
    title: 'Nouns',
    sheetId: 0,
    values: [HEADERS, ['나무', 'tree', 'c-1'], ['하늘', 'sky', 'c-2']],
  },
  { title: 'Verbs', sheetId: 9, values: [HEADERS, ['먹다', 'to eat', 'c-3']] },
];

let mounted: Mounted | undefined;
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
});

async function waitFor<T>(find: () => T | null | undefined, what: string): Promise<T> {
  for (let i = 0; i < 150; i += 1) {
    const found = find();
    if (found) return found;
    await flush(1);
  }
  return must(find(), what);
}

async function click(el: HTMLElement): Promise<void> {
  await act(async () => {
    el.click();
  });
  await flush(8);
}

function button(m: Mounted, id: string): HTMLButtonElement | null {
  return m.container.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`);
}

async function mountSignedOut() {
  let connected = false;
  const auth = {
    isConfigured: () => true,
    isConnected: async () => connected,
    getValidAccessToken: async () => 'tok',
    signIn: async () => {
      connected = true;
      return { accessToken: 'tok' };
    },
  } as unknown as Auth;
  const grid = (tab: (typeof TABS)[number]): GoogleSheetGrid => ({
    spreadsheetId: SHEET_ID,
    title: 'Korean',
    sheetTitle: tab.title,
    sheetId: tab.sheetId,
    tabs: TABS.map((t) => ({ title: t.title, sheetId: t.sheetId })),
    modifiedTime: '2026-12-05T10:00:00Z',
    readOnly: true,
    embeddedImageRows: [],
    values: tab.values.map((row) => [...row]),
  });
  const client = {
    getFileMetadata: async () => ({
      id: SHEET_ID,
      name: 'Korean',
      mimeType: SHEET_MIME,
      canEdit: false,
    }),
    readSheet: async (_id: string, title?: string, sheetId?: number) =>
      grid(TABS.find((t) => t.sheetId === sheetId || t.title === title) ?? must(TABS[0])),
    writeSheetCells: async () => {},
  };
  const platform = createTestPlatform(createMemoryStorage(), {
    googleOAuthConfigured: true,
    getGoogleAuth: async () => auth,
    getGoogleSourcesClient: async () => client as never,
  } as Partial<PlatformServices>);
  mounted = await mountWithApp(<BringMyCardsPanel />, { platform });
  await flush(6);
  return Object.assign(mounted, {
    /** A sign-in that finishes outside the panel (a native or popup flow). */
    signInElsewhere: () => {
      connected = true;
    },
  });
}

async function pasteSheetLink(m: Mounted): Promise<void> {
  const input = await waitFor(
    () => m.container.querySelector<HTMLTextAreaElement>('[data-testid="bring-link-input"]'),
    'the link box',
  );
  const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
  await act(async () => {
    must(setValue).call(input, `https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit`);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click(must(button(m, 'bring-link-submit'), 'Use this'));
  await waitFor(() => m.container.querySelector('[data-testid="bring-sheets"]'), 'the Sheet step');
}

describe('Bring my cards › Google Sheets link', () => {
  it('turns "Read the Sheet" on once Connect Google signs in, then counts every tab', async () => {
    const m = await mountSignedOut();
    await pasteSheetLink(m);
    const connect = await waitFor(() => button(m, 'bring-sheets-connect-btn'), 'Connect Google');
    expect(button(m, 'bring-sheets-read-btn')?.disabled).toBe(true);

    await click(connect);
    const read = await waitFor(
      () =>
        m.container.querySelector<HTMLButtonElement>(
          '[data-testid="bring-sheets-read-btn"]:not([disabled])',
        ),
      'Read the Sheet, enabled after the sign-in',
    );
    expect(button(m, 'bring-sheets-connect-btn')).toBeNull();

    await click(read);
    const link = await waitFor(() => button(m, 'bring-sheets-link-btn'), 'Link this Sheet');
    await click(link);
    const status = await waitFor(
      () =>
        m.container
          .querySelector('[data-testid="bring-sheets-status"][data-phase="done"]')
          ?.textContent?.trim(),
      'the done line',
    );
    expect(status).toContain('Linked 1 Google file(s): 3 note(s) in 2 decks.');
  }, 20_000);

  it('reads the sign-in again when the window gets focus back', async () => {
    const m = await mountSignedOut();
    await pasteSheetLink(m);
    await waitFor(() => button(m, 'bring-sheets-connect-btn'), 'Connect Google');

    // Signed in outside the panel: nothing tells it until the window is focused again.
    m.signInElsewhere();
    await flush(8);
    expect(button(m, 'bring-sheets-read-btn')?.disabled).toBe(true);
    expect(button(m, 'bring-sheets-connect-btn')).not.toBeNull();

    await act(async () => {
      globalThis.dispatchEvent(new Event('focus'));
    });
    await waitFor(
      () =>
        m.container.querySelector<HTMLButtonElement>(
          '[data-testid="bring-sheets-read-btn"]:not([disabled])',
        ),
      'Read the Sheet, enabled after the focus recheck',
    );
    expect(button(m, 'bring-sheets-connect-btn')).toBeNull();
  }, 20_000);
});
