import { expect, test, type Page } from '@playwright/test';
import { sidewaysOverflow } from './helpers/layout.ts';
import { keepSettingsOpen } from './helpers/settings.ts';
import { openDeckMenu, openDeckOptions } from './helpers/library.ts';

/**
 * Touch targets on every screen, not only Study: on a coarse-pointer phone every visible button,
 * select, text field, checkbox and radio has a hit area of at least 44 x 44 px, and no screen
 * scrolls sideways (Linux CI fails on that). A checkbox or radio is measured through its label.
 */

const MIN = 44;

test.beforeEach(({ context }) => keepSettingsOpen(context));

async function smallTargets(page: Page): Promise<string[]> {
  return page.evaluate((min) => {
    const skipped = (el: HTMLElement): boolean => {
      if (el.classList.contains('sr-only')) return true; // screen-reader only, never tapped
      if (el instanceof HTMLInputElement && el.type === 'hidden') return true;
      const own = el.getBoundingClientRect();
      if (own.width === 0 && own.height === 0) return true; // display: none
      return el.closest('[aria-hidden="true"], [inert]') !== null;
    };
    const hitBox = (el: HTMLElement): DOMRect => {
      if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
        const label = el.closest('label');
        if (label) return label.getBoundingClientRect();
      }
      return el.getBoundingClientRect();
    };
    // A small control may grow its hit area with an invisible ::after box (`.touch-expand`).
    const grown = (el: HTMLElement): boolean => {
      const after = getComputedStyle(el, '::after');
      return (
        after.position === 'absolute' &&
        parseFloat(after.width) >= min &&
        parseFloat(after.height) >= min
      );
    };
    const describe = (el: HTMLElement, r: DOMRect): string => {
      const name = (el.getAttribute('aria-label') ?? el.textContent ?? el.id ?? '').trim();
      const kind = el instanceof HTMLInputElement ? '[' + el.type + ']' : '';
      return `${el.tagName.toLowerCase()}${kind} "${name.slice(0, 40)}" ${Math.round(r.width)}x${Math.round(r.height)}`;
    };
    const out: string[] = [];
    const sel = 'button, select, input, textarea, [role="tab"], [role="switch"], summary';
    for (const el of document.querySelectorAll<HTMLElement>(sel)) {
      if (skipped(el)) continue;
      const r = hitBox(el);
      if (!grown(el) && (r.height < min - 0.5 || r.width < min - 0.5)) out.push(describe(el, r));
    }
    return out;
  }, MIN);
}

async function check(page: Page, label: string): Promise<void> {
  expect(await sidewaysOverflow(page), `${label}: sideways overflow`).toBeLessThanOrEqual(1);
  expect(await smallTargets(page), `${label}: targets under ${MIN} px`).toEqual([]);
}

async function goTab(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name, exact: true }).filter({ visible: true }).first().click();
}

for (const width of [320, 360]) {
  test.describe(`touch targets at ${width} px`, () => {
    test.use({ viewport: { width, height: 740 }, isMobile: true, hasTouch: true });

    test('every screen', async ({ page }) => {
      await page.goto(`/?device=touch${width}`);
      await expect(page.getByTestId('study-card')).toBeVisible();
      expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
      await check(page, 'Study');

      await goTab(page, 'Decks');
      const row = page.locator('[data-testid^="deck-row-"]').first();
      await expect(row).toBeVisible();
      await check(page, 'Decks');
      await openDeckMenu(row);
      await check(page, 'Deck menu');
      await openDeckOptions(row);
      await check(page, 'Deck options');

      await goTab(page, 'Library');
      await expect(page.getByTestId('browse-state-filter')).toBeVisible();
      await check(page, 'Library');
      await page.locator('[data-testid^="browse-row-"] button').first().click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await check(page, 'Note editor');
      await page.keyboard.press('Escape');

      await goTab(page, 'Stats');
      await check(page, 'Stats');

      await goTab(page, 'Settings');
      await expect(page.getByRole('heading', { name: /settings/i }).first()).toBeVisible();
      await check(page, 'Settings');
    });

    test('Browse: row height is unchanged and the row checkbox is a 44 px target', async ({
      page,
    }) => {
      await page.goto(`/?device=touchrow${width}`);
      await expect(page.getByTestId('study-card')).toBeVisible();
      await goTab(page, 'Library');
      const row = page.locator('[data-testid^="browse-row-"]').first();
      await expect(row).toBeVisible();
      const box = await row.boundingBox();
      expect(box?.height).toBe(74); // BROWSE_ROW_HEIGHT: the virtualized list depends on it
      const hit = await page
        .locator('[data-testid^="browse-select-"]')
        .first()
        .evaluate((el) => {
          const r = el.closest('label')?.getBoundingClientRect();
          return r ? { w: r.width, h: r.height } : null;
        });
      expect(hit?.w).toBeGreaterThanOrEqual(MIN);
      expect(hit?.h).toBeGreaterThanOrEqual(MIN);
      expect(await sidewaysOverflow(page)).toBeLessThanOrEqual(1);
    });
  });
}
