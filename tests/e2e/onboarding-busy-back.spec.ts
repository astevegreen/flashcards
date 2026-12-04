import { expect, test } from '@playwright/test';

// The service worker would answer chunk requests itself; block it so `page.route` sees them.
test.use({ serviceWorkers: 'block' });

/**
 * C21: while a starter deck loads, the user can't wander off halfway through the pick. Korean has
 * one starter deck, so tapping it adds that deck at once: the language buttons are disabled like
 * the deck buttons are on a second step (and Back is disabled there too: see the render test in
 * `packages/ui/tests/onboarding-one-deck.test.tsx`, which covers a language with several decks).
 * "Skip for now" stays available, so a slow load never leaves the user stuck.
 */
test('onboarding language choices are disabled while a one-deck starter loads', async ({
  page,
}) => {
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/\/assets\/ko-core-[^/]+\.js$/, async (route) => {
    await held;
    await route.continue();
  });

  await page.goto('/');
  const onboarding = page.getByTestId('onboarding');
  const korean = onboarding.getByTestId('onboarding-language-ko');
  await expect(korean).toBeEnabled();
  await korean.click();

  // No second step: the language list stays up, locked, with Skip still working.
  await expect(korean).toBeDisabled();
  await expect(onboarding.getByTestId('onboarding-language-ja')).toBeDisabled();
  await expect(onboarding.getByRole('heading', { name: 'What are you learning?' })).toBeVisible();
  await expect(onboarding.getByTestId('onboarding-skip')).toBeEnabled();

  release();
  await expect(page.getByTestId('study-card')).toBeVisible();
});

test('a failed one-deck load shows the error on the language list and lets the user retry', async ({
  page,
}) => {
  let fail = true;
  await page.route(/\/assets\/ko-core-[^/]+\.js$/, async (route) => {
    if (fail) await route.abort();
    else await route.continue();
  });

  await page.goto('/');
  const onboarding = page.getByTestId('onboarding');
  await onboarding.getByTestId('onboarding-language-ko').click();
  await expect(onboarding.getByTestId('onboarding-error')).toBeVisible();
  await expect(onboarding.getByTestId('onboarding-language-ko')).toBeEnabled();

  fail = false;
  await onboarding.getByTestId('onboarding-language-ko').click();
  await expect(page.getByTestId('study-card')).toBeVisible();
});
