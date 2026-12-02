import { expect, test, type Page } from '@playwright/test';

test.use({ locale: 'en-US', timezoneId: 'UTC' });

const posted = Date.parse('2026-01-01T23:59:00Z');
const control = (page: Page, path: string, data: unknown = {}) => page.request.post(`/__fake/${path}`, { data });
async function prepare(page: Page) {
  await control(page, 'reset');
  await page.clock.install({ time: new Date('2026-01-01T23:59:50Z') });
  // Hold the displayed item and turn timestamps fixed without changing the
  // server clock or generating feed updates during the boundary assertion.
  await page.route(/\/v2\/(inbox|items\/[^/?]+(?:\/entries)?)(?:\?|$)/, async route => {
    const response = await route.fetch();
    const json = await response.json();
    for (const item of json.items ?? (json.item ? [json.item] : json.message ? [json] : [])) {
      item.created_at_ms = posted;
      item.message.created_at = posted;
    }
    for (const entry of json.entries ?? []) if (entry.kind === 'reply') entry.at_ms = posted;
    await route.fulfill({ response, json });
  });
}
for (const width of [390, 1280]) for (const pane of ['FYI', 'detail', 'saved history'] as const) {
  for (const event of ['midnight', 'resume'] as const) {
    test(`${pane} dates refresh on ${event} at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await prepare(page);
      if (pane === 'saved history') {
        await control(page, 'send', { chat: false, message: {
          sender_id: 'example:clock', message_id: 'history', title: 'Saved clock entry',
          display_name: 'Clock monitor', sender_kind: 'process', message_type: 'request',
          answer_ui: { schema: 'attention-client.actions/1', actions: [{ id: 'ok', label: 'Acknowledge', kind: 'value', value: 'ok' }] },
        } });
        await control(page, 'reply', { sender_id: 'example:clock', message_id: 'history', text: 'Saved before midnight' });
      }
      await page.goto('/inbox#preview');
      if (pane === 'saved history') await page.getByTestId('reply-row').filter({ hasText: 'Saved clock entry' }).click();
      else {
        await page.getByRole('button', { name: /Open FYIs,/ }).click();
        if (pane === 'detail') await page.getByRole('button', { name: 'Quarterly report is ready', exact: true }).click();
      }
      const label = pane === 'FYI' ? page.locator('.fyi-list .time').first()
        : pane === 'detail' ? page.locator('.detail .msg-head').first()
        : page.getByRole('region', { name: 'Conversation history' }).locator('.who').first();
      await expect(label).toContainText(pane === 'FYI' ? '11:59 PM' : 'Today, 11:59 PM');
      await page.clock.pauseAt(new Date('2026-01-01T23:59:55Z'));
      // Let pending pane rendering finish before advancing only five seconds;
      // advancing a whole day can mask missing subscriptions with watchdog work.
      await page.clock.runFor(100);
      if (event === 'midnight') await page.clock.runFor(5100);
      else {
        await page.clock.setSystemTime(new Date('2026-01-02T08:00:00Z'));
        await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      }
      await expect(label).toContainText(pane === 'FYI' ? 'Yesterday' : 'Yesterday, 11:59 PM');
      if (pane === 'FYI') await expect(label).not.toContainText('11:59 PM');
    });
  }
}
