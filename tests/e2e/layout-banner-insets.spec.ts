import { expect, test, type Page } from '@playwright/test';

/**
 * The fixed banner (the "rebuilt in another tab" prompt) and the main column's bottom padding
 * stay clear of the bottom safe-area inset (a gesture bar, a home indicator, the tablet's
 * taskbar). The insets are emulated through CDP, as in `layout-tablet-frame.spec.ts`.
 */

const CHANNEL = 'flashcards-collection-rebuilt';

const LAYOUTS = [
  { name: 'phone portrait', viewport: { width: 390, height: 844 }, bottom: 34 },
  { name: 'short landscape', viewport: { width: 844, height: 390 }, bottom: 21 },
  { name: 'tablet', viewport: { width: 1408, height: 880 }, bottom: 48 },
] as const;

async function emulateInsets(page: Page, bottom: number): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride', {
    insets: { top: 0, bottom, left: 0, right: 0 },
  });
}

for (const layout of LAYOUTS) {
  test.describe(`banner insets, ${layout.name}`, () => {
    test.use({ viewport: layout.viewport, hasTouch: true });

    test('the rebuild prompt keeps its button above the bottom inset', async ({
      page,
      context,
    }) => {
      const device = `bannerrebuild${layout.viewport.width}`;
      await emulateInsets(page, layout.bottom);
      await page.goto(`/?device=${device}`);
      await expect(page.getByTestId('study-card')).toBeVisible();
      const other = await context.newPage();
      await other.goto('/THIRD-PARTY-NOTICES.txt');
      const prompt = page.getByTestId('rebuild-reload-prompt');
      await expect(async () => {
        await other.evaluate(
          ({ channelName, deviceId }) => {
            const channel = new BroadcastChannel(channelName);
            channel.postMessage({ type: 'rebuilt', deviceId });
            channel.close();
          },
          { channelName: CHANNEL, deviceId: `device-${device}` },
        );
        await expect(prompt).toBeVisible({ timeout: 500 });
      }).toPass();
      const button = await prompt.getByRole('button', { name: 'Reload now' }).boundingBox();
      expect(button, 'Reload now').toBeTruthy();
      expect((button?.y ?? 0) + (button?.height ?? 0)).toBeLessThanOrEqual(
        layout.viewport.height - layout.bottom + 1,
      );
      await other.close();
    });

    test('the main column pads its bottom by at least the inset', async ({ page }) => {
      await emulateInsets(page, layout.bottom);
      await page.goto(`/?device=bannermain${layout.viewport.width}`);
      await expect(page.getByTestId('study-card')).toBeVisible();
      const padding = await page
        .locator('main')
        .evaluate((el) => Number.parseFloat(getComputedStyle(el).paddingBottom));
      expect(padding).toBeGreaterThanOrEqual(layout.bottom);
    });
  });
}
