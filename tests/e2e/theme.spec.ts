import { expect, test } from '@playwright/test';
import { keepSettingsOpen } from './helpers/settings.ts';

test.beforeEach(({ context }) => keepSettingsOpen(context));

test.describe('Themes', () => {
  test('a picked theme is applied before the app boots and survives a reload', async ({ page }) => {
    await page.goto('/?device=themes');
    await expect(page.getByTestId('study-card')).toBeVisible();
    await page.getByRole('button', { name: 'Settings' }).first().click();
    await page.getByTestId('theme-midnight').click();

    const html = page.locator('html');
    await expect(html).toHaveAttribute('data-theme', 'midnight');
    await expect(html).toHaveAttribute('data-scheme', 'dark');
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#000000');

    await page.reload();
    // theme-boot.js runs from <head>, so the attributes exist before the app's JS does.
    await expect(html).toHaveAttribute('data-theme', 'midnight');
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(bg).toBe('rgb(0, 0, 0)');

    await page.getByRole('button', { name: 'Settings' }).first().click();
    await expect(page.getByTestId('theme-midnight')).toHaveAttribute('aria-checked', 'true');
    await page.getByTestId('theme-system').click();
    await expect(html).not.toHaveAttribute('data-theme', /.+/);
  });

  test('a custom theme paints its colours at launch', async ({ page }) => {
    await page.goto('/?device=themes2');
    await expect(page.getByTestId('study-card')).toBeVisible();
    await page.getByRole('button', { name: 'Settings' }).first().click();
    await page.getByTestId('theme-new-btn').click();
    await page.getByTestId('theme-name-input').fill('Plum');
    await page.getByTestId('theme-color-bg').fill('#2a1030');
    await page.getByTestId('theme-color-surface').fill('#3a1a42');
    await page.getByTestId('theme-color-fg').fill('#fbeaff');
    await page.getByTestId('theme-color-accent').fill('#e0a3f5');
    await expect(page.getByTestId('theme-contrast-warning')).toHaveCount(0);
    await page.getByTestId('theme-save-btn').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'custom');

    await page.reload();
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(bg).toBe('rgb(42, 16, 48)');
  });

  test('a preset paints at launch, with readable button text', async ({ page }) => {
    await page.goto('/?device=themes4');
    await expect(page.getByTestId('study-card')).toBeVisible();
    await page.getByRole('button', { name: 'Settings' }).first().click();
    await page.getByTestId('theme-indigo').click();

    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-scheme', 'dark');
    const painted = await page.evaluate(() => {
      const style = getComputedStyle(document.documentElement);
      return ['--bg', '--accent', '--on-accent'].map((v) => style.getPropertyValue(v).trim());
    });
    expect(painted).toEqual(['#141a3a', '#a5b4fc', '#0b1120']);
  });
});

test.describe('Version and updates', () => {
  test('Settings shows the version and says when it is the newest', async ({ page }) => {
    await page.goto('/?device=updates');
    await expect(page.getByTestId('study-card')).toBeVisible();
    await page.getByRole('button', { name: 'Settings' }).first().click();
    await page.getByTestId('about-legal-toggle').click();
    await expect(page.getByTestId('app-version')).toHaveText(/^\d+\.\d+\.\d+$/);
    await page.getByTestId('update-check-btn').click();
    await expect(page.getByTestId('update-status')).toHaveText('You have the newest version.');
  });
});

test.describe('System theme follows the OS', () => {
  test('data-scheme and dark: utilities flip with the emulated colour scheme', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto('/?device=themes3');
    await expect(page.getByTestId('study-card')).toBeVisible();
    const html = page.locator('html');
    await expect(html).toHaveAttribute('data-scheme', 'dark');
    await expect(html).not.toHaveAttribute('data-theme', /.+/);

    await page.getByRole('button', { name: 'Settings' }).first().click();
    await page.getByTestId('about-legal-toggle').click();
    // "Reset" carries a dark: text colour, so it differs between the schemes.
    const reset = page.getByRole('button', { name: 'Reset Local Device Data' });
    const colour = () => reset.evaluate((el) => getComputedStyle(el).color);
    const dark = await colour();

    await page.emulateMedia({ colorScheme: 'light' });
    await expect(html).toHaveAttribute('data-scheme', 'light');
    const light = await colour();
    expect(light).not.toBe(dark);

    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(html).toHaveAttribute('data-scheme', 'dark');
    expect(await colour()).toBe(dark);
  });
});
