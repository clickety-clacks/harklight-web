import { expect, test } from '@playwright/test';
for (const width of [390, 1280]) for (const colorScheme of ['light', 'dark'] as const) {
  test(`Progress phase key in Inbox, Replied and detail at ${width}px ${colorScheme}`, async ({ page }) => {
    const control = (name: string, data: unknown = {}) => page.request.post(`/__fake/${name}`, { data });
    await control('reset');
    const initial = await (await page.request.get('/v2/inbox?limit=200')).json();
    for (const item of initial.items) await control('remove', { title: item.message.title });
    await page.setViewportSize({ width, height: 900 }); await page.emulateMedia({ colorScheme });
    for (const [title, segments] of [
      ['Free text', [{ stage: 'Started the build', width: 15 }, { stage: 'Checking the fix', width: 15 }]],
      ['One phase', [{ stage: 'coding', width: 30 }]],
      ['Multiple phases', [{ stage: 'review', width: 5 }, { stage: 'coding', width: 0 }, { stage: 'spec_writing', width: 10 }, { stage: 'Old status line', width: 5 }, { stage: 'review', width: 10 }]],
    ]) await control('send', { message: { sender_id: 'agent:fixture', message_id: title, message_type: 'fyi', title,
      progress: { percent: 30, stage: 'Current status sentence', updated_at: '2026-12-02T00:00:00Z', segments } } });
    await page.goto('/inbox#preview');
    const section = page.locator('.progress-section');
    await expect(section.locator('.progress-row')).toHaveCount(3);
    const row = (title: string) => section.getByRole('article').filter({ has: page.getByRole('button', { name: title, exact: true }) });
    await expect(row('Free text').getByRole('list')).toHaveCount(0);
    await expect(row('One phase').getByRole('list')).toHaveCount(0);
    const key = row('Multiple phases').getByRole('list', { name: 'Progress phases' });
    await expect(key.getByRole('listitem')).toHaveText(['Review', 'Spec writing']);
    await expect(row('Multiple phases')).not.toContainText('Old status line');
    await expect(row('Free text').locator('.progress-segment.phase-secondary')).toHaveCount(2);
    await page.screenshot({ path: `../evidence/phase-inbox-${width}-${colorScheme}.png`, fullPage: true });
    await row('Multiple phases').getByRole('button', { name: 'Multiple phases', exact: true }).click();
    await expect(page.locator('.detail').getByRole('listitem')).toHaveText(['Review', 'Spec writing']);
    await expect(page.locator('.detail .progress-caption')).toContainText('30% · Current status sentence');
    await page.screenshot({ path: `../evidence/phase-detail-${width}-${colorScheme}.png`, fullPage: true });
    await control('expire', { title: 'Multiple phases' });
    await page.goto('/inbox#preview'); await page.getByRole('tab', { name: 'Replied', exact: true }).click();
    await expect(page.locator('.progress-section').getByRole('listitem')).toHaveText(['Review', 'Spec writing']);
    await page.screenshot({ path: `../evidence/phase-replied-${width}-${colorScheme}.png`, fullPage: true });
  });
}
