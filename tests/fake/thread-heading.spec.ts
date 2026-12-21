import { expect, test } from '@playwright/test';

const uuid = 'A1B2C3D4-1234-ABCD-9876-0123456789AB';
const cases = [
  { name: 'UUID', value: uuid, oldest: 'Plan the release', heading: 'Plan the release' },
  { name: 'padded UUID', value: ` \t${uuid}\r\n `, oldest: 'Plan the release', heading: 'Plan the release' },
  { name: 'hex run', value: 'a1b2c3d4e5f60718ab', oldest: 'Plan the release', heading: 'Plan the release' },
  { name: 'dashed hex boundary', value: 'a1b2-c3d4-e5f6-0718', oldest: 'Plan the release', heading: 'Plan the release' },
  { name: 'readable name', value: 'Release planning', oldest: 'Plan the release', heading: 'Release planning' },
  { name: 'short dashed hex', value: 'a1b2-c3d4-e5f6-071', oldest: 'Plan the release', heading: 'a1b2-c3d4-e5f6-071' },
  { name: 'empty title', value: uuid, oldest: '', heading: 'Thread' },
];

test.afterEach(async ({ page }) => { await page.request.post('/__fake/reset'); });

for (const fixture of cases) {
  const layouts = fixture.name === 'UUID'
    ? [{ width: 1280, mode: 'light' }, { width: 390, mode: 'light' },
      { width: 1280, mode: 'dusk' }, { width: 390, mode: 'dusk' }] as const
    : [{ width: 1280, mode: 'light' }] as const;
  for (const { width, mode } of layouts) {
    test(`thread heading: ${fixture.name}, ${width}, ${mode}`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 844 });
      await page.emulateMedia({ colorScheme: mode === 'dusk' ? 'dark' : 'light', reducedMotion: 'reduce' });
      await page.request.post('/__fake/reset');
      // Send newest first: the heading must follow creation time, not insertion or selection.
      for (const [message_id, title] of [['heading-newest', 'Release update'], ['heading-oldest', fixture.oldest]]) {
        const response = await page.request.post('/__fake/send', { data: { message: {
          sender_id: 'sender:release', message_id, title, thread: fixture.value,
          display_name: 'Release assistant', message_type: 'fyi',
        } } });
        expect(response.ok()).toBe(true);
      }
      await page.route(/\/v2\/inbox(?:\?|$)/, async route => {
        const response = await route.fetch();
        const json = await response.json();
        for (const item of json.items) {
          if (item.message.message_id === 'heading-oldest') item.created_at_ms = 1800000000000;
          if (item.message.message_id === 'heading-newest') item.created_at_ms = 1800000060000;
        }
        await route.fulfill({ response, json });
      });
      await page.goto('/inbox');
      await page.getByTestId('row').filter({ hasText: 'Release update' }).first().click();
      if (width === 390) await page.getByRole('button', { name: 'Back to thread', exact: true }).click();
      const thread = page.getByRole('complementary', { name: 'Thread', exact: true });
      await expect(thread.getByRole('heading')).toHaveText(fixture.heading);
      await expect(thread.locator('header small')).toHaveText('Thread · 2 messages');
      if (fixture.value !== fixture.heading) await expect(thread.locator('header')).not.toContainText(fixture.value);
      if (fixture.name === 'UUID') {
        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({ path: testInfo.outputPath(`thread-heading-uuid-${width}-${mode}.png`), animations: 'disabled' });
      }
    });
  }
}

for (const width of [1280, 390]) {
  test(`gathered Replied UUID thread keeps newest message title at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.request.post('/__fake/reset');
    for (const [message_id, title] of [['done-newest', 'Latest release update'], ['done-oldest', 'Plan the release']]) {
      await page.request.post('/__fake/send', { data: { message: {
        sender_id: 'sender:release', message_id, title, thread: uuid, message_type: 'request',
      } } });
    }
    await page.route(/\/v2\/inbox(?:\?|$)/, async route => {
      const response = await route.fetch();
      const json = await response.json();
      for (const item of json.items) {
        if (!item.message.message_id.startsWith('done-')) continue;
        item.created_at_ms = item.message.message_id === 'done-oldest' ? 1800000000000 : 1800000060000;
        item.terminal = { state: 'answered', at_ms: 1800000120000, by_this_person: true, answer: { kind: 'reply', text: 'Approved' } };
      }
      await route.fulfill({ response, json });
    });
    await page.goto('/inbox');
    await page.getByRole('tab', { name: 'Replied', exact: true }).click();
    const summary = page.getByTestId('row').filter({ hasText: 'Thread · 2 messages' });
    await expect(summary).toHaveCount(1);
    await expect(summary.locator('.row-title')).toHaveText('Latest release update');
    await expect(summary).not.toContainText(uuid);
    await summary.click();
    const thread = page.getByRole('complementary', { name: 'Thread', exact: true });
    await expect(thread.getByRole('heading')).toHaveText('Plan the release');
  });
}
