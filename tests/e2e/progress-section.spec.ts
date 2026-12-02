import { expect, test, type Page } from '@playwright/test';
const control = (page: Page, name: string, data: unknown = {}) => page.request.post(`/__fake/${name}`, { data });
const seen = { schema: 'attention-client.actions/1', actions: [{ id: 'seen', label: 'Seen', kind: 'value', value: 'seen' }] };
const snapshot = (percent: number, index = 0) => ({ percent, stage: 'coding', updated_at: `2026-12-02T00:00:${String(index).padStart(2, '0')}Z`, segments: [{ width: percent, stage: 'coding' }] });

for (const width of [390, 1280]) for (const colorScheme of ['light', 'dark'] as const) {
  test(`Progress owns all destinations and never FYIs at ${width}px ${colorScheme}`, async ({ page }) => {
    await control(page, 'reset'); await control(page, 'progress-dismissal', { on: true });
    const initial = await page.request.get('/v2/inbox?limit=200');
    const origin = new URL(initial.url()).origin;
    for (const item of (await initial.json()).items) await control(page, 'remove', { title: item.message.title });
    await page.setViewportSize({ width, height: 900 }); await page.emulateMedia({ colorScheme });
    const send = (id: string, extra: object) => control(page, 'send', { chat: true, message: { sender_id: 'agent:section', message_id: id, title: id, message_type: 'fyi', answer_ui: seen, ...extra } });
    await send('Real FYI', { body: '**Highlights:** Real **news** only' });
    for (const [index, id] of ['Running', 'Running Seen', 'Finished', 'Finished Seen', 'Expired', 'Answered', 'Retracted', 'Other running', 'More running', 'Sixth running'].entries()) {
      await send(id, { message_kind: 'blocker', alarm: true, progress: snapshot(id.startsWith('Finished') ? 100 : 30, index) });
    }
    await send('Malformed', { message_type: 'request', progress: null });
    await control(page, 'expire', { title: 'Expired' });
    await control(page, 'answer-elsewhere', { title: 'Answered', text: 'Done elsewhere' });
    await control(page, 'retract', { title: 'Retracted' });
    const seeded = (await (await page.request.get('/v2/inbox?limit=200')).json()).items;
    for (const title of ['Running Seen', 'Finished Seen']) {
      const item = seeded.find((i: any) => i.message.title === title);
      await page.request.post(`/v2/items/${item.item_id}/seen`, { data: {}, headers: { 'idempotency-key': crypto.randomUUID(), origin } });
    }
    await page.goto('/inbox#preview');
    const digest = page.locator('.fyi-summary'); const section = page.locator('.progress-section');
    await expect(digest).toHaveAccessibleName('Open FYIs, 1 unseen');
    await expect(digest).toContainText('Real news only');
    await expect(digest.locator('.fyi-importance')).toHaveCount(0);
    await expect(section.locator('.progress-row')).toHaveCount(5);
    expect((await digest.boundingBox())!.y).toBeLessThan((await section.boundingBox())!.y);
    await section.getByRole('button', { name: 'More…' }).press('Enter');
    await expect(section.getByTestId('row').nth(5)).toBeFocused();
    await expect(section.locator('.progress-row')).toHaveCount(7);
    await expect(section.getByRole('button', { name: 'Running Seen', exact: true })).toBeVisible();
    await expect(section.getByRole('button', { name: 'Finished', exact: true })).toBeVisible();
    await expect(section.getByRole('button', { name: 'Running', exact: true })).toHaveAccessibleDescription(/30%.*Coding/);
    await expect(section.getByRole('button', { name: 'Malformed', exact: true })).toContainText('Progress unavailable');
    await expect(section.getByRole('progressbar').first()).toHaveAttribute('aria-valuenow', '30');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await page.locator('.rows').evaluate(el => el.scrollTop = 0);
    await page.screenshot({ path: `../evidence/progress-section-${width}-${colorScheme}.png`, fullPage: true });
    const writes: string[] = [];
    page.on('request', r => { if (r.method() === 'POST' && /\/v2\/items\//.test(r.url())) writes.push(new URL(r.url()).pathname); });
    await digest.click();
    await expect(page.locator('.fyi-open')).toHaveCount(1);
    await expect(page.locator('.fyi-list')).not.toContainText('Running');
    await page.getByRole('button', { name: 'Mark All Seen' }).click();
    await expect(page.getByRole('button', { name: 'Mark All Seen' })).toBeDisabled();
    expect(writes).toHaveLength(1);
    expect(Buffer.from(writes[0].split('/')[3].slice(3), 'base64url').toString()).toContain('Real FYI');
    await page.getByRole('button', { name: 'Back to Inbox' }).click();
    const more = section.getByRole('button', { name: 'More…' });
    if (await more.isVisible()) await more.click();
    await page.getByRole('button', { name: 'Mark seen: Running', exact: true }).click();
    await expect(section.getByRole('button', { name: 'Running', exact: true })).toBeVisible();
    const before = (await (await page.request.get('/v2/inbox')).json()).items.find((i: any) => i.message.title === 'Running');
    await page.getByRole('button', { name: 'Dismiss: Running', exact: true }).click();
    await expect(section.getByRole('button', { name: 'Running', exact: true })).toHaveCount(0);
    await control(page, 'revise', { title: 'Running', message: { progress: snapshot(60, 30) } });
    await expect(section.getByRole('button', { name: 'Running', exact: true })).toHaveCount(1);
    const running = section.getByRole('article').filter({ has: page.getByRole('button', { name: 'Running', exact: true }) });
    await expect(running.locator('span.fyi-seen')).toHaveText('Seen');
    await expect(running.getByRole('button', { name: 'Mark seen: Running', exact: true })).toHaveCount(0);
    const after = (await (await page.request.get('/v2/inbox')).json()).items.filter((i: any) => i.item_id === before.item_id);
    expect(after).toHaveLength(1);
    await page.locator('.retracted-group summary').click();
    await expect(page.getByRole('button', { name: 'Retracted', exact: true })).toBeVisible();
    await page.getByRole('tab', { name: 'Replied', exact: true }).click();
    for (const title of ['Finished Seen', 'Expired', 'Answered']) await expect(section.getByRole('button', { name: title, exact: true })).toBeVisible();
    await expect(section.getByRole('button', { name: 'Running Seen', exact: true })).toHaveCount(0);
    await page.screenshot({ path: `../evidence/progress-history-${width}-${colorScheme}.png`, fullPage: true });
    await page.getByRole('button', { name: 'Open seen FYIs' }).click();
    await expect(page.locator('.fyi-open')).toHaveCount(1);
    await expect(page.locator('.fyi-list')).not.toContainText('Finished Seen');
  });
}

for (const width of [390, 1280]) {
  test(`wrong-type Progress keeps existing actions without Dismiss at ${width}px`, async ({ page }) => {
    await control(page, 'reset'); await control(page, 'progress-dismissal', { on: true });
    await page.setViewportSize({ width, height: 900 });
    for (const [id, extra] of [
      ['Request Progress', { message_type: 'request' }],
      ['Request Seen Progress', { message_type: 'request', answer_ui: seen }],
      ['Malformed FYI Progress', { message_type: 'fyi' }],
    ] as const) await control(page, 'send', { message: { sender_id: 'agent:fixture', message_id: id, title: id, progress: null, ...extra } });
    await page.goto('/inbox#preview');
    const section = page.locator('.progress-section');
    await expect(section.getByRole('button', { name: 'Request Progress', exact: true })).toBeVisible();
    for (const title of ['Request Progress', 'Request Seen Progress']) {
      await expect(page.getByRole('button', { name: `Dismiss: ${title}`, exact: true })).toHaveCount(0);
    }
    await expect(section.getByRole('button', { name: 'Mark seen: Request Progress', exact: true })).toHaveCount(0);
    await expect(section.getByRole('button', { name: 'Dismiss: Malformed FYI Progress', exact: true })).toBeVisible();
    await section.getByRole('button', { name: 'Request Progress', exact: true }).click();
    await expect(page.locator('.detail .msg-title')).toHaveText('Request Progress');
    await expect(page.locator('.detail').getByRole('button', { name: /^Dismiss:/ })).toHaveCount(0);
    await page.locator('.detail').getByRole('radio', { name: 'Reply', exact: true }).click();
    await expect(page.locator('.detail').getByRole('textbox').first()).toBeVisible();
    await page.goto('/inbox#preview');
    const writes: string[] = [];
    page.on('request', r => { if (r.method() === 'POST' && /\/v2\/items\//.test(r.url())) writes.push(new URL(r.url()).pathname); });
    await section.getByRole('button', { name: 'Mark seen: Request Seen Progress', exact: true }).click();
    await expect(section.getByRole('button', { name: 'Request Seen Progress', exact: true })).toHaveCount(0);
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatch(/\/answer$/);
  });
}
