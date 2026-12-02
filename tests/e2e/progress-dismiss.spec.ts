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
  await expect(page.locator('.progress-row').first()).toBeVisible();
}
const dismiss = (page: Page) => page.getByRole('button', { name: `Dismiss: ${title}`, exact: true });

for (const width of [390, 1280]) for (const colorScheme of ['light', 'dark'] as const) {
  test(`dismiss, reload, same-item reappearance and Chat at ${width} ${colorScheme}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    await page.emulateMedia({ colorScheme });
    await setup(page);
    await openList(page);
    await expect(dismiss(page)).toBeVisible();
    await page.screenshot({ path: `../evidence/dismiss-${width}-${colorScheme}.png`, fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    const before = await (await page.request.get('/v2/inbox')).json();
    const item = before.items.find((i: any) => i.message.title === title);
    const writes: string[] = [];
    page.on('request', r => { if (r.method() !== 'GET' && /\/v2\/items\//.test(r.url())) writes.push(new URL(r.url()).pathname); });
    await dismiss(page).click();
    await expect(page.getByRole('button', { name: title, exact: true })).toHaveCount(0);
    expect(writes).toEqual([`/v2/items/${item.item_id}/dismiss`]);
    const after = await (await page.request.get(`/v2/items/${item.item_id}`)).json();
    expect(after.item.seen).toBe(item.seen);
    expect(after.item.chat.read_position).toBe(item.chat.read_position);
    await openList(page);
    await expect(page.getByRole('button', { name: title, exact: true })).toHaveCount(0);
    // The existing history-backed direct detail remains readable when dismissed.
    await page.evaluate(key => { history.pushState({ selected: key, fyi: true, tab: 'inbox' }, '', '/inbox'); dispatchEvent(new PopStateEvent('popstate')); }, `${item.sender}\u0000${item.item_id}`);
    await expect(page.locator('.detail .msg-title')).toHaveText(title);
    await page.reload();
    await expect(page.locator('.detail .msg-title')).toHaveText(title);
    if (width === 390) await page.getByRole('button', { name: /^Chat/ }).click();
    await expect(page.getByRole('textbox', { name: 'Write a message' })).toBeVisible();
    await control(page, 'revise', { title, message: { progress: progress(60) } });
    await openList(page);
    await expect(page.getByRole('button', { name: title, exact: true })).toHaveCount(1);
    const current = await (await page.request.get('/v2/inbox')).json();
    expect(current.items.filter((i: any) => i.item_id === item.item_id)).toHaveLength(1);
    await page.getByRole('button', { name: 'Automated progress', exact: true }).click();
    await expect(page.locator('.detail .msg-title')).toHaveText('Automated progress');
    await expect(page.getByRole('button', { name: /^Chat/ })).toHaveCount(0);
    await expect(page.getByRole('textbox', { name: 'Write a message' })).toHaveCount(0);
  });
}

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

test('completed Progress is dismissible; ordinary messages are not', async ({ page }) => {
  await setup(page);
  await control(page, 'revise', { title, message: { progress: progress(100) } });
  await control(page, 'expire', { title });
  await page.goto('/inbox#preview');
  await page.getByRole('tab', { name: 'Replied', exact: true }).click();
  const row = page.getByTestId('row').filter({ hasText: title });
  await expect(row).toBeVisible();
  await expect(page.getByRole('button', { name: 'Dismiss: Quarterly report is ready', exact: true })).toHaveCount(0);
  await dismiss(page).click();
  await expect(row).toHaveCount(0);
});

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

for (const width of [390, 1280]) {
  test(`dismissed Progress keeps existing and new chat-reply rows at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    await setup(page);
    await control(page, 'reply', { sender_id: 'agent:fixture', message_id: 'progress', text: 'An existing reply' });
    await openList(page);
    await dismiss(page).click();
    await expect(page.getByRole('button', { name: title, exact: true })).toHaveCount(0);
    // Progress reply rows stay in the Inbox beside the section.
    const reply = page.getByTestId('reply-row').filter({ hasText: title });
    await expect(reply).toBeVisible();
    await expect(reply).toContainText('An existing reply');
    await control(page, 'reply', { sender_id: 'agent:fixture', message_id: 'progress', text: 'A newer chat reply' });
    await expect(reply).toContainText('A newer chat reply');
    await expect(reply).toHaveCount(1);
    await expect(page.getByTestId('row').filter({ hasText: title })).toHaveCount(0);
    const inbox = await (await page.request.get('/v2/inbox')).json();
    const item = inbox.items.find((i: any) => i.message.title === title);
    expect(item.progress_dismissed).toBe(true);
    expect(item.request_revision).toBe(1);
    expect(item.chat.unread_replies).toBeGreaterThan(0);
    await reply.click();
    await expect(page.getByRole('textbox', { name: 'Write a message' })).toBeVisible();
    await expect(page.locator('.detail .msg-title')).toHaveText(title);
    await expect(page.getByText('A newer chat reply', { exact: true }).first()).toBeVisible();
  });
}

test('identical Progress, timestamp refresh and unrelated edits keep dismissal across revisions', async ({ page }) => {
  await setup(page); await openList(page);
  await dismiss(page).click();
  await expect(page.getByRole('button', { name: title, exact: true })).toHaveCount(0);
  for (const message of [
    { progress: progress(30) },
    { progress: { ...progress(30), updated_at: '2026-02-01T00:00:00Z' } },
    { body: 'An unrelated wording edit' },
  ]) {
    await control(page, 'revise', { title, message });
    const inbox = await (await page.request.get('/v2/inbox')).json();
    expect(inbox.items.find((i: any) => i.message.title === title).progress_dismissed).toBe(true);
  }
  await openList(page);
  await expect(page.getByRole('button', { name: title, exact: true })).toHaveCount(0);
  await control(page, 'revise', { title, message: { progress: progress(80) } });
  await expect(page.getByRole('button', { name: title, exact: true })).toHaveCount(1);
});

for (const width of [390, 1280]) {
  test(`keyboard Dismiss keeps list and detail focus at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    await setup(page);
    // Keep this list to two Progress rows so the final removal has no next row.
    await page.route(/\/v2\/inbox(?:\?|$)/, async route => {
      const response = await route.fetch(); const json = await response.json();
      json.items = json.items.filter((i: any) => i.message.progress);
      await route.fulfill({ response, json });
    });
    await openList(page);
    const controls = page.locator('.progress-section .progress-dismiss button');
    await expect(controls).toHaveCount(2);
    await controls.first().focus();
    await page.keyboard.press('Enter');
    await expect(controls).toHaveCount(1);
    await expect(controls.first()).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(controls).toHaveCount(0);
    await expect(page.getByRole('tab', { name: 'Inbox', exact: true })).toBeFocused();
    await setup(page); await openList(page);
    await page.getByRole('button', { name: title, exact: true }).click();
    const detailDismiss = page.locator('.detail').getByRole('button', { name: `Dismiss: ${title}`, exact: true });
    await detailDismiss.focus();
    await page.keyboard.press('Enter');
    await expect(detailDismiss).toHaveCount(0);
    await expect(page.locator('.detail .msg-title')).toBeFocused();
  });
}
