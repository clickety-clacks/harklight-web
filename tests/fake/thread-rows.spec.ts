import { expect, test } from '@playwright/test';

const actions = { schema: 'attention-client.actions/1', actions: [{ id: 'ok', label: 'OK', kind: 'value', value: 'ok' }] };

test('messages of one sender’s thread each keep their own row, in either order', async ({ page }) => {
  await page.request.post('/__fake/reset', { data: {} });
  const titles = ['Approve step one', 'Approve step two', 'Approve step three'];
  for (const [i, title] of titles.entries()) {
    await page.request.post('/__fake/send', { data: { message: { sender_id: 'agent:ops', message_id: `step-${i}`, title, message_type: 'request', thread: 'rollout', answer_ui: actions } } });
  }
  await page.goto('/inbox');
  const rows = page.getByTestId('row');
  for (const order of ['priority', 'posted']) {
    if (order === 'posted') {
      await page.getByRole('button', { name: 'Sort: Priority' }).click();
      await expect(page.getByRole('button', { name: 'Sort: Posted' })).toBeVisible();
    }
    for (const title of titles) await expect(rows.filter({ hasText: title })).toBeVisible();
    await expect(page.getByText(/\d+ messages from /)).toHaveCount(0);
  }
});
