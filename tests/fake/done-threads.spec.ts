import { expect, test, type Page } from '@playwright/test';

const titles = ['Initial note', 'Additional note', 'Choose a color', 'Follow-up note'];
const asks = ['Show the related notes', 'Choose a color and follow up'];

const row = (page: Page, subject: string) => page.getByTestId('row').filter({ hasText: subject });

async function seed(page: Page, allFyi = false) {
  await page.request.post('/__fake/reset');
  const messages = [
    ...titles.map((title, index) => ({
      title, sender_id: 'agent:notes', thread: 'Color planning', ask: asks[index < 2 ? 0 : 1],
      message_type: index === 2 && !allFyi ? 'request' : 'fyi', done: true,
    })),
    { title: 'Another sender', sender_id: 'agent:other', thread: 'Color planning', done: true },
    { title: 'Standalone answer', sender_id: 'agent:notes', done: true },
    { title: 'Standalone FYI', sender_id: 'agent:notes', message_type: 'fyi', done: true },
    { title: 'Partly answered result', sender_id: 'agent:notes', thread: 'Open planning', done: true },
    { title: 'First open request', sender_id: 'agent:notes', thread: 'Open planning', done: false },
    { title: 'Second open request', sender_id: 'agent:notes', thread: 'Open planning', done: false },
  ];
  for (const [i, message] of messages.entries()) {
    const { done, ...payload } = message;
    await page.request.post('/__fake/send', { data: { message: {
      message_id: `done-thread-${i}`, message_type: 'request', ...payload,
    } } });
  }
  await page.route('**/app/config.json', async route => {
    const response = await route.fetch();
    const json = await response.json();
    json.flags.fyiInbox = true;
    await route.fulfill({ response, json });
  });
  await page.route(/\/v2\/inbox(?:\?|$)/, async route => {
    const response = await route.fetch();
    const json = await response.json();
    for (const item of json.items) {
      const i = messages.findIndex(m => m.title === item.message.title);
      if (i < 0) continue;
      const message = messages[i];
      item.created_at_ms = 1797782400000 + i * 60000;
      if (!message.done) continue;
      item.acknowledged = true;
      item.seen = true;
      item.terminal = {
        state: 'answered', at_ms: 1797786000000, by_this_person: true,
        answer: { kind: message.message_type === 'fyi' ? 'acknowledged' : 'reply' },
      };
    }
    await route.fulfill({ response, json });
  });
}

test('a thread made up entirely of acknowledged FYIs is listed in Replied', async ({ page }) => {
  await seed(page, true);
  await page.goto('/inbox');
  await page.getByRole('tab', { name: 'Replied' }).click();
  await expect(row(page, titles[3])).toContainText('Thread · 4 messages');
  await row(page, titles[3]).click();
  const timeline = page.getByRole('complementary', { name: 'Thread', exact: true });
  await expect(timeline.locator('.thread-subject')).toHaveText([...titles].reverse());
  await expect(timeline.locator('.thread-member small')).toHaveText(titles.map(() => 'Acknowledged'));
});

for (const width of [1280, 390]) for (const colorScheme of ['light', 'dark'] as const) {
  test(`Replied thread marks, member details and Back at ${width} ${colorScheme}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await seed(page);
    await page.goto('/inbox');
    await expect(row(page, 'First open request')).toHaveCount(1);
    await expect(row(page, 'Second open request')).toHaveCount(1);
    const inboxOrder = await page.getByTestId('row').allTextContents();
    const inboxHeadings = await page.locator('.list-heading').allTextContents();
    await page.getByRole('tab', { name: 'Replied' }).click();
    const summary = row(page, titles[3]);
    await expect(summary).toContainText('Thread · 4 messages');
    for (const title of titles.slice(0, -1)) await expect(row(page, title)).toHaveCount(0);
    await expect(row(page, 'Another sender')).not.toContainText('Thread ·');
    await expect(row(page, 'Partly answered result')).not.toContainText('Thread ·');
    await expect(row(page, 'Standalone answer')).not.toContainText('Thread ·');
    const fyiSummary = page.locator('.fyi-summary');
    await expect(fyiSummary).toHaveCount(1);
    await expect(fyiSummary).not.toContainText('Follow-up note');
    await summary.click();
    const timeline = page.getByRole('complementary', { name: 'Thread', exact: true });
    await expect(timeline.locator('.thread-subject')).toHaveText([...titles].reverse());
    await expect(timeline.locator('.thread-request')).toHaveText([...asks].reverse());
    await expect(timeline.locator('[aria-current=true]')).toContainText(titles[3]);
    await expect(timeline).not.toContainText('Another sender');
    const acknowledged = timeline.getByRole('button', { name: /Follow-up note.*Acknowledged/ });
    const answered = timeline.getByRole('button', { name: /Choose a color.*Answered/ });
    const plain = acknowledged.locator('.row-symbol');
    const tile = answered.locator('.row-symbol.row-tile--check');
    const dark = colorScheme === 'dark';
    if (width === 1280) {
      const closeChat = page.getByRole('button', { name: 'Close chat', exact: true });
      if (await closeChat.isVisible()) await closeChat.click();
    }
    await page.mouse.move(width - 1, 0);
    await expect(acknowledged).toHaveAttribute('aria-current', 'true');
    await expect(plain.locator('svg circle')).toHaveCount(1);
    await expect(plain.locator('svg path')).toHaveAttribute('d', 'm7.8 12.4 2.9 2.9 5.6-6.2');
    await expect(plain).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(plain).toHaveCSS('color', dark ? 'rgb(53, 31, 55)' : 'rgb(255, 255, 255)');
    await expect(plain.locator('svg')).toHaveCSS('width', '17px');
    await expect(tile.locator('svg path')).toHaveAttribute('d', 'm4 12 5 5L20 6');
    const tileFill = dark ? 'rgb(45, 64, 49)' : 'rgb(225, 233, 223)';
    const tileInk = dark ? 'rgb(195, 223, 201)' : 'rgb(56, 89, 67)';
    await expect(tile).toHaveCSS('background-color', tileFill);
    await expect(tile).toHaveCSS('color', tileInk);
    await expect(acknowledged).toBeInViewport({ ratio: 1 });
    await expect(answered).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: testInfo.outputPath(`acknowledged-selected-${width}-${colorScheme}.png`) });
    await answered.click();
    if (width === 390) await page.goBack();
    await page.mouse.move(width - 1, 0);
    await expect(answered).toHaveAttribute('aria-current', 'true');
    await expect(plain).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(plain).toHaveCSS('color', dark ? 'rgb(95, 211, 188)' : 'rgb(15, 102, 87)');
    await expect(tile).toHaveCSS('background-color', tileFill);
    await expect(tile).toHaveCSS('color', tileInk);
    await expect(acknowledged).toBeInViewport({ ratio: 1 });
    await expect(answered).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: testInfo.outputPath(`answered-selected-${width}-${colorScheme}.png`) });
    for (const title of titles) {
      await timeline.getByRole('button', { name: new RegExp(title) }).click();
      await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
      if (width === 390) {
        await page.goBack();
        await expect(timeline.locator('[aria-current=true]')).toContainText(title);
      }
    }
    await timeline.getByRole('button', { name: '‹ Replied', exact: true }).click();
    await expect(summary).toBeVisible();
    await expect(timeline).toHaveCount(0);
    await row(page, 'Standalone answer').click();
    await expect(page.getByRole('heading', { name: 'Standalone answer' })).toBeVisible();
    await expect(timeline).toHaveCount(0);
    if (width === 390) await page.goBack();
    await page.getByRole('tab', { name: 'Inbox', exact: true }).click();
    expect(await page.getByTestId('row').allTextContents()).toEqual(inboxOrder);
    expect(await page.locator('.list-heading').allTextContents()).toEqual(inboxHeadings);
  });
}
