// A linked Sheet's tabs each become a deck: the client lists every tab with its numeric id and
// reads a tab by that id first, so a renamed tab is still found.
import type { Auth } from '@flash/platform';
import { describe, expect, it, vi } from 'vitest';
import { WebGoogleSourcesClient } from '../src/sources/google-sheets-docs.ts';

const auth = { getValidAccessToken: async () => 'token' } as unknown as Auth;
const meta = { id: 's1', name: 'Deck', mimeType: 'application/vnd.google-apps.spreadsheet' };

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200 });
}

function tabsClient() {
  const ranges: string[] = [];
  const metaUrls: URL[] = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(typeof input === 'string' ? input : input.toString());
    if (url.hostname === 'www.googleapis.com') return json(meta);
    if (url.pathname.includes('/values/')) {
      const range = decodeURIComponent(url.pathname.split('/values/')[1] ?? '');
      ranges.push(range);
      return json({ values: [['Word'], [range]] });
    }
    metaUrls.push(url);
    return json({
      spreadsheetId: 's1',
      properties: { title: 'Korean' },
      sheets: [
        { properties: { title: 'Nouns', sheetId: 0 } },
        { properties: { title: 'Verbs (renamed)', sheetId: 812 } },
      ],
    });
  });
  return { client: new WebGoogleSourcesClient({ auth, fetchImpl }), ranges, metaUrls };
}

describe('WebGoogleSourcesClient tabs', () => {
  it('lists every tab with its numeric id and asks Google for them', async () => {
    const { client, metaUrls } = tabsClient();
    const grid = await client.readSheet('s1');
    expect(grid.tabs).toEqual([
      { title: 'Nouns', sheetId: 0 },
      { title: 'Verbs (renamed)', sheetId: 812 },
    ]);
    expect(grid.sheetTitle).toBe('Nouns');
    expect(grid.sheetId).toBe(0);
    expect(metaUrls[0]?.searchParams.get('fields')).toContain('sheets.properties(title,sheetId)');
  });

  it('reads a tab by its id even when the saved title is out of date', async () => {
    const { client, ranges } = tabsClient();
    const grid = await client.readSheet('s1', 'Verbs', 812);
    expect(grid.sheetTitle).toBe('Verbs (renamed)');
    expect(grid.sheetId).toBe(812);
    expect(ranges).toEqual(["'Verbs (renamed)'!A1:ZZ"]);
  });

  it('falls back to the title, then to the first tab', async () => {
    const { client } = tabsClient();
    expect((await client.readSheet('s1', 'Verbs (renamed)', 999)).sheetId).toBe(812);
    expect((await client.readSheet('s1', 'Gone')).sheetTitle).toBe('Nouns');
  });
});
