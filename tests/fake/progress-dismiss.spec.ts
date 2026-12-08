import { expect, test, type Page } from '@playwright/test';

const control = (page: Page, what: string, body: unknown = {}) => page.request.post(`/__fake/${what}`, { data: body });

const title = 'Build progress';

const progress = (percent: number) => ({ percent, stage: 'Build', segments: [{ width: 100, stage: 'Build' }], updated_at: '2026-01-01T00:00:00Z' });

async function setup(page: Page, enabled = true) {
  await control(page, 'reset');
  if (enabled) await control(page, 'progress-dismissal', { on: true });
  await control(page, 'send', { message: { sender_id: 'agent:fixture', message_id: 'progress', title, message_type: 'fyi', progress: progress(30) }, chat: true });
  await control(page, 'send', { message: { sender_id: 'agent:fixture', message_id: 'process', title: 'Automated progress', message_type: 'fyi', sender_kind: 'process', progress: progress(40) }, chat: true });
}

async function openList(page: Page) {
  await page.goto('/inbox#preview');
  await page.getByRole('button', { name: /^Open FYIs/ }).click();
}

const dismiss = (page: Page) => page.getByRole('button', { name: `Dismiss: ${title}`, exact: true });

test('capability absent offers no Dismiss control', async ({ page }) => {
  await setup(page, false); await openList(page);
  await expect(page.getByRole('button', { name: /^Dismiss:/ })).toHaveCount(0);
  await page.getByRole('button', { name: title, exact: true }).click();
  await expect(page.getByRole('button', { name: /^Dismiss:/ })).toHaveCount(0);
});

test('stale dismissal refreshes the item and leaves it visible for a new intent', async ({ page }) => {
  await setup(page); await openList(page);
  let once = true;
  await page.route('**/v2/items/*/dismiss', async route => {
    if (once) { once = false;
      await control(page, 'revise', { title, message: { progress: progress(55) } });
    }
    await route.continue();
  });
  await dismiss(page).click();
  await expect(page.getByText('Progress changed. Review it and dismiss again.')).toBeVisible();
  await expect(page.getByRole('button', { name: title, exact: true })).toBeVisible();
  await dismiss(page).click();
  await expect(page.getByRole('button', { name: title, exact: true })).toHaveCount(0);
});

test('lost response replays the exact key and body', async ({ page }) => {
  await setup(page); await openList(page);
  const attempts: { key: string; body: string | null }[] = [];
  await page.route('**/v2/items/*/dismiss', async route => {
    attempts.push({ key: route.request().headers()['idempotency-key'], body: route.request().postData() });
    if (attempts.length === 1) { await route.fetch(); await route.abort('connectionfailed'); }
    else await route.continue();
  });
  await dismiss(page).click();
  await expect.poll(() => attempts.length).toBe(2);
  expect(attempts[0].key).toBeTruthy();
  expect(attempts[1]).toEqual(attempts[0]);
  await expect(page.getByRole('button', { name: title, exact: true })).toHaveCount(0);
});

test('replay after newer Progress applies the current visible item', async ({ page }) => {
  await setup(page); await openList(page);
  const attempts: string[] = [];
  await page.route('**/v2/items/*/dismiss', async route => {
    attempts.push(route.request().headers()['idempotency-key']);
    if (attempts.length === 1) {
      await route.fetch();
      await control(page, 'revise', { title, message: { progress: progress(70) } });
      await route.abort('connectionfailed');
    } else await route.continue();
  });
  await dismiss(page).click();
  await expect.poll(() => attempts.length).toBe(2);
  expect(attempts[1]).toBe(attempts[0]);
  await expect(page.getByRole('button', { name: title, exact: true })).toHaveCount(1);
  await expect(dismiss(page)).toHaveText('Dismiss');
});

for (const [status, error] of [[409, 'idempotency_conflict'], [400, 'unsupported']] as const) {
  test(`${error} keeps the Progress row and surfaces failure`, async ({ page }) => {
    await setup(page); await openList(page);
    await page.route('**/v2/items/*/dismiss', route => route.fulfill({ status, json: { error, retryable: false } }));
    await dismiss(page).click();
    await expect(page.getByText('Could not dismiss this Progress.')).toBeVisible();
    await expect(page.getByRole('button', { name: title, exact: true })).toBeVisible();
  });
}

test('missing capability is off on list and detail', async ({ page }) => {
  await setup(page);
  await page.route('**/v2/me', async route => {
    const response = await route.fetch(); const json = await response.json();
    delete json.features.progress_dismissal;
    await route.fulfill({ response, json });
  });
  await openList(page);
  await expect(page.getByRole('button', { name: /^Dismiss:/ })).toHaveCount(0);
  await page.getByRole('button', { name: title, exact: true }).click();
  await expect(page.getByRole('button', { name: /^Dismiss:/ })).toHaveCount(0);
});
