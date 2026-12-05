import { expect, test } from '@playwright/test';
import { messageRow } from './messageRow';
for (const width of [390, 1280]) test(`Progress focus retains identity and status at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  const progress = { percent: 30, stage: 'coding', updated_at: '2026-12-02T00:00:00Z', segments: [{ width: 30, stage: 'coding' }] };
  const seenUi = { schema: 'attention-client.actions/1', actions: [{ id: 'seen', kind: 'value', value: 'seen', label: 'Seen' }] };
  const item = (id: string, extra: object = {}) => ({ item_id: id, rev: 1, request_revision: 1, sender: 'agent:fixture',
    message: { title: id, display_name: 'Review sender', message_type: 'fyi', progress, answer_ui: seenUi },
    chat: { available: false }, rank: { key: id }, ...extra });
  const items = [
    item('Alarm task', { message: { title: 'Alarm task', display_name: 'Review sender', message_type: 'request', alarm: true, progress }, chat: { available: true, unread_replies: 1, last_origin_reply: 'r1' } }),
    item('Seen task', { seen: true, rank: { key: 'b', score: 0.8 } }),
    item('Expired task', { terminal: { state: 'expired', at_ms: 1 }, rank: { key: 'c', score: 0.99 } }),
    item('Failed task'),
    item('Urgent task', { rank: { key: 'e', score: 0.99 } }),
  ];
  await page.route(/\/v2\//, route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/v2/inbox') return route.fulfill({ json: { rev: 1, items } });
    if (path === '/v2/me') return route.fulfill({ json: { features: {} } });
    return route.fulfill({ status: 400, json: { error: 'unsupported', retryable: false } });
  });
  await page.goto('/inbox#preview');
  const alarm = messageRow(page, 'Alarm task');
  await expect(alarm).toHaveAccessibleName(/Review sender.*Alarm task.*Unread chat reply.*Alarm.*Needs an answer/);
  await expect(alarm).toHaveAccessibleDescription(/30%.*Coding.*\d+:\d+/);
  await expect(alarm).not.toHaveAccessibleName(/30%/);
  await alarm.focus(); await expect(alarm).toBeFocused();
  await expect(messageRow(page, 'Seen task')).toHaveAccessibleName(/Review sender.*Seen task.*Seen.*High priority/);
  await expect(messageRow(page, 'Urgent task')).toHaveAccessibleName(/Review sender.*Urgent task.*Urgent/);
  await page.getByRole('button', { name: 'Mark seen: Failed task', exact: true }).click();
  await expect(messageRow(page, 'Failed task')).toHaveAccessibleName(/Review sender.*Failed task.*Couldn't send/);
  await page.getByRole('tab', { name: 'Replied', exact: true }).click();
  await expect(messageRow(page, 'Expired task')).toHaveAccessibleName(/Review sender.*Expired task.*Expired/);
  await expect(messageRow(page, 'Expired task')).toHaveAccessibleDescription(/30%.*Coding.*\d+:\d+/);
});
