import { expect, test, type Page } from '@playwright/test';

/**
 * Phase 13 first-run onboarding (Phase 14 bar: study first, set up later). The production preview
 * without `?device=` boots to an empty collection, the only state that offers onboarding; dev
 * sessions seed sample decks, so every other spec reaches study directly and never sees it.
 */

/** The Korean starter deck onboarding offers (packages/core/src/starters). */
const DECK_NAME = 'Korean Starter: Beginner Words';

/** Reveals and rates Easy until the day's queue is empty (the first session is finished). */
async function finishSession(page: Page): Promise<void> {
  const caughtUp = page.getByRole('heading', { name: 'All caught up for today!' });
  const card = page.getByTestId('study-card');
  for (let i = 0; i < 40; i++) {
    // The caught-up panel is a lazy chunk: wait for the card or the panel, then check which.
    await expect(caughtUp.or(card)).toBeVisible();
    if (await caughtUp.isVisible()) return;
    await page.keyboard.press('Space');
    await page.getByTestId('rate-easy').click();
  }
  await expect(caughtUp).toBeVisible();
}

/**
 * What the production preview's database (`flashcards-db`) holds: the onboarding record's status and
 * the device's event count. The UI updates first and persists asynchronously (§8), so a reload has
 * to wait for this, or under load it can come back to a still-empty collection.
 */
async function storedStart(page: Page): Promise<{ status?: string; events: number; seq: number }> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('flashcards-db');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('open failed'));
    });
    const get = <T>(store: string, key: string) =>
      new Promise<T | undefined>((resolve, reject) => {
        const req = db.transaction(store, 'readonly').objectStore(store).get(key);
        req.onsuccess = () => resolve(req.result as T | undefined);
        req.onerror = () => reject(req.error ?? new Error('get failed'));
      });
    try {
      const onboarding = await get<{ value?: { status?: string } }>('kv', 'onboarding_v1');
      const meta = await get<{ value?: { seq?: number } }>('meta', 'device');
      const events = await new Promise<number>((resolve, reject) => {
        const req = db.transaction('events', 'readonly').objectStore('events').count();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error('count failed'));
      });
      const status = onboarding?.value?.status;
      return { ...(status ? { status } : {}), events, seq: meta?.value?.seq ?? 0 };
    } finally {
      db.close();
    }
  });
}

/** Waits until the onboarding record is saved and the chosen deck's events are on disk. */
async function waitForSavedStart(page: Page, status: 'completed' | 'skipped'): Promise<void> {
  await expect
    .poll(async () => {
      const s = await storedStart(page);
      const eventsSaved = status === 'skipped' || (s.seq > 0 && s.events >= s.seq);
      return s.status === status && eventsSaved;
    })
    .toBe(true);
}

test.describe('Phase 13 first-run onboarding', () => {
  test('first run: a language with one starter deck adds it at once and the first card is on screen in one tap', async ({
    page,
  }) => {
    await page.goto('/');
    const onboarding = page.getByTestId('onboarding');
    await expect(onboarding).toBeVisible();
    await expect(onboarding.getByRole('heading', { name: 'What are you learning?' })).toBeVisible();
    // The other ways to start stay available below it; nothing asks for a sign-in. Onboarding
    // replaced "Load Sample Decks" (approved 2026-11-22).
    await expect(page.getByTestId('empty-bring-my-cards-btn')).toHaveText('Bring my cards');
    await expect(page.getByTestId('empty-sync-my-devices-btn')).toHaveText(
      'I already use this app: sync my devices',
    );
    await expect(page.getByRole('button', { name: 'Load Sample Decks' })).toHaveCount(0);

    // No step counter that promises a second step which may not come.
    await expect(onboarding).not.toContainText(/Step \d of/);
    await onboarding.getByTestId('onboarding-language-ko').click();

    await expect(page.getByTestId('study-card')).toBeVisible();
    await expect(page.getByTestId('onboarding')).toHaveCount(0);
    // Only the chosen starter deck was added, and it is the one being studied.
    await expect(page.getByLabel('Select deck to study').locator('option')).toHaveText([
      'All Decks',
      DECK_NAME,
    ]);
    await expect(page.getByLabel('Select deck to study')).toHaveValue(/.+/);

    await waitForSavedStart(page, 'completed');
    await page.reload();
    await expect(page.getByTestId('study-card')).toBeVisible();
    await expect(page.getByTestId('onboarding')).toHaveCount(0);
  });

  test('skippable, and not shown again after a reload', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('onboarding')).toBeVisible();
    await page.getByTestId('onboarding-skip').click();
    await expect(page.getByTestId('onboarding')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Ready to Study Offline' })).toBeVisible();

    await waitForSavedStart(page, 'skipped');
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Ready to Study Offline' })).toBeVisible();
    await expect(page.getByTestId('onboarding')).toHaveCount(0);

    // The empty screen keeps its other ways in: "Sync my devices" opens in place, and
    // "Bring my cards" opens the Library.
    await page.getByTestId('empty-sync-my-devices-btn').click();
    await expect(page.getByTestId('sync-my-devices')).toBeVisible();
    await expect(page.getByTestId('sync-my-devices')).toContainText('Add a device');
    await page.getByTestId('empty-sync-my-devices-btn').click();
    await expect(page.getByTestId('sync-my-devices')).toHaveCount(0);
    await page.getByTestId('empty-bring-my-cards-btn').click();
    await expect(page.getByRole('heading', { name: 'Decks', level: 1 })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Ready to Study Offline' })).toHaveCount(0);
  });

  test('sync is offered once, after the first finished session, never before', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('onboarding-language-ko').click();
    await expect(page.getByTestId('study-card')).toBeVisible();
    await expect(page.getByTestId('onboarding-sync-prompt')).toHaveCount(0);

    await finishSession(page);
    const prompt = page.getByTestId('onboarding-sync-prompt');
    await expect(prompt).toBeVisible();
    await prompt.getByRole('button', { name: 'Sync my devices' }).click();
    // It opens "Sync my devices" in place: Google Drive by default on the web, the rest listed.
    const panel = page.getByTestId('sync-my-devices');
    await expect(panel).toBeVisible();
    await expect(panel.getByTestId('sync-my-devices-primary')).toHaveText(
      'Continue with Google Drive',
    );
    await expect(page.getByTestId('onboarding-sync-prompt')).toHaveCount(0);
    await panel.getByRole('button', { name: 'All sync settings' }).click();
    // Settings opens on its Sync & devices section, which is closed by default.
    await expect(page.getByTestId('settings-toggle-sync')).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByTestId('cloud-sync-card')).toBeVisible();
    await page.getByTestId('about-legal-toggle').click();
    await expect(page.getByTestId('device-id-value')).toBeVisible();

    await page.getByRole('button', { name: 'Study', exact: true }).first().click();
    await expect(page.getByRole('heading', { name: 'All caught up for today!' })).toBeVisible();
    await expect(page.getByTestId('onboarding-sync-prompt')).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'All caught up for today!' })).toBeVisible();
    await expect(page.getByTestId('onboarding-sync-prompt')).toHaveCount(0);
  });

  for (const width of [320, 390]) {
    test(`the sync prompt paints with the caught-up panel, nothing moves after (${width}px)`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.goto('/');
      await page.getByTestId('onboarding-language-ko').click();
      await expect(page.getByTestId('study-card')).toBeVisible();
      // Sample the caught-up buttons every frame, from before the panel first paints.
      await page.evaluate(() => {
        const samples: string[] = [];
        (window as unknown as { __caughtUpSamples: string[] }).__caughtUpSamples = samples;
        const tick = () => {
          const buttons = [...document.querySelectorAll('button')].filter(
            (b) => b.textContent === 'Open Library' || b.textContent === 'Study All Decks',
          );
          if (buttons.length > 0) {
            const prompt = document.querySelector('[data-testid="onboarding-sync-prompt"]');
            samples.push(
              `${prompt ? 'prompt' : 'none'}:${buttons
                .map((b) => Math.round(b.getBoundingClientRect().top))
                .join(',')}`,
            );
          }
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });

      await finishSession(page);
      await expect(page.getByTestId('onboarding-sync-prompt')).toBeVisible();
      await page.waitForLoadState('networkidle');
      const read = () =>
        page.evaluate(
          () => (window as unknown as { __caughtUpSamples: string[] }).__caughtUpSamples,
        );
      await expect.poll(async () => (await read()).length).toBeGreaterThan(30);
      const samples = await read();
      // Every frame since the panel appeared shows the prompt and the same button positions.
      expect(new Set(samples).size).toBe(1);
      expect(samples[0]).toMatch(/^prompt:/);
    });
  }

  test('"Not now" dismisses the sync prompt for good', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('onboarding-language-zh-Hans').click();
    await finishSession(page);
    await page.getByTestId('onboarding-sync-dismiss').click();
    await expect(page.getByTestId('onboarding-sync-prompt')).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'All caught up for today!' })).toBeVisible();
    await expect(page.getByTestId('onboarding-sync-prompt')).toHaveCount(0);
  });
});
