import { expect, test } from '@playwright/test';

for (const width of [390, 1280]) for (const enabled of [false, true]) for (const grouped of enabled ? [true] : [true, false]) {
  test(`Progress names and descriptions at ${width}, progressSeen ${enabled}, grouped ${grouped}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.request.post('/__fake/reset');
    await page.request.post('/__fake/progress-seen-flag', { data: { on: enabled } });
    const progress = { percent: 30, stage: 'Compiling', updated_at: '2026-12-09T10:00:00Z', segments: [{ width: 30, stage: 'Compiling' }] };
    const seenUi = { schema: 'attention-client.actions/1', actions: [{ id: 'seen', kind: 'value', value: 'seen', label: 'Seen' }] };
    const items = ['Alarm task', 'Seen task', 'Urgent task', 'Expired task'].map((title, i) => ({
      item_id: `p-${i}`, rev: 1, request_revision: 1, sender: 'agent:fixture',
      message: { title, display_name: 'Release sender', message_type: 'fyi', progress, answer_ui: seenUi, ...(i === 0 ? { alarm: true } : {}) },
      seen: i === 1 || i === 3, ...(enabled ? { acknowledged: i === 3 } : {}),
      chat: { available: true, unread_replies: i === 0 ? 1 : 0, last_origin_reply: i === 0 ? 'r1' : undefined },
      rank: { key: String(i), score: i === 2 ? 0.99 : 0.8, level: 'high', section: i === 3 ? 'resolved' : 'current', group: 'common' },
      ...(i === 3 ? { terminal: { state: 'expired', at_ms: 1 } } : {}),
    }));
    await page.route(/\/v2\//, route => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/v2/changes') return route.fallback();
      if (path === '/v2/inbox') return route.fulfill({ json: { rev: 1, items } });
      if (path === '/v2/me') return route.fulfill({ json: { limits: {}, features: { progress_dismissal: true }, ...(enabled ? { api: { version: '2026-12-16' } } : {}) } });
      return route.fulfill({ status: 400, json: { error: 'unsupported', retryable: false } });
    });
    await page.route('**/config.json', async route => {
      const response = await route.fetch(); const config = await response.json();
      config.flags.fyiInbox = grouped;
      await route.fulfill({ response, json: config });
    });
    await page.goto('/inbox');
    const summary = page.getByRole('button', { name: /^Open Progress/ });
    if (enabled) {
      await expect(summary).toHaveAccessibleName(/Open Progress.*Release sender.*Alarm task.*Unread chat reply.*Alarm/);
      await expect(summary).toHaveAccessibleDescription(/30%.*Compiling.*Updated.*\d+:\d+/);
      await summary.click();
    } else if (grouped) await page.getByRole('button', { name: /^Open FYIs/ }).click();
    const row = (title: string) => page.locator('.pbar-open, .fyi-open, [data-testid="row"]').filter({ has: page.getByText(title, { exact: true }) });
    const alarm = row('Alarm task');
    await expect(alarm).toHaveAccessibleName(/Release sender.*Alarm task.*Unread chat reply.*Alarm/);
    await expect(alarm).toHaveAccessibleDescription(/30%.*Compiling.*Updated.*\d+:\d+/);
    await expect(alarm).not.toHaveAccessibleName(/30%|Compiling/);
    await alarm.focus(); await expect(alarm).toBeFocused();
    await expect(row('Seen task')).toHaveAccessibleName(/Release sender.*Seen task.*Seen.*High priority/);
    await expect(row('Urgent task')).toHaveAccessibleName(/Release sender.*Urgent task.*Urgent/);
    await page.getByRole('button', { name: `${enabled ? 'Clear' : 'Dismiss'}: Alarm task`, exact: true }).click();
    await expect(alarm).toHaveAccessibleName(/Alarm.*Couldn't send/);
    if (enabled) {
      await expect(row('Expired task')).toHaveAccessibleName(/Release sender.*Expired task.*Seen.*Expired/);
    } else if (grouped) {
      if (grouped) await page.getByRole('button', { name: 'Back to Inbox', exact: true }).click();
      await page.getByRole('tab', { name: 'Replied', exact: true }).click();
      if (grouped) await page.getByRole('button', { name: 'Open seen FYIs', exact: true }).click();
      await expect(row('Expired task')).toHaveAccessibleName(/Release sender.*Expired task.*Seen.*Expired/);
    }
    await expect(row('Expired task')).toHaveAccessibleName(/Release sender.*Expired task.*Seen.*Expired/);
    await expect(row('Expired task')).toHaveAccessibleDescription(/30%.*Compiling.*Updated.*\d+:\d+/);
    if (enabled) {
      if (width === 390) await page.getByRole('button', { name: 'Back to Inbox', exact: true }).click();
      await expect(summary).toHaveAccessibleName(/Alarm.*Couldn't send/);
    }
  });
}
