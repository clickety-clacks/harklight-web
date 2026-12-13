import { expect, test, type Page } from '@playwright/test';

const control = (page: Page, what: string, data: unknown = {}) => page.request.post(`/__fake/${what}`, { data });
const foreground = (page: Page) => page.evaluate(() => {
  Object.defineProperty(document, 'hasFocus', { configurable: true, value: () => true });
  window.dispatchEvent(new Event('focus'));
});
const waitForFocusFeed = (page: Page, screen: 'inbox' | 'settings') => expect.poll(async () => {
  const state = await (await control(page, 'state')).json();
  return state.feeds > 0 && state.focusReports.at(-1)?.screen === screen;
}).toBe(true);
const row = (page: Page, title: string) => page.getByTestId('row').filter({ has: page.getByText(title, { exact: true }) });
async function setup(page: Page) {
  await control(page, 'reset');
  await control(page, 'progress-seen-flag', { on: true });
  await control(page, 'progress-seen', { version: true });
  for (const title of ['Show first', 'Show second']) await control(page, 'send', {
    chat: true, message: { sender_id: 'agent:show', message_id: title, message_type: 'request', title, body: `Body for ${title}` },
  });
  const inbox = await (await page.request.get('/v2/inbox')).json();
  const id = (title: string) => inbox.items.find((i: any) => i.message.title === title).item_id as string;
  await page.setViewportSize({ width: 390, height: 850 });
  return id;
}
const show = (page: Page, item_id: string, show_id: string, target = 'message', delivery = 'both', held_ms = 0) =>
  control(page, 'show', { delivery, show: { show_id, item_id, device_id: 'browser-example', target, held_ms } });
const showUrl = (page: Page, url: string, show_id: string, delivery = 'both') =>
  control(page, 'show', { delivery, show: { show_id, device_id: 'browser-example', target: 'url', url, held_ms: 0 } });
const title = (page: Page) => page.locator('.detail .msg-title');

test('a URL Show opens a new tab once across SSE and held Focus delivery', async ({ page, context }) => {
  await setup(page);
  const url = 'https://example.test/pushed?from=focus#section';
  await context.route('https://example.test/**', route => route.fulfill({ body: 'Pushed page' }));
  await page.goto('/inbox#preview'); await foreground(page);
  await waitForFocusFeed(page, 'inbox');
  const originalUrl = page.url();

  const popup = page.waitForEvent('popup');
  await showUrl(page, url, 'url-show');
  const opened = await popup;
  await expect(opened).toHaveURL(url);
  await expect(page).toHaveURL(originalUrl);
  await opened.close();

  const held = page.waitForResponse(async response => response.url().endsWith('/devices/me/focus') &&
    (await response.json()).show?.show_id === 'url-show');
  await page.bringToFront(); await foreground(page);
  await held;
  // The next live Show travels through the same ownership and deduplication path.
  const next = page.waitForEvent('popup');
  await showUrl(page, 'https://example.test/next', 'next-url-show', 'sse');
  await expect(await next).toHaveURL('https://example.test/next');
  expect(context.pages()).toHaveLength(2);
});

test('a blocked URL Show offers a one-click link while Chat stays open', async ({ page, context }) => {
  const id = await setup(page);
  const url = 'https://example.test/blocked';
  await context.route(url, route => route.fulfill({ body: 'Pushed page' }));
  await page.addInitScript(() => { window.open = () => null; });
  await page.goto('/inbox#preview'); await foreground(page);
  await waitForFocusFeed(page, 'inbox');
  await show(page, id('Show first'), 'chat-before-url', 'chat', 'sse');
  const chat = page.getByRole('dialog');
  await expect(chat).toBeVisible();
  const draft = chat.getByRole('textbox', { name: 'Write a message' });
  await draft.fill('Keep this draft');

  await showUrl(page, url, 'blocked-url-show', 'focus');
  await foreground(page);
  const link = chat.getByRole('link', { name: 'Open link in a new tab' });
  await expect(chat.getByRole('status')).toContainText('Your browser blocked a link from opening.');
  await expect(link).toHaveAttribute('href', url);
  const popup = page.waitForEvent('popup');
  await link.click();
  await expect(await popup).toHaveURL(url);
  await expect(link).toHaveCount(0);
  await expect(draft).toHaveValue('Keep this draft');
});

test('Show opens message and Chat, keeps drafts, and never marks Seen or acknowledges', async ({ page }) => {
  const id = await setup(page);
  await page.goto('/inbox#preview'); await foreground(page);
  await expect(page.getByTestId('row').first()).toBeVisible();
  const writes: string[] = [];
  page.on('request', r => { if (r.method() === 'POST' && /\/(seen|acknowledge|answer)$/.test(new URL(r.url()).pathname)) writes.push(r.url()); });
  await show(page, id('Show first'), 'message-first');
  await expect(title(page)).toHaveText('Show first');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await show(page, id('Show second'), 'chat-second', 'chat');
  await expect(title(page)).toHaveText('Show second');
  const draft = page.getByRole('textbox', { name: 'Write a message' });
  await draft.fill('Keep this unsent draft');
  await show(page, id('Show first'), 'back-first');
  await expect(title(page)).toHaveText('Show first');
  await show(page, id('Show second'), 'back-chat', 'chat');
  await expect(draft).toHaveValue('Keep this unsent draft');
  expect(writes).toEqual([]);
  await page.setViewportSize({ width: 1280, height: 850 });
  await row(page, 'Show second').click();
  await expect.poll(() => writes.map(x => new URL(x).pathname.split('/').at(-1))).toEqual(['seen']);
});

test('duplicate SSE and Focus deliveries navigate once and never advance the feed cursor', async ({ page }) => {
  const id = await setup(page);
  await page.goto('/inbox#preview'); await foreground(page);
  await expect(page.getByTestId('row').first()).toBeVisible();
  const before = await page.evaluate(() => history.length);
  const rev = (await (await control(page, 'state')).json()).v2Rev;
  await show(page, id('Show first'), 'duplicate');
  await expect(title(page)).toHaveText('Show first');
  await foreground(page); // Held Focus PUT returns the same show_id as SSE.
  await expect.poll(async () => (await (await control(page, 'state')).json()).focusReports.at(-1)?.screen).toBe('message');
  await show(page, id('Show first'), 'duplicate', 'message', 'sse');
  expect(await page.evaluate(() => history.length)).toBe(before + 1);
  expect((await (await control(page, 'state')).json()).v2Rev).toBe(rev);
});

test('a fresh held Focus response navigates and the resulting Focus report completes', async ({ page }) => {
  const id = await setup(page);
  await page.goto('/inbox#preview'); await foreground(page);
  await expect.poll(async () => (await (await control(page, 'state')).json()).focusReports.length).toBeGreaterThan(0);
  await show(page, id('Show first'), 'held-message', 'message', 'focus');
  await foreground(page);
  await expect(title(page)).toHaveText('Show first');
  await expect.poll(async () => (await (await control(page, 'state')).json()).focusReports.at(-1)?.screen).toBe('message');
});

test('a held Show older than an intentional open yields to the person', async ({ page }) => {
  const id = await setup(page);
  await page.goto('/inbox#preview'); await foreground(page);
  await row(page, 'Show first').click();
  await expect(title(page)).toHaveText('Show first');
  await show(page, id('Show second'), 'old-held', 'chat', 'focus', 10_000);
  const n = (await (await control(page, 'state')).json()).focusReports.length;
  await foreground(page);
  await expect.poll(async () => (await (await control(page, 'state')).json()).focusReports.length).toBeGreaterThan(n);
  await expect(title(page)).toHaveText('Show first');
});

test('an accessible item outside the list is read before Show, and an unavailable item leaves the screen alone', async ({ page }) => {
  const id = await setup(page);
  const older = id('Show second');
  await page.route(/\/v2\/inbox(?:\?|$)/, async route => {
    const response = await route.fetch(); const data = await response.json();
    data.items = data.items.filter((i: any) => i.item_id !== older);
    await route.fulfill({ response, json: data });
  });
  await page.goto('/inbox#preview'); await foreground(page);
  await expect(row(page, 'Show second')).toHaveCount(0);
  const read = page.waitForResponse(r => new URL(r.url()).pathname === `/v2/items/${older}`);
  await show(page, older, 'older');
  expect((await read).ok()).toBe(true);
  await expect(title(page)).toHaveText('Show second');
  const missing = page.waitForResponse(r => new URL(r.url()).pathname === '/v2/items/missing');
  await show(page, 'missing', 'unavailable');
  expect((await missing).status()).toBe(404);
  await expect(title(page)).toHaveText('Show second');
});

test('same-cookie ownership handoff during an awaited item read acts only in the new foreground tab', async ({ page, context }) => {
  const id = await setup(page);
  await context.addInitScript(() => {
    Object.defineProperty(document, 'hasFocus', { configurable: true, value: () => false });
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
  });
  const older = id('Show second');
  await context.route(/\/v2\/inbox(?:\?|$)/, async route => {
    const response = await route.fetch(); const data = await response.json();
    data.items = data.items.filter((i: any) => i.item_id !== older);
    await route.fulfill({ response, json: data });
  });
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  let reading = false;
  await page.route(`**/v2/items/${older}`, async route => { reading = true; await held; await route.continue(); });
  await page.goto('/inbox#preview'); await foreground(page);
  const other = await context.newPage();
  await other.setViewportSize({ width: 390, height: 850 });
  await other.goto('/settings#preview');
  try {
    await show(page, older, 'handoff');
    await expect.poll(() => reading).toBe(true);
    await foreground(other);
    await expect(title(other)).toHaveText('Show second');
    release();
    await expect(title(page)).toHaveCount(0);
    await foreground(page);
    const n = (await (await control(page, 'state')).json()).focusReports.length;
    await show(page, older, 'handoff', 'message', 'focus'); await foreground(page);
    await expect.poll(async () => (await (await control(page, 'state')).json()).focusReports.length).toBeGreaterThan(n);
    await expect(title(page)).toHaveCount(0);
  } finally { release(); }
});

test('a delayed Focus response cannot override an intentional open after the Server writes it', async ({ page }) => {
  const id = await setup(page);
  await page.goto('/inbox#preview'); await foreground(page);
  await expect.poll(async () => (await (await control(page, 'state')).json()).focusReports.length).toBeGreaterThan(0);
  await page.clock.install();
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  let written = false;
  await page.route('**/v2/devices/me/focus', async route => {
    const response = await route.fetch(); const body = await response.json();
    if (body.show?.show_id === 'delayed-response') { written = true; await held; }
    await route.fulfill({ response, json: body });
  });
  try {
    await show(page, id('Show second'), 'delayed-response', 'message', 'focus');
    const received = page.waitForResponse(async r => new URL(r.url()).pathname.endsWith('/devices/me/focus') && (await r.json()).show?.show_id === 'delayed-response');
    await foreground(page);
    await expect.poll(() => written).toBe(true);
    await row(page, 'Show first').click();
    await expect(title(page)).toHaveText('Show first');
    // Model the response spending time in flight after its age was written.
    await page.clock.fastForward(250);
    release();
    await received;
    await expect.poll(async () => (await (await control(page, 'state')).json()).focusReports.at(-1)?.item_id).toBe(id('Show first'));
    await expect(title(page)).toHaveText('Show first');
  } finally { release(); }
});

for (const start of ['settings', 'different item']) {
  test(`Chat Show installs detail before Chat when starting from ${start}`, async ({ page }) => {
    const id = await setup(page);
    await page.goto(start === 'settings' ? '/settings#preview' : '/inbox#preview');
    if (start === 'settings') await expect(page.getByTestId('connection-status')).toHaveText('Connected');
    else await expect(row(page, 'Show first')).toBeVisible();
    await foreground(page);
    await waitForFocusFeed(page, start === 'settings' ? 'settings' : 'inbox');
    if (start === 'different item') {
      const seen = page.waitForResponse(r => new URL(r.url()).pathname === `/v2/items/${id('Show first')}/seen`);
      await row(page, 'Show first').click();
      await seen;
    }
    const writes: string[] = [];
    page.on('request', r => { if (r.method() === 'POST' && /\/(seen|acknowledge|answer)$/.test(new URL(r.url()).pathname)) writes.push(r.url()); });
    await show(page, id('Show second'), `chat-history-${start}`, 'chat', 'sse');
    const draft = page.getByRole('textbox', { name: 'Write a message' });
    await draft.fill('Draft survives Close and Back');
    await page.getByRole('button', { name: 'Close chat', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(title(page)).toHaveText('Show second');
    await page.goBack();
    if (start === 'settings') await expect(page).toHaveURL(/\/settings$/);
    else await expect(title(page)).toHaveText('Show first');
    await show(page, id('Show second'), `chat-history-again-${start}`, 'chat', 'sse');
    await expect(draft).toHaveValue('Draft survives Close and Back');
    await page.goBack();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(title(page)).toHaveText('Show second');
    expect(writes).toEqual([]);
  });
}

for (const action of ['Close', 'Back']) {
  test(`two distinct Shows of the visible Chat keep one history step for ${action}`, async ({ page }) => {
    const id = await setup(page);
    await page.goto('/settings#preview');
    await expect(page.getByTestId('connection-status')).toHaveText('Connected');
    await foreground(page);
    await waitForFocusFeed(page, 'settings');
    const writes: string[] = [];
    page.on('request', r => { if (r.method() === 'POST' && /\/(seen|acknowledge|answer)$/.test(new URL(r.url()).pathname)) writes.push(r.url()); });
    const firstId = `visible-chat-first-${action}`;
    const secondId = `visible-chat-second-${action}`;
    expect(firstId).not.toBe(secondId);
    await show(page, id('Show second'), firstId, 'chat', 'sse');
    const draft = page.getByRole('textbox', { name: 'Write a message' });
    await draft.fill('Do not replace this draft');
    const historyLength = await page.evaluate(() => history.length);
    await show(page, id('Show second'), secondId, 'chat');
    const held = page.waitForResponse(async r => new URL(r.url()).pathname.endsWith('/devices/me/focus') && (await r.json()).show?.show_id === secondId);
    await foreground(page);
    await held;
    await expect(draft).toHaveValue('Do not replace this draft');
    expect(await page.evaluate(() => history.length)).toBe(historyLength);
    if (action === 'Close') await page.getByRole('button', { name: 'Close chat', exact: true }).click();
    else await page.goBack();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(title(page)).toHaveText('Show second');
    await show(page, id('Show second'), `visible-chat-reopen-${action}`, 'chat', 'sse');
    await expect(draft).toHaveValue('Do not replace this draft');
    expect(writes).toEqual([]);
  });
}
