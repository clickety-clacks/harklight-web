import { expect, test } from '@playwright/test';

// Exercise both ends of the inline-column and modal-sheet layouts.
for (const width of [1600, 1280, 1000, 390]) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`Chat surface preserves ${colorScheme} fill at ${width}px`, async ({ page }) => {
      await page.request.post('/__fake/reset');
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
      await page.goto('/inbox');
      await page.getByTestId('row').filter({ hasText: 'Which hotel should I book for Lisbon?' }).first().click();

      const inline = width >= 1100;
      if (!inline) {
        await page.locator('.detail, .fab').getByRole('button', { name: /^Chat/ }).first().click();
        await expect(page.locator('.chat-modal')).toBeVisible();
      }
      const chat = page.locator(inline ? '.chat-col .chat' : '.chat-modal .chat');
      const fill = colorScheme === 'dark' ? 'rgb(54, 50, 56)'
        : inline ? 'rgb(250, 246, 233)' : 'rgb(255, 255, 255)';
      await expect(chat).toBeVisible();
      await expect(chat).toHaveCSS('background-color', fill);
      if (!inline) await expect(page.locator('.chat-modal')).toHaveCSS('background-color', fill);
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: `test-results/screens/chat-${inline ? 'inline' : 'sheet'}-${colorScheme}-${width}.png` });
    });
  }
}
