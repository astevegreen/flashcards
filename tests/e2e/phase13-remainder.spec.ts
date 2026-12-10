import { expect, test, type Locator, type Page } from '@playwright/test';
import { keepSettingsOpen } from './helpers/settings.ts';

/**
 * Phase 13 remainder: study reminders (PWA badge), "Reveal more" arrow keys, pull-to-refresh in
 * scroll containers, the sync badge in short landscape, Settings layout stability and the Browse
 * list + detail split view.
 */

async function studyCounts(page: Page): Promise<string[]> {
  return Promise.all(
    ['count-new', 'count-learning', 'count-due'].map(
      async (id) => (await page.getByTestId(id).textContent()) ?? '',
    ),
  );
}

async function openTab(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name, exact: true }).first().click();
}

test.beforeEach(({ context }) => keepSettingsOpen(context));

test.describe('Phase 13 study reminders (PWA)', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('off by default; when on, the Study tab badge shows the due count after the reminder time', async ({
    page,
  }) => {
    // The PWA never asks for notification permission: count any request.
    await page.addInitScript(() => {
      const w = window as unknown as { __notificationRequests: number };
      w.__notificationRequests = 0;
      if ('Notification' in window) {
        Notification.requestPermission = () => {
          w.__notificationRequests += 1;
          return Promise.resolve('denied');
        };
      }
    });
    await page.goto('/?device=reminders');
    await expect(page.getByTestId('study-card')).toBeVisible();
    await openTab(page, 'Settings');

    const toggle = page.getByLabel(/Daily study reminder/);
    await expect(toggle).not.toBeChecked();
    await expect(page.getByTestId('study-reminder-badge')).toHaveCount(0);

    // Midnight: today's reminder time has always passed, so the badge shows right away.
    await page.getByTestId('study-reminder-time').fill('00:00');
    await toggle.check();
    await expect(toggle).toBeChecked();
    const badge = page
      .getByRole('navigation', { name: 'Mobile navigation' })
      .getByTestId('study-reminder-badge');
    await expect(badge).toBeVisible();
    await expect(badge).toHaveText(/^\d+\+? cards due$/);
    expect(Number.parseInt((await badge.textContent()) ?? '', 10)).toBeGreaterThan(0);

    // Device-local setting: survives a reload.
    await page.reload();
    await expect(page.getByTestId('study-card')).toBeVisible();
    await expect(badge).toBeVisible();
    await openTab(page, 'Settings');
    await expect(toggle).toBeChecked();
    await expect(page.getByTestId('study-reminder-time')).toHaveValue('00:00');

    await toggle.uncheck();
    await expect(page.getByTestId('study-reminder-badge')).toHaveCount(0);
    expect(
      await page.evaluate(
        () => (window as unknown as { __notificationRequests: number }).__notificationRequests,
      ),
    ).toBe(0);
  });
});

test.describe('Phase 13 layout fixes', () => {
  test('arrow keys on "Reveal more" move focus and never rate', async ({ page }) => {
    await page.goto('/?device=revealarrows');
    await expect(page.getByTestId('study-card')).toBeVisible();

    // Find a card with more than one reveal step.
    const more = page.getByTestId('reveal-more-button');
    for (let i = 0; i < 10; i++) {
      await page.getByTestId('reveal-button').click();
      await expect(page.getByTestId('card-back')).toBeVisible();
      if (await more.isVisible()) break;
      await page.getByTestId('rate-good').click();
    }
    await expect(more).toBeVisible();
    const label = await more.textContent();
    const counts = await studyCounts(page);

    await more.focus();
    await page.keyboard.press('ArrowLeft');
    await expect(more).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(more).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('rate-again')).toBeFocused();
    await more.focus();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByTestId('rate-again')).toBeFocused();

    // Still the same card at the same step: nothing was rated or revealed.
    await expect(more).toHaveText(label ?? '');
    expect(await studyCounts(page)).toEqual(counts);
  });

  test.describe('short landscape', () => {
    test.use({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true });

    test('the slim rail keeps the sync badge', async ({ page }) => {
      await page.goto('/?device=shortbadge');
      await expect(page.getByTestId('study-card')).toBeVisible();
      await expect(page.getByRole('navigation', { name: 'Mobile navigation' })).toBeHidden();
      const syncBadge = page.getByTestId('sidebar-sync-badge');
      await expect(syncBadge).toBeVisible();
      const box = await syncBadge.boundingBox();
      expect(box).toBeTruthy();
      if (box) {
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(64 + 1);
        expect(box.y + box.height).toBeLessThanOrEqual(390);
      }
    });
  });

  test.describe('phones', () => {
    test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

    test('Settings does not reflow when the sync status text changes', async ({ page }) => {
      await page.goto('/?device=settingsstable');
      await expect(page.getByTestId('study-card')).toBeVisible();
      await openTab(page, 'Settings');
      const install = page.getByTestId('pack-install-btn-dict-krdict');
      await expect(install).toBeVisible({ timeout: 10_000 });

      // What the first sync does to the status texts, set directly so timing cannot matter.
      const setStatus = (lastSynced: string, pill: string) =>
        page.evaluate(
          ([last, status]) => {
            const lastEl = document.querySelector('[data-testid="sync-last-synced"]');
            const pillEl = document.querySelector('[data-testid="sync-status-pill"]');
            if (lastEl) lastEl.textContent = last ?? '';
            if (pillEl) pillEl.textContent = status ?? '';
          },
          [lastSynced, pill],
        );
      await setStatus('Never', 'Idle');
      const before = await install.boundingBox();
      await setStatus(new Date(2026, 10, 22, 23, 59, 59).toLocaleString('en-US'), 'Syncing…');
      const after = await install.boundingBox();
      expect(before && after).toBeTruthy();
      expect(after?.y).toBe(before?.y);
      expect(after?.x).toBe(before?.x);
    });
  });

  test.describe('pull to refresh', () => {
    test.use({ viewport: { width: 390, height: 640 }, isMobile: true, hasTouch: true });

    /** Starts (and holds) a downward pull on `el`. */
    async function startPull(el: Locator): Promise<void> {
      await el.evaluate((target) => {
        const touch = (y: number) => new Touch({ identifier: 1, target, clientX: 120, clientY: y });
        const fire = (type: string, y: number) =>
          target.dispatchEvent(
            new TouchEvent(type, {
              bubbles: true,
              cancelable: true,
              touches: [touch(y)],
              targetTouches: [touch(y)],
              changedTouches: [touch(y)],
            }),
          );
        fire('touchstart', 200);
        fire('touchmove', 240);
        fire('touchmove', 300);
      });
    }

    async function cancelPull(el: Locator): Promise<void> {
      await el.evaluate((target) => {
        target.dispatchEvent(new TouchEvent('touchcancel', { bubbles: true }));
      });
    }

    /** Resolves after two rendered frames, so any state update from the pull has committed. */
    async function afterRenderedFrames(page: Page): Promise<void> {
      await page.evaluate(
        () =>
          new Promise<void>((resolve) => {
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
          }),
      );
    }

    const pullHint = (page: Page) => page.getByRole('status').filter({ hasText: /sync…?$/ });

    // Owner, 2026-12-03: pull-to-sync only on Settings. Elsewhere a downward drag is a dictionary
    // drawing or reads as a rating on the study card.
    test('a pull on Study or Library never starts a sync', async ({ page }) => {
      await page.goto('/?device=pullrefresh');
      const card = page.getByTestId('study-card');
      await expect(card).toBeVisible();
      await startPull(card);
      await afterRenderedFrames(page);
      await expect(pullHint(page)).toHaveCount(0);
      await cancelPull(card);

      await openTab(page, 'Library');
      const list = page.getByTestId('browse-list');
      const row = list.locator('[data-testid^="browse-row-"] button').first();
      await expect(row).toBeVisible();
      expect(await list.evaluate((el) => el.scrollTop)).toBe(0);
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      await startPull(row);
      await afterRenderedFrames(page);
      await expect(pullHint(page)).toHaveCount(0);
      await cancelPull(row);
    });

    test('on Settings a pull at the top syncs, and a pull scrolled down scrolls', async ({
      page,
    }) => {
      await page.goto('/?device=pullrefresh');
      await expect(page.getByTestId('study-card')).toBeVisible();
      await openTab(page, 'Settings');
      const main = page.locator('main');
      const heading = main.getByRole('heading').first();
      await expect(heading).toBeVisible();

      await startPull(heading);
      await expect(pullHint(page).first()).toBeVisible();
      await cancelPull(heading);
      await expect(pullHint(page)).toHaveCount(0);

      // Scrolled down (an ancestor's scrollTop > 0): the drag is a scroll, not a sync.
      await page.evaluate(() => {
        (document.scrollingElement ?? document.documentElement).scrollTop = 200;
      });
      await expect
        .poll(() => page.evaluate(() => document.scrollingElement?.scrollTop ?? 0))
        .toBeGreaterThan(0);
      await startPull(heading);
      await afterRenderedFrames(page);
      await expect(pullHint(page)).toHaveCount(0);
      await cancelPull(heading);
    });

    // With the side rail (md+) the document never scrolls: Settings scrolls inside the shell's
    // content column, and a pull there must read as a scroll too.
    test.describe('with the side rail', () => {
      test.use({ viewport: { width: 1180, height: 820 }, isMobile: true, hasTouch: true });

      test('on Settings scrolled inside the content column, a pull scrolls', async ({ page }) => {
        await page.goto('/?device=pullrefreshrail');
        await expect(page.getByTestId('study-card')).toBeVisible();
        await openTab(page, 'Settings');
        const heading = page.locator('main').getByRole('heading').first();
        await expect(heading).toBeVisible();

        await startPull(heading);
        await expect(pullHint(page).first()).toBeVisible();
        await cancelPull(heading);
        await expect(pullHint(page)).toHaveCount(0);

        const column = page.getByTestId('app-scroll');
        await column.evaluate((el) => {
          el.scrollTop = 200;
        });
        await expect.poll(() => column.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
        expect(await page.evaluate(() => document.scrollingElement?.scrollTop ?? 0)).toBe(0);
        await startPull(heading);
        await afterRenderedFrames(page);
        await expect(pullHint(page)).toHaveCount(0);
        await cancelPull(heading);
      });
    });
  });
});

test.describe('Phase 13 Browse split view', () => {
  async function openBrowse(page: Page, device: string): Promise<void> {
    await page.goto(`/?device=${device}`);
    await expect(page.getByTestId('study-card')).toBeVisible();
    await openTab(page, 'Library');
    await expect(
      page.getByTestId('browse-list').locator('[data-testid^="browse-row-"]').first(),
    ).toBeVisible();
  }

  async function rowId(page: Page, index: number): Promise<string> {
    const testId = await page
      .getByTestId('browse-list')
      .locator('[data-testid^="browse-row-"]')
      .nth(index)
      .getAttribute('data-testid');
    return (testId ?? '').slice('browse-row-'.length);
  }

  test('wide screens show the list beside a detail pane', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openBrowse(page, 'browsesplit');
    const list = page.getByTestId('browse-list');
    const detail = page.getByTestId('browse-detail');
    await expect(detail).toBeVisible();

    const listBox = await list.boundingBox();
    const detailBox = await detail.boundingBox();
    expect(listBox && detailBox).toBeTruthy();
    if (listBox && detailBox) {
      expect(detailBox.x).toBeGreaterThanOrEqual(listBox.x + listBox.width - 1);
      expect(Math.abs(detailBox.y - listBox.y)).toBeLessThanOrEqual(2);
    }

    // The first note is shown until another row's Details button picks one.
    const first = await rowId(page, 0);
    const second = await rowId(page, 1);
    await expect(page.getByTestId(`browse-row-${first}`)).toHaveAttribute('data-selected', 'true');
    const firstHeadline = await page.getByTestId('browse-detail-headline').textContent();
    await page.getByTestId(`browse-show-${second}`).click();
    await expect(page.getByTestId(`browse-row-${second}`)).toHaveAttribute('data-selected', 'true');
    await expect(page.getByTestId(`browse-show-${second}`)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('browse-detail-headline')).not.toHaveText(firstHeadline ?? '');
    await expect(detail.getByRole('list', { name: 'Cards' })).toBeVisible();

    // Keyboard: the Details button selects without a pointer.
    await page.getByTestId(`browse-show-${first}`).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('browse-detail-headline')).toHaveText(firstHeadline ?? '');

    // Edit opens the same editor as tapping the row.
    await page.getByTestId('browse-detail-edit').click();
    const dialog = page.locator('dialog[open]');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toHaveCount(0);
  });

  test.describe('phones', () => {
    test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

    test('phones keep the single-column list', async ({ page }) => {
      await openBrowse(page, 'browsephone');
      await expect(page.getByTestId('browse-detail')).toBeHidden();
      const first = await rowId(page, 0);
      await expect(page.getByTestId(`browse-show-${first}`)).toBeHidden();
      // Tapping a row still opens the editor.
      await page
        .getByTestId(`browse-row-${first}`)
        .getByRole('button')
        .filter({ hasNotText: /^(Hide from study|Show in study|Details|Restore|Mark checked)$/ })
        .first()
        .click();
      await expect(page.locator('dialog[open]')).toBeVisible();
    });
  });
});
