// Anything this build does not recognise is shown as the update placeholder,
// and every request says which API version this build speaks.

import { expect, test, type Page } from '@playwright/test';

const control = (page: Page, path: string, data: unknown = {}) => page.request.post(`/__fake/${path}`, { data }).then((r) => r.json());
const PLACEHOLDER = "Can't show this message. Please update Harklight.";

async function open(page: Page, message: Record<string, unknown>) {
  await control(page, 'reset');
  await control(page, 'send', { message: { sender_id: 'example:future', message_id: 'future', title: 'Future message', ...message } });
  await page.goto('/inbox');
  await page.getByTestId('row').filter({ hasText: 'Future message' }).click();
}

const cases: Array<[string, Record<string, unknown>]> = [
  ['an unknown message type', { message_type: 'poll' }],
  ['an unknown answer format', { message_type: 'request', answer_ui: { schema: 'attention-client.future/1' } }],
];

for (const [name, message] of cases) {
  test(`${name} shows the update placeholder with the title and sender, and No comment`, async ({ page }) => {
    await open(page, message);
    const detail = page.getByRole('region', { name: 'Future message' });
    await expect(detail.getByTestId('update-placeholder')).toContainText(PLACEHOLDER);
    await expect(detail.getByRole('heading', { name: 'Future message' })).toBeVisible();
    await expect(detail).toContainText('future');
    await expect(detail.getByRole('radio', { name: 'No comment' })).toBeVisible();
    await expect(detail.getByRole('radio', { name: 'Reply' })).toHaveCount(0);
  });
}

test('the placeholder button reloads the page', async ({ page }) => {
  await open(page, { message_type: 'poll' });
  const reloaded = page.waitForEvent('load');
  await page.getByTestId('update-placeholder').getByRole('button').click();
  await reloaded;
});

test('every /v2 request and the live feed declare the API version', async ({ page }) => {
  const calls: Array<{ path: string; header: string | undefined; param: string | null }> = [];
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith('/v2/')) calls.push({ path: u.pathname, header: r.headers()['harklight-api-version'], param: u.searchParams.get('api_version') });
  });
  await control(page, 'reset');
  await page.goto('/inbox');
  await expect.poll(() => calls.some((c) => c.path === '/v2/changes')).toBe(true);
  for (const c of calls.filter((c) => c.path !== '/v2/changes')) expect(c.header).toBe('2026-12-11');
  expect(calls.find((c) => c.path === '/v2/changes')?.param).toBe('2026-12-11');
});
