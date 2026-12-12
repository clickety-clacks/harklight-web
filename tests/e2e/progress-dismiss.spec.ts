// Dismissing a Progress message that a real agent sends and updates. Lost
// responses, refusals and missing capabilities are in
// tests/fake/progress-dismiss.spec.ts.

import type { Page } from '@playwright/test';
import { expect, test, type Sent, type World } from './support/stack';

const title = 'Build progress';
const other = 'Test progress';

async function setup(world: World): Promise<{ build: Sent; tests: Sent }> {
  const agent = await world.agent();
  const build = await agent.send({ type: 'progress', title, progress: { percent: 30, stage: 'Build' } });
  const tests = await agent.send({ type: 'progress', title: other, progress: { percent: 40, stage: 'Test' } });
  return { build, tests };
}

async function openList(page: Page) {
  // A whole new load, from a blank page: nothing kept in memory or in history.
  await page.goto('about:blank');
  await page.goto('/inbox');
  await page.getByRole('button', { name: /^Open FYIs/ }).click();
}
const dismiss = (page: Page) => page.getByRole('button', { name: `Dismiss: ${title}`, exact: true });
const entry = (page: Page) => page.getByRole('button', { name: title, exact: true });
const inboxItem = async (page: Page, sent: Sent) =>
  (await (await page.request.get('/v2/inbox')).json()).items.find((i: any) => i.item_id === sent.itemId);

for (const width of [390, 1280]) for (const colorScheme of ['light', 'dark'] as const) {
  test(`dismiss, reload, same-item reappearance and Chat at ${width} ${colorScheme}`, { tag: ['@fyi-progress'] }, async ({ page, world }, info) => {
    await page.setViewportSize({ width, height: 850 });
    await page.emulateMedia({ colorScheme });
    const { build } = await setup(world);
    await world.signIn(page);
    await openList(page);
    await expect(dismiss(page)).toBeVisible();
    await page.screenshot({ path: info.outputPath(`dismiss-${width}-${colorScheme}.png`), fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    const item = await inboxItem(page, build);
    const writes: string[] = [];
    page.on('request', (r) => { if (r.method() !== 'GET' && /\/v2\/items\//.test(r.url())) writes.push(new URL(r.url()).pathname); });
    await dismiss(page).click();
    await expect(entry(page)).toHaveCount(0);
    // Dismissing writes only the dismissal: no Seen, no read position.
    expect(writes).toEqual([`/v2/items/${item.item_id}/dismiss`]);
    const after = await (await page.request.get(`/v2/items/${item.item_id}`)).json();
    expect(after.item.seen).toBe(item.seen);
    expect(after.item.chat.read_position).toBe(item.chat.read_position);
    await openList(page);
    await expect(entry(page)).toHaveCount(0);
    // The history-backed direct detail remains readable when dismissed.
    await page.evaluate((key) => { history.pushState({ selected: key, fyi: true, tab: 'inbox' }, '', '/inbox'); dispatchEvent(new PopStateEvent('popstate')); }, `${item.sender}\u0000${item.item_id}`);
    await expect(page.locator('.detail .msg-title')).toHaveText(title);
    await page.reload();
    await expect(page.locator('.detail .msg-title')).toHaveText(title);
    if (width === 390) await page.getByRole('button', { name: /^Chat/ }).click();
    await expect(page.getByRole('textbox', { name: 'Write a message' })).toBeVisible();
    await build.by.progress(build, 60, 'Build');
    await openList(page);
    await expect(entry(page)).toHaveCount(1);
    const items = (await (await page.request.get('/v2/inbox')).json()).items;
    expect(items.filter((i: any) => i.item_id === item.item_id)).toHaveLength(1);
  });
}

test('completed Progress is dismissible', { tag: ['@fyi-progress'] }, async ({ page, world }) => {
  const { build } = await setup(world);
  await (await world.agent()).send({ type: 'fyi', title: 'Quarterly report is ready' });
  await build.by.progress(build, 100, 'Build');
  await build.by.lifecycle(build, 'expired');
  await world.signIn(page);
  const row = page.getByTestId('row').filter({ hasText: title });
  await expect(row).toBeVisible();
  await dismiss(page).click();
  await expect(row).toHaveCount(0);
  // An ordinary FYI, on screen in the list, offers no Dismiss.
  await page.getByRole('button', { name: /^Open FYIs/ }).click();
  await expect(page.getByRole('button', { name: /^Quarterly report is ready(, Unseen)?$/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Dismiss: Quarterly report is ready', exact: true })).toHaveCount(0);
});

for (const width of [390, 1280]) {
  test(`dismissed Progress keeps existing and new chat-reply rows at ${width}px`, { tag: ['@fyi-progress', '@chat'] }, async ({ page, world }) => {
    await page.setViewportSize({ width, height: 850 });
    const { build } = await setup(world);
    await build.by.reply(build, 'An existing reply');
    await world.signIn(page);
    await openList(page);
    await dismiss(page).click();
    await expect(entry(page)).toHaveCount(0);
    await page.getByRole('button', { name: 'Back to Inbox' }).click();
    const reply = page.getByTestId('reply-row').filter({ hasText: title });
    await expect(reply).toBeVisible();
    await expect(reply).toContainText('An existing reply');
    await build.by.reply(build, 'A newer chat reply');
    await expect(reply).toContainText('A newer chat reply');
    await expect(reply).toHaveCount(1);
    await expect(page.getByTestId('row').filter({ hasText: title })).toHaveCount(0);
    const item = await inboxItem(page, build);
    expect(item.progress_dismissed).toBe(true);
    expect(item.request_revision).toBe(1);
    expect(item.chat.unread_replies).toBeGreaterThan(0);
    await reply.click();
    await expect(page.getByRole('textbox', { name: 'Write a message' })).toBeVisible();
    await expect(page.locator('.detail .msg-title')).toHaveText(title);
    await expect(page.getByText('A newer chat reply', { exact: true }).first()).toBeVisible();
  });
}

test('an unrelated edit keeps a dismissal; new Progress brings it back', { tag: ['@fyi-progress'] }, async ({ page, world }) => {
  const { build } = await setup(world);
  await world.signIn(page);
  await openList(page);
  await dismiss(page).click();
  await expect(entry(page)).toHaveCount(0);
  await build.by.revise(build, 'An unrelated wording edit');
  expect((await inboxItem(page, build)).progress_dismissed).toBe(true);
  await openList(page);
  await expect(entry(page)).toHaveCount(0);
  await build.by.progress(build, 80, 'Build');
  await expect(entry(page)).toHaveCount(1);
});

for (const width of [390, 1280]) {
  test(`keyboard Dismiss keeps list and detail focus at ${width}px`, { tag: ['@fyi-progress'] }, async ({ page, world }) => {
    await page.setViewportSize({ width, height: 850 });
    await setup(world);
    await world.signIn(page);
    await openList(page);
    const controls = page.locator('.fyi-entries .progress-dismiss button');
    await expect(controls).toHaveCount(2);
    await controls.first().focus();
    await page.keyboard.press('Enter');
    await expect(controls).toHaveCount(1);
    await expect(controls.first()).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(controls).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'FYIs', exact: true })).toBeFocused();
    await setup(world);
    await openList(page);
    await page.getByRole('button', { name: title, exact: true }).click();
    const detailDismiss = page.locator('.detail').getByRole('button', { name: `Dismiss: ${title}`, exact: true });
    await detailDismiss.focus();
    await page.keyboard.press('Enter');
    await expect(detailDismiss).toHaveCount(0);
    await expect(page.locator('.detail .msg-title')).toBeFocused();
  });
}
