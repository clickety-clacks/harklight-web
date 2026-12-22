import { expect, test, type Locator } from '@playwright/test';

const system = 'system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
async function typography(target: Locator, size: string, weight: string, line: string, tracking = 'normal') {
  await expect(target).toHaveCSS('font-family', system);
  await expect(target).toHaveCSS('font-size', size);
  await expect(target).toHaveCSS('font-weight', weight);
  await expect(target).toHaveCSS('line-height', line);
  await expect(target).toHaveCSS('letter-spacing', tracking);
}

test.afterEach(async ({ page }) => { await page.request.post('/__fake/reset'); });

for (const width of [1280, 390]) for (const mode of ['light', 'dusk'] as const) {
  test(`thread landmark typography preserves rows at ${width} ${mode}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.emulateMedia({ colorScheme: mode === 'dusk' ? 'dark' : 'light', reducedMotion: 'reduce' });
    await page.request.post('/__fake/reset');
    const titles = ['Include a print map?', 'Map labels updated', 'Bridge detour added'];
    for (const [i, title] of titles.entries()) {
      const response = await page.request.post('/__fake/send', { data: { message: {
        sender_id: 'sender:guide', display_name: 'Atlas', message_id: `guide-${i}`, title,
        body: ['Readers may lose cell service near the lake.', 'The trail names now match the guide.',
          'The west trail avoids the closed footbridge.'][i],
        message_type: i === 0 ? 'request' : 'fyi', thread: 'Spring trail guide',
        ask: i < 2 ? 'Check the trail map.' : 'Review the route changes.',
      } } });
      expect(response.ok()).toBe(true);
    }
    // Fix send order independently of clock resolution and insertion order.
    await page.route(/\/v2\/inbox(?:\?|$)/, async route => {
      const response = await route.fetch();
      const json = await response.json();
      for (const item of json.items) {
        const i = titles.indexOf(item.message.title);
        if (i >= 0) item.created_at_ms = 1800000000000 - i * 60000;
      }
      await route.fulfill({ response, json });
    });
    await page.goto('/inbox');
    const inboxRow = page.getByTestId('row').filter({ hasText: titles[0] }).first();
    // The standard Inbox retains its existing title and body typography.
    await typography(inboxRow.locator('.row-title .t'), '17px', '650', '22.1px', '-0.391px');
    await typography(inboxRow.locator('.row-body'), '15px', '400', '21.75px');
    await inboxRow.click();
    if (width === 390) await page.getByRole('button', { name: 'Back to thread', exact: true }).click();
    const thread = page.getByRole('complementary', { name: 'Thread', exact: true });
    await expect(thread).toBeVisible();
    await expect(thread.locator('h2')).toHaveText('Spring trail guide');
    await typography(thread.locator('h2'), '28px', '700', '34px', '-0.504px');
    await expect(thread.locator('h2')).toHaveCSS('margin', '12px 0px 4px');
    const asks = thread.locator('.thread-request');
    await expect(asks).toHaveText(['Check the trail map.', 'Review the route changes.']);
    for (const ask of await asks.all()) {
      await typography(ask, '20px', '600', '25px', '-0.2px');
      await expect(ask).toHaveCSS('padding', '0px 0px 9px');
      await expect(ask).toHaveCSS('margin', '0px');
    }
    const count = thread.locator('header small');
    await expect(count).toHaveText('Thread · 3 messages');
    // Values measured on the preceding release, in both appearances and widths.
    await typography(count, '13.3333px', '400', '21.3333px');
    const row = thread.locator('.thread-member').first();
    await typography(row, '16px', '400', '25.6px');
    await typography(row.locator('.thread-subject'), '17px', '650', '22.1px', '-0.391px');
    await typography(row.locator('.sender'), '12.8px', '600', '20.48px');
    await typography(row.locator('.time'), '11px', '400', '17.6px');
    await typography(row.locator('.row-body'), '15px', '400', '21.75px');
    await typography(row.locator('.row-meta'), '13.5px', '600', '17.55px');
    await expect(row).toHaveCSS('padding', '12px 16px');
    await expect(row).toHaveCSS('gap', '4px');
    await expect(thread.locator('.thread-results > li + li')).toHaveCSS('padding-top', '4px');
    await expect(thread.locator('.thread-exchange').first()).toHaveCSS('padding-bottom', '18px');
    const spacing = await thread.evaluate(el => {
      const rows = el.querySelectorAll('.thread-member');
      const headings = el.querySelectorAll('.thread-request');
      return [rows[1].getBoundingClientRect().top - rows[0].getBoundingClientRect().bottom,
        headings[1].getBoundingClientRect().top - rows[1].getBoundingClientRect().bottom];
    });
    expect(spacing[0]).toBeCloseTo(4, 1);
    expect(spacing[1]).toBeCloseTo(18, 1);
    await expect(row).toHaveAttribute('aria-current', 'true');
    await page.mouse.move(width - 1, 0);
    await expect(row).toHaveCSS('background-color', mode === 'dusk' ? 'rgb(255, 185, 128)' : 'rgb(118, 52, 80)');
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: testInfo.outputPath(`thread-${width}-${mode}.png`), animations: 'disabled' });
    await thread.screenshot({ path: testInfo.outputPath(`thread-pane-${width}-${mode}.png`), animations: 'disabled' });
  });
}
