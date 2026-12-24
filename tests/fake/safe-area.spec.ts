import { expect, test, type Page } from '@playwright/test';

// The top safe area (under a phone's status bar) shows the surface at the top
// of the screen, not the page background, and the controls start below it.
// Opening a message moves focus to its title without drawing a focus ring.

test.use({ deviceScaleFactor: 2 });

const INSET = 47;

/** Simulate a phone's top safe-area inset, as env(safe-area-inset-top) reports it. */
async function simulateInset(page: Page, top: number) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride' as never, { insets: { top } } as never);
}

/** The colour of one page pixel, as a screenshot shows it. */
async function pixel(page: Page, x: number, y: number) {
  const shot = (await page.screenshot({ clip: { x, y, width: 1, height: 1 }, animations: 'disabled' })).toString('base64');
  return page.evaluate(async (data) => {
    const img = new Image();
    img.src = `data:image/png;base64,${data}`;
    await img.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height });
    const g = canvas.getContext('2d')!;
    g.drawImage(img, 0, 0);
    return [...g.getImageData(0, 0, 1, 1).data.slice(0, 3)];
  }, shot);
}

const outlineOf = (page: Page) => page.locator('.detail .msg-title').evaluate((el) => {
  const s = getComputedStyle(el);
  return { focused: document.activeElement === el, style: s.outlineStyle, width: s.outlineWidth };
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`phone message detail fills the top safe area with its own surface (${colorScheme})`, async ({ page }) => {
    await page.request.post('/__fake/reset');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await page.goto('/inbox');
    await simulateInset(page, INSET);
    await expect.poll(() => page.evaluate(() => {
      const probe = Object.assign(document.createElement('div'), { style: 'position:fixed;top:env(safe-area-inset-top)' });
      document.body.append(probe);
      const top = probe.getBoundingClientRect().top;
      probe.remove();
      return top;
    })).toBe(INSET);

    // The inbox: its own surface under the status bar, its header below it.
    const side = page.locator('.side');
    await expect(page.getByTestId('row').first()).toBeVisible();
    expect((await page.locator('.side-head').boundingBox())!.y).toBeGreaterThanOrEqual(INSET);
    const sideBg = await side.evaluate((el) => getComputedStyle(el).backgroundColor);
    const inboxSurface = await pixel(page, 200, INSET + 2);
    expect(await pixel(page, 200, 4)).toEqual(inboxSurface);
    expect(await pixel(page, 200, INSET - 2)).toEqual(inboxSurface);
    expect(sideBg).toBeTruthy();

    // A message: its tinted surface runs to the top of the screen.
    await page.getByTestId('row').filter({ hasText: 'Which hotel should I book for Lisbon?' }).first().click();
    const detail = page.locator('.detail');
    await expect(detail).toBeVisible();
    const bar = await page.locator('.detail-bar').boundingBox();
    expect(bar!.y).toBeGreaterThanOrEqual(INSET);
    const surface = await pixel(page, 200, Math.round(bar!.y + bar!.height + 4));
    const pageBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    for (const y of [1, Math.round(INSET / 2), INSET - 1]) expect(await pixel(page, 200, y)).toEqual(surface);
    expect(`rgb(${surface.join(', ')})`).not.toBe(pageBg);
    await expect(detail).toHaveCSS('background-color', `rgb(${surface.join(', ')})`);

    // Focus went to the title, with no ring drawn.
    await expect.poll(() => outlineOf(page)).toEqual({ focused: true, style: 'none', width: expect.any(String) });

    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `test-results/screens/safe-area-detail-${colorScheme}.png` });
  });

  test(`title takes focus without a ring on open and on next and previous (${colorScheme})`, async ({ page }) => {
    await page.request.post('/__fake/reset');
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await page.goto('/inbox');
    const first = page.getByTestId('row').first();
    await expect(first).toBeVisible();
    // By keyboard, so the browser would draw a ring if one were allowed.
    await first.focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => outlineOf(page)).toMatchObject({ focused: true, style: 'none' });
    const title = await page.locator('.detail .msg-title').textContent();

    await page.getByRole('button', { name: 'Next message' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.detail .msg-title')).not.toHaveText(title!);
    await expect.poll(() => outlineOf(page)).toMatchObject({ focused: true, style: 'none' });

    await page.getByRole('button', { name: 'Previous message' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.detail .msg-title')).toHaveText(title!);
    await expect.poll(() => outlineOf(page)).toMatchObject({ focused: true, style: 'none' });

    // Controls keep their focus ring.
    const next = page.getByRole('button', { name: 'Next message' });
    await next.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(next).toBeFocused();
    await expect(next).toHaveCSS('outline-style', 'solid');
  });
}
