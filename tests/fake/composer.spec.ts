import { expect, test, type Page } from '@playwright/test';

const control = (page: Page, action: string, body: object = {}) => page.request.post(`/__fake/${action}`, { data: body });
const field = (page: Page) => page.getByRole('textbox', { name: 'Write a message' });
const height = (page: Page) => field(page).evaluate((el) => (el as HTMLElement).offsetHeight);
const gapToEnd = (page: Page) => page.locator('.turns').evaluate((el) => Math.round(el.scrollHeight - el.clientHeight - el.scrollTop));
const LINES = 'first line\nsecond line\nthird line\nfourth line\nfifth line';

async function openChat(page: Page, width: number, title = 'Which hotel should I book for Lisbon?') {
  await page.setViewportSize({ width, height: 700 });
  await page.getByTestId('row').filter({ hasText: title }).first().click();
  if (width < 1100) await page.locator('.detail').getByRole('button', { name: /^Chat/ }).first().click();
  await expect(field(page)).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await control(page, 'reset');
  await page.goto('/inbox');
  await expect(page.getByTestId('row').first()).toBeVisible();
});

for (const width of [1280, 390]) {
  for (const by of ['button', 'Ctrl+Enter']) {
    test(`${width}px: sending a multi-line message by ${by} returns the box to one line at once`, async ({ page }) => {
      await openChat(page, width);
      for (let i = 0; i < 8; i++) await control(page, 'reply', { sender_id: 'agent:research', message_id: 'lisbon', text: `older message ${i} ` + 'filler '.repeat(20) });
      await expect(page.locator('.turns .turn').filter({ hasText: 'older message 7' })).toBeVisible();
      await expect.poll(() => gapToEnd(page)).toBeLessThanOrEqual(1);
      const oneLine = await height(page);
      await field(page).fill(LINES);
      const tall = await field(page).boundingBox();
      expect(tall!.height).toBeGreaterThan(oneLine + 60);
      // The history has followed the growing field to its end before we start watching.
      await expect.poll(() => gapToEnd(page)).toBeLessThanOrEqual(1);
      // Every frame from the send on: how far the history is from its start, and where the flying bubble begins.
      await page.evaluate(() => {
        const w = window as unknown as { __tops: number[]; __ghost: number | null };
        w.__tops = [];
        w.__ghost = null;
        const list = document.querySelector('.turns')!;
        const animate = Element.prototype.animate;
        Element.prototype.animate = function (this: Element, frames, opts) {
          if (this.classList.contains('hk-morph-ghost') && w.__ghost === null) w.__ghost = this.getBoundingClientRect().top;
          return animate.call(this, frames, opts);
        };
        const tick = () => { w.__tops.push(list.scrollTop); requestAnimationFrame(tick); };
        tick();
      });
      if (by === 'button') await page.getByRole('button', { name: 'Send message' }).click();
      else await field(page).press('Control+Enter');
      await expect(field(page)).toHaveValue('');
      expect(await height(page)).toBe(oneLine);
      await expect.poll(() => gapToEnd(page)).toBeLessThanOrEqual(1);
      await expect(page.locator('.hk-morph-ghost')).toHaveCount(0);
      const seen = await page.evaluate(() => {
        const w = window as unknown as { __tops: number[]; __ghost: number };
        return { __tops: w.__tops, __ghost: w.__ghost };
      });
      // The bubble starts where the tall field was.
      expect(Math.abs(seen.__ghost - tall!.y)).toBeLessThan(2);
      // The history only ever moves toward the end, a little each frame: no jump back and no snap.
      const steps = seen.__tops.slice(1).map((t, i) => t - seen.__tops[i]);
      expect(Math.min(...steps)).toBeGreaterThanOrEqual(0);
      expect(Math.max(...steps)).toBeLessThan(60);
    });
  }

  test(`${width}px: after a failed send the box is one line and the failed row keeps the text`, async ({ page }) => {
    await page.route(/\/v2\/items\/[^/]+\/replies$/, (route) => route.fulfill({ status: 422, json: {} }));
    await openChat(page, width);
    const oneLine = await height(page);
    await field(page).fill(LINES);
    await field(page).press('Enter');
    const row = page.locator('.turns .turn').filter({ hasText: 'fifth line' });
    await expect(row).toContainText('Not sent.');
    await expect(row.getByRole('button', { name: 'Retry' })).toBeVisible();
    await expect(field(page)).toHaveValue('');
    expect(await height(page)).toBe(oneLine);
    await expect.poll(() => gapToEnd(page)).toBeLessThanOrEqual(1);
  });

  test(`${width}px: a multi-line draft is tall again when its chat is closed and opened again`, async ({ page }) => {
    await openChat(page, width);
    const oneLine = await height(page);
    await field(page).fill(LINES);
    const tall = await height(page);
    await page.getByRole('button', { name: 'Close chat' }).click();
    await expect(field(page)).toHaveCount(0);
    await page.locator('.detail').getByRole('button', { name: /^Chat/ }).first().click();
    await expect(field(page)).toHaveValue(LINES);
    expect(await height(page)).toBe(tall);
    expect(tall).toBeGreaterThan(oneLine + 60);
  });
}
