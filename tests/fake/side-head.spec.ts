import { expect, test, type Page } from '@playwright/test';

const control = (page: Page, what: string, data: unknown = {}) => page.request.post(`/__fake/${what}`, { data });

test.afterEach(async ({ page }) => { await control(page, 'reset'); });

// With Seen, the header carries Mark all seen, Sort, Search and Settings.
for (const width of [1280, 1100, 900]) {
  test(`the inbox header keeps Settings inside its column and clickable at ${width}`, async ({ page }) => {
    await control(page, 'reset');
    await control(page, 'progress-seen-flag', { on: true });
    await control(page, 'progress-seen', { version: true });
    await control(page, 'send', { message: { sender_id: 'agent:head', message_id: 'head', message_type: 'request', title: 'Header check', body: 'Body' } });
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/inbox');
    await expect(page.getByRole('button', { name: 'Mark all seen' })).toBeVisible();
    const inbox = await page.getByRole('complementary', { name: 'Inbox' }).boundingBox();
    for (const name of ['Mark all seen', 'Search messages', 'Settings']) {
      const box = await page.getByRole('button', { name }).boundingBox();
      expect(box!.x + box!.width).toBeLessThanOrEqual(inbox!.x + inbox!.width);
    }
    // Nothing covers Settings: the element at its centre is the button itself.
    expect(await page.getByRole('button', { name: 'Settings' }).evaluate((b) => {
      const r = b.getBoundingClientRect();
      return b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    })).toBe(true);
    await page.getByRole('button', { name: 'Settings' }).click();
    await expect(page).toHaveURL(/\/settings/);
  });
}
