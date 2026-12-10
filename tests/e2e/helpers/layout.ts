import type { Page } from '@playwright/test';

/**
 * How many px the page overflows sideways: the document, or the app's content column, which is
 * what scrolls when the side rail shows (AppShell, md+ and short landscape) and so would hold any
 * sideways overflow out of the document's sight. 0 (or less) means nothing scrolls sideways.
 */
export function sidewaysOverflow(page: Page): Promise<number> {
  return page.evaluate(() => {
    const doc = document.scrollingElement ?? document.documentElement;
    const column = document.querySelector('[data-testid="app-scroll"]');
    const columnOverflow = column ? column.scrollWidth - column.clientWidth : 0;
    return Math.max(doc.scrollWidth - doc.clientWidth, columnOverflow);
  });
}
