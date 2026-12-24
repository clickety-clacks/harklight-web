// FYIs and Progress that a real agent sends. Cases that need a failing or held
// response, or a message shape a real agent cannot send, are in
// tests/fake/fyi.spec.ts.

import type { Page } from '@playwright/test';
import { sampleInbox } from './support/sample';
import { expect, test, type Sent, type World } from './support/stack';

const sendProgress = async (world: World, title: string, percent: number) =>
  (await world.agent()).send({ type: 'progress', title, progress: { percent, stage: 'Build' } });
/** The writes sent for these messages, as "<title> <seen|acknowledge|answer>". */
function checkmarkWrites(page: Page, ...sent: Sent[]): string[] {
  const titles = new Map(sent.map((s) => [s.itemId, s.title]));
  const writes: string[] = [];
  page.on('request', (r) => {
    if (r.method() !== 'POST') return;
    const path = new URL(r.url()).pathname;
    // Mark all seen writes several items at once.
    if (path === '/v2/items/seen') {
      for (const { item_id } of r.postDataJSON()?.items ?? []) if (titles.has(item_id)) writes.push(`${titles.get(item_id)} seen`);
      return;
    }
    const m = path.match(/items\/([^/]+)\/(answer|seen|acknowledge)$/);
    if (m && titles.has(m[1])) writes.push(`${titles.get(m[1])} ${m[2]}`);
  });
  return writes;
}
/** A row's own button, named with ", Unseen" until it is seen. */
const rowButton = (page: Page, title: string) =>
  page.getByRole('button', { name: new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(, Unseen)?$`) });
const article = (page: Page, title: string) => page.getByRole('article').filter({ hasText: title });
const tabTo = (page: Page, name: 'Inbox' | 'Replied') => page.getByRole('tab', { name, exact: true }).click();
async function openFyis(page: Page, world: World): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 800 });
  await world.signIn(page);
  await page.getByRole('button', { name: /Open FYIs/ }).click();
}

test('FYI preview, full list, Seen and Acknowledge at phone width using the keyboard', { tag: ['@fyi-progress'] }, async ({ page, world }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  const writes: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && /\/(answer|seen|acknowledge)$/.test(new URL(request.url()).pathname)) {
      writes.push(request.url());
    }
  });

  const agent = await world.agent();
  await agent.send({ type: 'fyi', importance: 'high', title: 'The hosting card expires next month',
    body: 'Renewals after December 1 will fail unless the card is replaced.' });
  await agent.send({ type: 'fyi', title: 'Quarterly report is ready', body: '**Highlights:** All **twelve sections** are written' });
  const week = await agent.send({ type: 'fyi', title: 'Your week ahead', body: 'Nine meetings, two of them moved.' });
  await (await world.device()).answer(week, { choice: 'seen' });
  await world.signIn(page);
  await page.goto('/inbox');
  const summary = page.getByRole('button', { name: 'Open FYIs, 2 unseen' });
  await expect(summary).toContainText('All twelve sections are written');
  await expect(summary.locator('.fyi-preview strong')).toHaveText('twelve sections');
  await expect(summary).not.toContainText(/Highlights|Quarterly report is ready/);
  await expect(summary).toHaveAccessibleDescription(/High priority/);
  await expect(summary).not.toContainText('Nine meetings');
  await expect(page.getByTestId('row').filter({ hasText: 'Quarterly report is ready' })).toHaveCount(0);
  await summary.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'FYIs', exact: true })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Open conversation' })).toHaveCount(0);
  const rows = page.locator('.fyi-open');
  await expect(rows.first()).toHaveAccessibleName('The hosting card expires next month, Unseen');
  await expect(page.getByText('Renewals after December 1 will fail unless the card is replaced.')).toBeVisible();
  await page.getByRole('navigation', { name: 'FYI list controls' }).getByRole('button', { name: 'Sort: Priority' }).press('Space');
  await expect(rows.first()).toHaveAccessibleName('Quarterly report is ready, Unseen');
  await expect(rows).toHaveCount(2);
  expect(writes).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);

  const seenButton = page.getByRole('button', { name: 'Mark seen: Quarterly report is ready' });
  await expect(seenButton).toBeVisible();
  const titleBox = await rowButton(page, 'Quarterly report is ready').boundingBox();
  const seenBox = await seenButton.boundingBox();
  expect(seenBox!.x).toBeGreaterThanOrEqual(titleBox!.x + titleBox!.width);
  // Seen marks it viewed and keeps it listed, still to acknowledge.
  await seenButton.press('Enter');
  await expect(rows.first()).toHaveAccessibleName('Quarterly report is ready');
  await expect(rows).toHaveCount(2);
  // Focus goes to the one that took its place, not to the top of the page.
  await expect(page.getByRole('button', { name: 'Mark seen: The hosting card expires next month' })).toBeFocused();
  const toolbar = page.getByRole('navigation', { name: 'FYI list controls' });
  await toolbar.getByRole('button', { name: 'Back to Inbox' }).press('Enter');
  await expect(page.getByRole('button', { name: 'Open FYIs, 1 unseen' })).toBeFocused();
  await page.keyboard.press('Enter');
  await toolbar.getByRole('button', { name: 'Mark all seen' }).press('Enter');
  await page.getByRole('dialog', { name: 'Mark all FYIs seen?' }).getByRole('button', { name: 'Mark all seen', exact: true }).click();
  await expect(page.locator('.fyi-unseen')).toHaveText('0 unseen');
  await expect(toolbar.getByRole('button', { name: 'Mark all seen' })).toBeDisabled();
  await expect(rows).toHaveCount(2);
  // Two Seen writes, the person's alone: one for the row, one for the rest.
  expect(writes.map((url) => new URL(url).pathname)).toEqual([expect.stringMatching(/\/seen$/), expect.stringMatching(/\/seen$/)]);
  // Acknowledge is the answer the agent hears; each one leaves the list, and focus
  // goes to the Acknowledge that took its place. The list opened again in priority
  // order, where seen FYIs don't count, so with both seen the newest leads.
  await expect(rows.first()).toHaveAccessibleName('Quarterly report is ready');
  await page.getByRole('button', { name: 'Acknowledge: Quarterly report is ready' }).press('Enter');
  await expect(rows).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Acknowledge: The hosting card expires next month' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(rows).toHaveCount(0);
  expect(writes.slice(2).map((url) => new URL(url).pathname.split('/').at(-1))).toEqual(['answer', 'answer']);
  await toolbar.getByRole('button', { name: 'Back to Inbox' }).press('Enter');
  await expect(page.getByRole('tab', { name: 'Inbox' })).toBeFocused();
  await expect(page.locator('.fyi-summary')).toHaveCount(0);
  // All three are in Replied's own list, with nothing left to acknowledge.
  await page.getByRole('tab', { name: 'Replied' }).click();
  await page.getByRole('button', { name: 'Open acknowledged FYIs' }).press('Enter');
  await expect(page.getByRole('heading', { name: 'Acknowledged FYIs', exact: true })).toBeFocused();
  await expect(rows).toHaveCount(3);
  await expect(page.getByRole('button', { name: /^(Mark seen|Acknowledge):/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /, Unseen$/ })).toHaveCount(0);
  await toolbar.getByRole('button', { name: 'Back to Replied' }).press('Enter');
  await expect(page.getByRole('button', { name: 'Open acknowledged FYIs' })).toBeFocused();
});

test('opening a FYI shows detail, reads its history and marks it Seen without acknowledging it', { tag: ['@fyi-progress', '@chat'] }, async ({ page, world }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  const agent = await world.agent();
  const hotel = await agent.send({ type: 'fyi', title: 'Which hotel should I book for Lisbon?' });
  await agent.reply(hotel, 'I can hold either room until 6 PM today.');
  const operations: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (/\/(entries|answer|seen|acknowledge)$/.test(path)) operations.push(`${request.method()} ${path}`);
  });
  await world.signIn(page);
  await page.getByRole('button', { name: /^Open FYIs/ }).press('Enter');
  await page.getByRole('article').filter({ hasText: hotel.title })
    .getByRole('button', { name: `${hotel.title}, Unseen`, exact: true }).press('Enter');
  await expect(page.getByRole('heading', { name: hotel.title })).toBeFocused();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: /^Chat/ }).press('Enter');
  await expect(page.getByRole('dialog').getByText('I can hold either room until 6 PM today.')).toBeVisible();
  expect(operations.some((entry) => /^GET .*\/entries$/.test(entry))).toBe(true);
  expect(operations.filter((entry) => entry.startsWith('POST '))).toEqual([`POST /v2/items/${hotel.itemId}/seen`]);
});

test('desktop FYI keeps the real Inbox and Replied tabs with the approved row treatments', { tag: ['@fyi-progress', '@inbox'] }, async ({ page, world }) => {
  await sampleInbox(world);
  await page.setViewportSize({ width: 1280, height: 800 });
  await world.signIn(page);
  await page.goto('/inbox');
  const digest = page.getByRole('button', { name: 'Open FYIs, 2 unseen' });
  await expect(digest.locator('.fyi-summary-title')).toHaveText('FYI digest · 2 unseen');

  const request = page.getByTestId('row').filter({ hasText: 'Approve the survey questions?' });
  await expect(request.locator('.row-title .t')).toHaveCSS('font-weight', '650');
  await expect(request.locator('.row-title .t')).toHaveCSS('font-size', '17px');
  await expect(request.locator('.row-tile--request')).toBeVisible();

  await digest.press('Enter');
  await expect(page.getByRole('tab', { name: 'Inbox', exact: true })).toBeVisible();
  await expect(page.locator('.main-col').getByRole('heading', { name: 'FYIs', exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Back to Inbox' }).press('Enter');
  await expect(digest).toBeFocused();

  await request.click();
  await page.getByRole('radio', { name: 'Approve' }).check();
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(page.getByTestId('answered')).toBeVisible();
  await page.getByRole('tab', { name: 'Replied', exact: true }).click();
  await expect(digest).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Open acknowledged FYIs' })).toContainText('Nine meetings, two of them moved.');
  await expect(page.getByTestId('row').filter({ hasText: 'Your week ahead' })).toHaveCount(0);
  await expect(request.locator('.row-tile--check')).toBeVisible();
  await page.getByRole('tab', { name: 'Inbox', exact: true }).click();
  await expect(digest).toBeVisible();
  // The answered request stays listed, under History.
  await expect(page.getByRole('tabpanel', { name: 'Inbox' }).getByText('History', { exact: true })).toBeVisible();
  await expect(request).toHaveCount(1);
});

test('Back pressed as the FYI list opens returns focus to the summary', { tag: ['@fyi-progress', '@inbox'] }, async ({ page, world }) => {
  await sampleInbox(world);
  await page.setViewportSize({ width: 1280, height: 800 });
  await world.signIn(page);
  await page.goto('/inbox');
  await expect(page.getByRole('button', { name: /Open FYIs/ })).toBeVisible();
  // In the page, so nothing is painted between the two presses.
  await page.evaluate(async () => {
    document.querySelector<HTMLElement>('.fyi-summary')!.click();
    while (!document.querySelector('.fyi-back')) await new Promise((resolve) => setTimeout(resolve, 0));
    document.querySelector<HTMLElement>('.fyi-back')!.click();
  });
  await expect(page.getByRole('button', { name: /Open FYIs/ })).toBeFocused();
});

async function openProgress(page: Page, world: World): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 800 });
  await world.signIn(page);
  await page.getByRole('button', { name: /^Open Progress/ }).click();
}
const progressControls = (page: Page) => page.getByRole('navigation', { name: 'Progress controls' });

test('Seen and Mark all seen never end Progress, so the agent can keep updating it', { tag: ['@fyi-progress'] }, async ({ page, world }) => {
  const one = await sendProgress(world, 'Progress one', 30);
  const two = await sendProgress(world, 'Progress two', 60);
  const done = await sendProgress(world, 'Progress done', 100);
  const writes = checkmarkWrites(page, one, two, done);
  await openProgress(page, world);
  // Opening the Progress page marks nothing; opening a bar marks that bar.
  expect(writes).toEqual([]);
  await rowButton(page, 'Progress one').click();
  await expect(page.locator('.detail .msg-title')).toHaveText('Progress one');
  await expect.poll(() => writes).toEqual(['Progress one seen']);
  await page.getByRole('button', { name: 'Back to Progress' }).click();
  await expect(page.getByRole('button', { name: 'Progress one', exact: true })).toBeVisible();
  await progressControls(page).getByRole('button', { name: 'Mark all seen' }).click();
  await expect(progressControls(page).getByRole('button', { name: 'Mark all seen' })).toBeDisabled();
  await expect(page.locator('.pbar-new')).toHaveCount(0);
  await expect.poll(() => [...writes].sort()).toEqual(['Progress done seen', 'Progress one seen', 'Progress two seen']);
  // Seen is the person's alone: nothing ended, and the agent can update every bar, finished or not.
  for (const sent of [one, two, done]) expect((await sent.by.message(sent)).acknowledged).toBe(false);
  await one.by.progress(one, 40, 'Build');
  await expect(page.getByRole('button', { name: 'Progress one, Unseen', exact: true })).toBeVisible();
  await done.by.progress(done, 100, 'Build');
  await expect(page.getByRole('button', { name: 'Progress done, Unseen', exact: true })).toBeVisible();
});

test("a Progress bar's own page marks it Seen and offers no Acknowledge", { tag: ['@fyi-progress'] }, async ({ page, world }) => {
  const one = await sendProgress(world, 'Progress one', 30);
  const writes = checkmarkWrites(page, one);
  await openProgress(page, world);
  await rowButton(page, 'Progress one').click();
  await expect(page.locator('.detail .msg-title')).toHaveText('Progress one');
  await expect.poll(() => writes).toEqual(['Progress one seen']);
  await expect(page.locator('.detail').getByRole('button', { name: /^(Seen|Acknowledge)$/ })).toHaveCount(0);
  await expect(page.locator('button.seen-under')).toHaveCount(0);
  await expect(page.getByTestId('seen-done')).toHaveCount(0);
  await one.by.progress(one, 50, 'Build');
});

test('finished Progress that another device acknowledged offers nothing on its own page', { tag: ['@fyi-progress'] }, async ({ page, world }) => {
  const done = await sendProgress(world, 'Progress done', 100);
  await (await world.device()).seen(done);
  const writes = checkmarkWrites(page, done);
  await openProgress(page, world);
  await page.getByRole('button', { name: 'Progress done', exact: true }).click();
  await expect(page.locator('.detail .msg-title')).toHaveText('Progress done');
  await expect(page.locator('.detail').getByRole('button', { name: /^(Seen|Acknowledge)$/ })).toHaveCount(0);
  await expect(page.locator('button.seen-under')).toHaveCount(0);
  await expect(page.getByTestId('seen-done')).toHaveCount(0);
  expect(writes).toEqual([]);
});

test('the digest preserves the literal title of a bodyless FYI', { tag: ['@fyi-progress'] }, async ({ page, world }) => {
  await (await world.agent()).send({ type: 'fyi', title: 'Summary: Renew the hosting card' });
  await world.signIn(page);
  await expect(page.locator('.fyi-summary .fyi-preview')).toHaveText('Summary: Renew the hosting card');
});

test('opening a FYI marks it Seen but does not take it out of Inbox; Acknowledge does', { tag: ['@fyi-progress'] }, async ({ page, world }) => {
  const { quarterly } = await sampleInbox(world);
  const writes = checkmarkWrites(page, quarterly);
  await openFyis(page, world);
  await rowButton(page, 'Quarterly report is ready').click();
  await page.getByRole('button', { name: 'Back to FYIs' }).click();
  await expect(page.getByRole('button', { name: 'Quarterly report is ready', exact: true })).toBeVisible();
  expect(writes).toEqual(['Quarterly report is ready seen']);
  await article(page, 'Quarterly report is ready').getByRole('button', { name: /^Acknowledge:/ }).click();
  await expect(article(page, 'Quarterly report is ready')).toHaveCount(0);
  expect(writes).toEqual(['Quarterly report is ready seen', 'Quarterly report is ready answer']);
});

test('FYIs that ended or were answered without Seen stay reachable and uncounted', { tag: ['@fyi-progress'] }, async ({ page, world }) => {
  const agent = await world.agent();
  await agent.send({ type: 'fyi', title: 'First open notice' });
  await agent.send({ type: 'fyi', title: 'Second open notice' });
  const retracted = await agent.send({ type: 'fyi', title: 'Retracted notice' });
  const answered = await agent.send({ type: 'fyi', title: 'Answered notice' });
  await agent.retract(retracted);
  await agent.lifecycle(answered, 'answered');
  // One already Seen, so that Replied has its seen list.
  const seen = await agent.send({ type: 'fyi', title: 'Seen notice' });
  await (await world.device()).answer(seen, { choice: 'seen' });
  await openFyis(page, world);
  await expect(page.locator('.fyi-unseen')).toHaveText('2 unseen');
  const ended = article(page, 'Retracted notice');
  await expect(ended).toHaveCount(0);
  await expect(article(page, 'Answered notice')).toHaveCount(0);
  const endedRow = page.getByTestId('row').filter({ hasText: 'Retracted notice' });
  await page.locator('.retracted-group summary').click();
  await expect(endedRow).toContainText(/Retracted/i);
  await endedRow.click();
  await expect(page.getByText('The sender retracted this message.')).toBeVisible();
  await tabTo(page, 'Replied');
  await expect(page.getByTestId('row').filter({ hasText: 'Answered notice' })).toBeVisible();
  await expect(page.getByTestId('row').filter({ hasText: 'Retracted notice' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Open acknowledged FYIs' }).click();
  await expect(article(page, 'Answered notice')).toHaveCount(0);
  await expect(ended).toHaveCount(0);
});

test('the open FYI list follows the tab, and Back restores the tab with the pane', { tag: ['@fyi-progress', '@inbox'] }, async ({ page, world }) => {
  const sample = await sampleInbox(world);
  await (await world.device()).answer(sample.survey, { choice: 'approve' });
  await openFyis(page, world);
  const pane = page.locator('.main-col');
  await expect(pane.getByRole('heading', { name: 'FYIs', exact: true })).toBeVisible();
  await tabTo(page, 'Replied');
  await expect(pane.getByRole('heading', { name: 'Acknowledged FYIs', exact: true })).toBeVisible();
  await expect(article(page, 'Your week ahead')).toBeVisible();
  await expect(article(page, 'Quarterly report is ready')).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Replied' })).toBeFocused();
  await tabTo(page, 'Inbox');
  await expect(pane.getByRole('heading', { name: 'FYIs', exact: true })).toBeVisible();
  await expect(article(page, 'Your week ahead')).toHaveCount(0);
  // A message opened on Inbox, then the list on Replied, then Back: Inbox again, with its message.
  await page.getByTestId('row').filter({ hasText: 'Production deploy failed' }).click();
  await expect(pane.getByText('Production deploy failed').first()).toBeVisible();
  await tabTo(page, 'Replied');
  await expect(pane.getByRole('heading', { name: 'Acknowledged FYIs', exact: true })).toBeVisible();
  await page.getByTestId('row').first().click();
  await page.goBack();
  await expect(page.getByRole('tab', { name: 'Replied' })).toHaveAttribute('aria-selected', 'true');
  await expect(pane.getByRole('heading', { name: 'Acknowledged FYIs', exact: true })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('tab', { name: 'Inbox' })).toHaveAttribute('aria-selected', 'true');
  await expect(pane.getByRole('heading', { name: 'FYIs', exact: true })).toBeVisible();
});

test('at phone width each tab has its own FYI card and list', { tag: ['@fyi-progress'] }, async ({ page, world }) => {
  await sampleInbox(world);
  await page.setViewportSize({ width: 390, height: 844 });
  await world.signIn(page);
  await page.goto('/inbox');
  await tabTo(page, 'Replied');
  await page.getByRole('button', { name: 'Open acknowledged FYIs' }).click();
  await expect(article(page, 'Your week ahead')).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('tab', { name: 'Replied' })).toHaveAttribute('aria-selected', 'true');
  await tabTo(page, 'Inbox');
  await page.getByRole('button', { name: 'Open FYIs, 2 unseen' }).click();
  await expect(article(page, 'Your week ahead')).toHaveCount(0);
});

test('Back to the list never leaves Harklight, however the FYI list was reached', { tag: ['@fyi-progress', '@inbox'] }, async ({ page, world }) => {
  await sampleInbox(world);
  await page.setViewportSize({ width: 1280, height: 800 });
  await world.signIn(page);
  await page.goto('/app/config.json');
  await page.goto('/inbox');
  await page.getByRole('button', { name: /Open FYIs/ }).click();
  await tabTo(page, 'Replied');
  await page.getByRole('button', { name: 'Back to Replied' }).click();
  await tabTo(page, 'Inbox');
  await page.getByRole('button', { name: 'Back to Inbox' }).click();
  await expect(page.getByRole('tab', { name: 'Inbox' })).toBeVisible();
  await expect(page.locator('.fyi-list')).toHaveCount(0);
  expect(new URL(page.url()).pathname).toBe('/inbox');
  // From a message on Inbox to Replied's remembered list: its button goes to Replied.
  await page.getByRole('button', { name: /Open FYIs/ }).click();
  await tabTo(page, 'Replied');
  await tabTo(page, 'Inbox');
  await page.getByTestId('row').filter({ hasText: 'Production deploy failed' }).click();
  await tabTo(page, 'Replied');
  await page.getByRole('button', { name: 'Back to Replied' }).click();
  await expect(page.getByRole('tab', { name: 'Replied' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.main-col').getByText('Select a message')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open acknowledged FYIs' })).toBeFocused();
  // Browser Back still walks the steps, each with its own tab and pane.
  await page.goBack();
  await expect(page.getByRole('tab', { name: 'Inbox' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.main-col').getByRole('heading', { name: 'FYIs', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Back to Inbox' }).click();
  await expect(page.locator('.fyi-list')).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Inbox' })).toHaveAttribute('aria-selected', 'true');
  // Forward to a list whose earlier step has changed tab: its button still stays on its tab.
  await page.getByRole('button', { name: /Open FYIs/ }).click();
  await page.goBack();
  await tabTo(page, 'Replied');
  await page.goForward();
  await expect(page.getByRole('tab', { name: 'Inbox' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: 'Back to Inbox' }).click();
  await expect(page.locator('.fyi-list')).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Inbox' })).toHaveAttribute('aria-selected', 'true');
  // A reload shows no list, and one opened after it closes the same way.
  await page.getByRole('button', { name: /Open FYIs/ }).click();
  await page.reload();
  await expect(page.locator('.fyi-list')).toHaveCount(0);
  await page.getByRole('button', { name: /Open FYIs/ }).click();
  await page.getByRole('button', { name: 'Back to Inbox' }).click();
  await expect(page.getByRole('button', { name: /Open FYIs/ })).toBeVisible();
});

for (const width of [390, 1280]) {
  test(`FYI detail Back restores the sort, scroll and row focus at ${width}px`, { tag: ['@fyi-progress'] }, async ({ page, world }) => {
    const agent = await world.agent();
    for (let i = 0; i < 16; i++) await agent.send({ type: 'fyi', title: `FYI notice ${i}` });
    await page.setViewportSize({ width, height: 650 });
    await world.signIn(page);
    await page.getByRole('button', { name: /Open FYIs/ }).click();
    await page.getByRole('navigation', { name: 'FYI list controls' }).getByRole('button', { name: 'Sort: Priority' }).click();
    const list = page.getByRole('main', { name: 'FYIs', exact: true });
    // A row with others below it: opening it marks it Seen, which shortens the row, and the list
    // must still be able to scroll back to where it was.
    const row = list.locator('.fyi-open').nth(12);
    await row.scrollIntoViewIfNeeded();
    const scroll = await list.evaluate((node) => node.scrollTop);
    expect(scroll).toBeGreaterThan(0);
    const name = (await row.getAttribute('aria-label'))!.replace(/, Unseen$/, '');
    const detail = page.getByRole('heading', { name, exact: true });
    await row.click();
    await expect(detail).toBeFocused();
    await page.getByRole('button', { name: 'Back to FYIs' }).press('Enter');
    await expect(row).toBeFocused();
    await expect(page.getByRole('navigation', { name: 'FYI list controls' }).getByRole('button', { name: 'Sort: Posted' })).toBeVisible();
    expect(await list.evaluate((node) => node.scrollTop)).toBe(scroll);
    await page.goForward();
    await expect(detail).toBeFocused();
    await page.goBack();
    await expect(row).toBeFocused();
    expect(await list.evaluate((node) => node.scrollTop)).toBe(scroll);
  });
}

test('narrowing closes FYI Chat and Back restores the list across layouts', { tag: ['@fyi-progress', '@chat'] }, async ({ page, world }) => {
  const agent = await world.agent();
  for (let i = 0; i < 16; i++) await agent.send({ type: 'fyi', title: `FYI resize ${i}` });
  await page.setViewportSize({ width: 1280, height: 650 });
  await world.signIn(page);
  await page.getByRole('button', { name: /Open FYIs/ }).click();
  const toolbar = page.getByRole('navigation', { name: 'FYI list controls' });
  await toolbar.getByRole('button', { name: 'Sort: Priority' }).click();
  const list = page.getByRole('main', { name: 'FYIs', exact: true });
  const target = list.locator('.fyi-open').nth(12);
  await target.scrollIntoViewIfNeeded();
  const scrollTop = await list.evaluate((node) => node.scrollTop);
  expect(scrollTop).toBeGreaterThan(0);
  const title = (await target.getAttribute('aria-label'))!.replace(/, Unseen$/, '');
  const row = rowButton(page, title);
  const detail = page.locator('.detail');
  const chat = detail.getByRole('button', { name: /^Chat/ });

  await row.click();
  await page.locator('.chat-col').getByRole('button', { name: 'Close chat' }).click();
  await chat.click();
  await expect(page.locator('.chat-col')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 650 });
  await expect(chat).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await detail.getByRole('button', { name: 'Back to FYIs' }).click();
  await expect(row).toBeFocused();
  await expect(toolbar.getByRole('button', { name: 'Sort: Posted' })).toBeVisible();
  expect(await list.evaluate((node) => node.scrollTop)).toBe(scrollTop);

  await row.click();
  await chat.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 650 });
  await expect(page.locator('.chat-col')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 650 });
  await expect(chat).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.goBack();
  await expect(row).toBeFocused();
});

test('Back from a Forward-revisited collapsed FYI Chat restores row focus', { tag: ['@fyi-progress', '@chat'] }, async ({ page, world }) => {
  await (await world.agent()).send({ type: 'fyi', title: 'Forward resize FYI' });
  await page.setViewportSize({ width: 390, height: 650 });
  await world.signIn(page);
  await page.getByRole('button', { name: /Open FYIs/ }).click();
  const row = page.getByRole('button', { name: /^Forward resize FYI(, Unseen)?$/ });
  const detail = page.locator('.detail');
  const chat = detail.getByRole('button', { name: /^Chat/ });
  await row.click();
  await chat.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 650 });
  await expect(page.locator('.chat-col')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 650 });
  await expect(chat).toBeVisible();
  await page.goBack();
  await expect(row).toBeFocused();
  await page.goForward();
  await expect(detail).toBeVisible();
  await page.goForward();
  await expect(chat).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await detail.getByRole('button', { name: 'Back to FYIs' }).click();
  await expect(row).toBeFocused();
});

test('switching away from FYI detail restores the other tab pane', { tag: ['@fyi-progress', '@inbox'] }, async ({ page, world }) => {
  const sample = await sampleInbox(world);
  await (await world.device()).answer(sample.survey, { choice: 'approve' });
  await page.setViewportSize({ width: 1280, height: 800 });
  await world.signIn(page);
  await page.goto('/inbox');
  const pane = page.locator('.main-col');
  const fyiTitle = 'Quarterly report is ready';
  const fyiDetail = pane.getByRole('heading', { name: fyiTitle, exact: true });
  await page.getByRole('button', { name: /Open FYIs/ }).click();
  await rowButton(page, fyiTitle).click();
  await tabTo(page, 'Replied');
  await expect(pane.getByText('Select a message')).toBeVisible();
  await page.getByTestId('row').filter({ hasText: 'Approve the survey questions?' }).click();
  const remembered = pane.getByRole('heading', { name: 'Approve the survey questions?', exact: true });
  await expect(remembered).toBeVisible();
  await tabTo(page, 'Inbox');
  await expect(fyiDetail).toBeVisible();
  await tabTo(page, 'Replied');
  await expect(remembered).toBeVisible();
  await page.getByRole('button', { name: 'Open acknowledged FYIs' }).click();
  await expect(pane.getByRole('heading', { name: 'Acknowledged FYIs', exact: true })).toBeVisible();
  await page.goBack();
  await expect(remembered).toBeVisible();
  // Open the list again and remember that pane when leaving the tab.
  await page.getByRole('button', { name: 'Open acknowledged FYIs' }).click();
  await tabTo(page, 'Inbox');
  await expect(pane.getByRole('heading', { name: 'FYIs', exact: true })).toBeVisible();
  await rowButton(page, fyiTitle).click();
  await tabTo(page, 'Replied');
  await expect(pane.getByRole('heading', { name: 'Acknowledged FYIs', exact: true })).toBeVisible();
});

test('Back after the first tab switch returns to Inbox', { tag: ['@inbox'] }, async ({ page, world }) => {
  await sampleInbox(world);
  await page.setViewportSize({ width: 1280, height: 800 });
  await world.signIn(page);
  await page.goto('/inbox');
  await page.getByTestId('row').filter({ hasText: 'Production deploy failed' }).click();
  await tabTo(page, 'Replied');
  await page.goBack();
  await expect(page.getByRole('tab', { name: 'Inbox' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('Select a message')).toBeVisible();
});

test('an answered message the Inbox still lists under History is still shown on return', { tag: ['@inbox'] }, async ({ page, world }) => {
  const { deploy } = await sampleInbox(world);
  await page.setViewportSize({ width: 1280, height: 800 });
  await world.signIn(page);
  const pane = page.locator('.main-col');
  await page.getByTestId('row').filter({ hasText: 'Production deploy failed' }).click();
  await (await world.device()).answer(deploy, { choice: 'hold' });
  await expect(page.getByTestId('answered')).toBeVisible();
  await tabTo(page, 'Replied');
  await expect(pane.getByText('Select a message')).toBeVisible();
  await tabTo(page, 'Inbox');
  await expect(pane.getByRole('heading', { name: 'Production deploy failed' }).first()).toBeVisible();
  await expect(page.getByTestId('row').filter({ hasText: 'Production deploy failed' })).toBeVisible();
});
