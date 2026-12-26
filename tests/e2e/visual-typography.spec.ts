import { expect, test } from '@playwright/test';
import { sidewaysOverflow } from './helpers/layout.ts';
import { keepSettingsOpen } from './helpers/settings.ts';

test.describe('Phase 3B visual & typography polish on 390 px phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('Settings select controls stack full-width on phones so option labels do not truncate', async ({
    context,
    page,
  }) => {
    await keepSettingsOpen(context);
    await page.goto('/?device=vis-settings-390');
    await expect(page.getByTestId('study-card')).toBeVisible();
    await page.getByRole('button', { name: 'Settings' }).filter({ visible: true }).first().click();

    for (const select of [
      page.getByTestId('settings-study-method'),
      page.getByTestId('settings-study-order'),
      page.getByLabel('Rating buttons mode'),
    ]) {
      await expect(select).toBeVisible();
      const box = await select.boundingBox();
      expect(box, 'select bounding box').toBeTruthy();
      // Full-width inside the padded Settings card on a 390 px phone (>= 260 px, never squeezed to 110 px).
      expect(box?.width ?? 0).toBeGreaterThanOrEqual(260);
    }
    expect(await sidewaysOverflow(page)).toBeLessThanOrEqual(1);
  });

  test('Ruby furigana in Study extras clears its field label cleanly without crowding', async ({
    page,
  }) => {
    await page.goto('/?device=vis-ruby-390');
    await expect(page.getByTestId('study-card')).toBeVisible();
    await page
      .getByLabel('Select deck to study')
      .selectOption({ label: 'Japanese Essentials (JA)' });
    await page.keyboard.press('Space');
    await page.keyboard.press('Space');

    const exampleField = page.getByTestId('back-field-example');
    await expect(exampleField).toBeVisible();
    const clearance = await exampleField.evaluate((el) => {
      const label = el.querySelector('span');
      const rt = el.querySelector('rt');
      if (!label || !rt) return null;
      return rt.getBoundingClientRect().top - label.getBoundingClientRect().bottom;
    });
    expect(clearance, 'ruby rt sits clearly below EXAMPLE label').not.toBeNull();
    expect(clearance ?? -1).toBeGreaterThanOrEqual(2);
    expect(await sidewaysOverflow(page)).toBeLessThanOrEqual(1);
  });
});
