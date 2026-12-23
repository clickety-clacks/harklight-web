import { expect, test, type Page } from '@playwright/test';

const control = (page: Page, what: string, data: unknown = {}) => page.request.post(`/__fake/${what}`, { data });
const foreground = (page: Page) => page.evaluate(() => {
  Object.defineProperty(document, 'hasFocus', { configurable: true, value: () => true });
  window.dispatchEvent(new Event('focus'));
});
const show = (page: Page, item_id: string, show_id: string, target: string) =>
  control(page, 'show', { delivery: 'sse', show: { show_id, item_id, device_id: 'browser-example', target, held_ms: 0 } });
const title = (page: Page) => page.locator('.detail .msg-title');
const threadList = (page: Page) => page.getByRole('complementary', { name: 'Thread', exact: true });
const draft = (page: Page) => page.getByRole('textbox', { name: 'Write a message' });

test.afterEach(async ({ page }) => { await control(page, 'reset'); });

async function setup(page: Page, width: number) {
  await control(page, 'reset');
  const messages = [
    { message_id: 'thread-newest', title: 'Newest in thread', thread: 'Release planning', created_at: Date.now() },
    { message_id: 'thread-middle', title: 'Middle of thread', thread: 'Release planning', created_at: Date.now() - 60_000 },
    { message_id: 'thread-oldest', title: 'Oldest in thread', thread: 'Release planning', created_at: Date.now() - 120_000 },
    { message_id: 'standalone', title: 'Standalone message', created_at: Date.now() - 180_000 },
    { message_id: 'other', title: 'Another message', created_at: Date.now() - 240_000 },
  ];
  for (const m of messages) {
    const response = await control(page, 'send', { chat: true, message: {
      sender_id: 'agent:thread-show', display_name: 'Release assistant', message_type: 'request', body: `Body for ${m.title}`, ...m,
    } });
    expect(response.ok()).toBe(true);
  }
  const inbox = await (await page.request.get('/v2/inbox')).json();
  const id = (t: string) => inbox.items.find((i: any) => i.message.title === t).item_id as string;
  await page.setViewportSize({ width, height: 850 });
  await page.goto('/inbox#preview');
  await foreground(page);
  await expect(page.getByTestId('row').first()).toBeVisible();
  await expect.poll(async () => (await (await control(page, 'state')).json()).feeds).toBeGreaterThan(0);
  return id;
}

for (const width of [390, 1280]) {
  test(`a thread Show opens the item's thread positioned at the item at ${width}`, async ({ page }) => {
    const id = await setup(page, width);
    await show(page, id('Middle of thread'), `thread-middle-${width}`, 'thread');
    await expect(threadList(page)).toBeVisible();
    await expect(threadList(page).locator('[aria-current=true]')).toContainText('Middle of thread');
    if (width === 390) await expect(title(page)).toHaveCount(0);
    else await expect(title(page)).toHaveText('Middle of thread');
  });

  test(`a thread Show of an item without a thread opens the message at ${width}`, async ({ page }) => {
    const id = await setup(page, width);
    await show(page, id('Standalone message'), `thread-standalone-${width}`, 'thread');
    await expect(title(page)).toHaveText('Standalone message');
    await expect(threadList(page)).toHaveCount(0);
  });

  test(`a message Show closes an open Chat and shows the message at ${width}`, async ({ page }) => {
    const id = await setup(page, width);
    // Another item's Chat.
    await show(page, id('Another message'), `chat-other-${width}`, 'chat');
    await expect(title(page)).toHaveText('Another message');
    await expect(draft(page)).toBeVisible();
    await show(page, id('Standalone message'), `message-standalone-${width}`, 'message');
    await expect(title(page)).toHaveText('Standalone message');
    await expect(draft(page)).toHaveCount(0);
    // The same item's Chat.
    await show(page, id('Standalone message'), `chat-standalone-${width}`, 'chat');
    await expect(draft(page)).toBeVisible();
    await show(page, id('Standalone message'), `message-again-${width}`, 'message');
    await expect(title(page)).toHaveText('Standalone message');
    await expect(draft(page)).toHaveCount(0);
  });

  test(`a chat Show still opens Chat at ${width}`, async ({ page }) => {
    const id = await setup(page, width);
    await show(page, id('Standalone message'), `message-first-${width}`, 'message');
    await expect(title(page)).toHaveText('Standalone message');
    await expect(draft(page)).toHaveCount(0);
    await show(page, id('Another message'), `chat-another-${width}`, 'chat');
    await expect(title(page)).toHaveText('Another message');
    await expect(draft(page)).toBeVisible();
    if (width === 390) await expect(page.getByRole('dialog')).toBeVisible();
  });
}

test('a thread Show at a wide width keeps the thread list as the Back destination after a resize', async ({ page }) => {
  const id = await setup(page, 1280);
  await show(page, id('Middle of thread'), 'thread-resize', 'thread');
  await expect(title(page)).toHaveText('Middle of thread');
  await page.setViewportSize({ width: 390, height: 850 });
  await page.getByRole('button', { name: 'Back to thread', exact: true }).click();
  await expect(threadList(page)).toBeVisible();
  await expect(threadList(page).locator('[aria-current=true]')).toContainText('Middle of thread');
  await expect(title(page)).toHaveCount(0);
});

test('a browser notification open keeps the wide Chat panel open', async ({ page }) => {
  const id = await setup(page, 1280);
  await page.route('**/app/config.json', async route => {
    const response = await route.fetch();
    const config = await response.json();
    await route.fulfill({ response, json: { ...config, flags: { ...config.flags, browserPush: true } } });
  });
  await page.route('**/v2/browser-push/intents/thread-show-intent', route => route.fulfill({ json: { item_id: id('Standalone message') } }));
  await page.goto('/inbox?notification=thread-show-intent#preview');
  await expect(title(page)).toHaveText('Standalone message');
  await expect(draft(page)).toBeVisible();
});
