import { expect, test, type Page } from '@playwright/test';

const control = async (page: Page, what: string, data: unknown = {}) => (await page.request.post(`/__fake/${what}`, { data })).json();

const A = 'Signing key expired, release is blocked';
const B = 'Nightly dependency report';
const C = 'Pick a date for the demo';
const D = 'Choose a cover image';
const E = 'Refund for order 1182';

const idOf = (title: string) => 'it_' + Buffer.from(`agent:example\0${title}`).toString('base64url');

const send = (page: Page, title: string, score: number, extra: Record<string, unknown> = {}) => control(page, 'send', {
  chat: true,
  message: {
    sender_id: 'agent:example', message_id: title, title, body: `About: ${title}`, message_type: 'request',
    urgency: score >= 0.7 ? 'high' : 'normal', x_rank: { score }, ...extra,
  },
});

/** Five waiting messages in Priority order; A and B carry High. */
async function setup(page: Page, on = true) {
  await control(page, 'reset');
  await control(page, 'clear');
  await control(page, 'importance', { on });
  for (const [title, score] of [[A, 0.76], [B, 0.72], [C, 0.6], [D, 0.5], [E, 0.3]] as const) await send(page, title, score);
}

const rows = (page: Page) => page.getByTestId('row');
const row = (page: Page, title: string) => rows(page).filter({ has: page.getByText(title, { exact: true }) });
const titles = (page: Page) => rows(page).locator('.row-title .t').allTextContents();
// A row's top line, which never holds a control.
const openRow = (page: Page, title: string) => row(page, title).click({ position: { x: 80, y: 12 } });
const heading = (page: Page) => page.locator('.detail .msg-title');
const viewLine = (page: Page) => page.locator('.detail .msg-mark');
const control_ = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
type Sent = { route: 'opened' | 'importance-mark'; title: string; body: any };
const sent = async (page: Page, route?: Sent['route']): Promise<Sent[]> =>
  (await control(page, 'importance-requests') as Sent[]).filter((r) => !route || r.route === route);
const lastSent = async (page: Page, route: Sent['route']) => (await sent(page, route)).at(-1);
const list = (position: number, waiting_above: number, order = 'priority') => ({ via: 'list', order, position, waiting_above });
const expectOpened = (page: Page, count: number) => expect.poll(async () => (await sent(page, 'opened')).length).toBe(count);

async function load(page: Page) {
  await page.goto('/inbox');
  await expect(rows(page)).toHaveCount(5);
}

test('Not pressing is offered on High rows only, moves the message at once, and Undo reverses it', async ({ page }) => {
  await setup(page);
  await load(page);
  await expect(row(page, A).locator('.row-meta')).toHaveText('High priority · Not pressing · Needs an answer');
  await expect(control_(page, 'Not pressing')).toHaveCount(2);
  await expect(row(page, C).locator('.quiet-control')).toHaveCount(0);

  // The words take the size and color of their line.
  const style = await row(page, A).locator('.row-meta').evaluate((line) => {
    const words = line.querySelector('button')!;
    const of = (e: Element) => [getComputedStyle(e).fontSize, getComputedStyle(e).color];
    return { line: of(line), words: of(words) };
  });
  expect(style.words).toEqual(style.line);

  await row(page, B).getByRole('button', { name: 'Not pressing', exact: true }).click();
  await expect(row(page, B).locator('.row-meta')).toHaveText('Marked not pressing · Undo');
  await expect(row(page, B)).not.toHaveClass(/row--high/);
  await expect.poll(() => titles(page)).toEqual([A, C, D, B, E]);
  // No Idempotency-Key on either route: a key would show here.
  expect(await lastSent(page, 'importance-mark')).toEqual({
    route: 'importance-mark', title: B, body: { mark: 'not_pressing', request_revision: 1, context: list(2, 1) },
  });
  // The tap is not an open.
  await expect(heading(page)).toHaveCount(0);
  expect(await sent(page, 'opened')).toEqual([]);

  // The mark and its Undo are in the message's own view too, with no Buried.
  await openRow(page, B);
  await expect(viewLine(page)).toHaveText('Needs an answer · Marked not pressing · Undo');
  await expect(control_(page, 'Buried')).toHaveCount(0);

  await row(page, B).getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => titles(page)).toEqual([A, B, C, D, E]);
  await expect(row(page, B).locator('.row-meta')).toHaveText('High priority · Not pressing · Needs an answer');
  await expect(viewLine(page)).toHaveCount(0);
  expect((await lastSent(page, 'importance-mark'))!.body).toMatchObject({ mark: 'none', context: list(4, 3) });
});

test('nothing moves until the Server answers, and a refused write says so', async ({ page }) => {
  await setup(page);
  await load(page);
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/importance-mark', async (route) => {
    await held;
    await route.fulfill({ status: 400, json: { error: 'unsupported', retryable: false, request_id: 'rq_example' } });
  });
  const tap = row(page, A).getByRole('button', { name: 'Not pressing' });
  await tap.click();
  await expect(tap).toBeDisabled();
  await expect(row(page, A)).toHaveClass(/row--high/);
  release();
  await expect(row(page, A).locator('.row-meta')).toHaveText('High priority · Not pressing · Couldn’t save. Try again. · Needs an answer');
  await expect(tap).toBeEnabled();
  await page.unroute('**/importance-mark');
  await tap.click();
  await expect(row(page, A).locator('.row-meta')).toHaveText('Marked not pressing · Undo');
});

test('a changed message is read again and the tap is not replayed', async ({ page }) => {
  await setup(page);
  await load(page);
  await page.route('**/importance-mark', (route) =>
    route.fulfill({ status: 409, json: { error: 'stale_request', field: 'request_revision', retryable: false, request_id: 'rq_example' } }));
  let writes = 0;
  page.on('request', (request) => { if (request.url().endsWith('/importance-mark')) writes++; });
  const read = page.waitForRequest((request) => request.method() === 'GET' && request.url().endsWith(`/v2/items/${idOf(A)}`));
  await row(page, A).getByRole('button', { name: 'Not pressing' }).click();
  await read;
  await expect(row(page, A).locator('.row-meta')).toHaveText('High priority · Not pressing · Needs an answer');
  expect(writes).toBe(1);
});

test('a message whose answer is on its way gets no control and no longer counts as waiting', async ({ page }) => {
  await setup(page);
  await load(page);
  await control(page, 'hold-answers');
  await openRow(page, A);
  await page.getByRole('radio', { name: 'No comment' }).click();
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(row(page, A).locator('.quiet-control')).toHaveCount(0);
  // Only B and C wait above D now.
  await openRow(page, D);
  await expect(heading(page)).toHaveText(D);
  await expect(viewLine(page)).toHaveCount(0);
  expect((await lastSent(page, 'opened'))!.body.context).toEqual(list(4, 2));
  await control(page, 'release-answers');
});

test('Buried is offered past three waiting messages in Priority order, raises the message, and Undo reverses it', async ({ page }) => {
  await setup(page);
  await load(page);
  // Two waiting messages above, and High ones: no Buried.
  for (const title of [A, B, C]) {
    await openRow(page, title);
    await expect(heading(page)).toHaveText(title);
    await expect(viewLine(page)).toHaveCount(0);
  }
  // Exactly three above.
  await openRow(page, D);
  await expect(viewLine(page)).toHaveText('Needs an answer · Buried');
  await openRow(page, E);
  await expect(viewLine(page)).toHaveText('Needs an answer · Buried');
  await expect(row(page, E).locator('.quiet-control')).toHaveCount(0);

  await control_(page, 'Buried').click();
  await expect(viewLine(page)).toHaveText('High priority · Marked buried · Undo');
  await expect(row(page, E)).toHaveClass(/row--high/);
  await expect(row(page, E).locator('.row-meta')).toHaveText('High priority · Marked buried · Undo · Needs an answer');
  await expect.poll(() => titles(page)).toEqual([E, A, B, C, D]);
  await expect(control_(page, 'Not pressing')).toHaveCount(2);
  expect((await lastSent(page, 'importance-mark'))!.body).toEqual({ mark: 'buried', request_revision: 1, context: list(5, 4) });

  await viewLine(page).getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => titles(page)).toEqual([A, B, C, D, E]);
  await expect(viewLine(page)).toHaveText('Needs an answer · Buried');
  // Undo from the view carries the open that led there.
  expect((await lastSent(page, 'importance-mark'))!.body).toEqual({ mark: 'none', request_revision: 1, context: list(5, 4) });
});

test('every open is reported with how the person got there', async ({ page }) => {
  await setup(page);
  await load(page);
  await openRow(page, D);
  await expectOpened(page, 1);
  expect(await lastSent(page, 'opened')).toEqual({ route: 'opened', title: D, body: { request_revision: 1, context: list(4, 3) } });
  // Opening another, then the first again, already seen.
  await openRow(page, A);
  await openRow(page, D);
  await expectOpened(page, 3);
  // Stepping through the list.
  await control_(page, 'Next message').click();
  await expect(heading(page)).toHaveText(E);
  await expectOpened(page, 4);
  expect((await lastSent(page, 'opened'))!.body.context).toEqual(list(5, 4));
  // Chat and Settings over the message are not another open.
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.goBack();
  await expect(heading(page)).toHaveText(E);
  // The browser's Back brings a message back: an open, not from the list.
  await page.goBack();
  await expect(heading(page)).toHaveText(D);
  await expectOpened(page, 5);
  expect((await lastSent(page, 'opened'))!.body.context).toEqual({ via: 'other' });
  await expect(viewLine(page)).toHaveCount(0);
});

test('in Posted order the open says so and Buried is not offered', async ({ page }) => {
  await setup(page);
  // The fake stamps a message when it is first read, so messages read together
  // can share a time or not. Read after each send, a millisecond apart or more.
  await control(page, 'clear');
  for (const [title, score] of [[C, 0.6], [D, 0.5], [A, 0.76], [B, 0.72], [E, 0.3]] as const) {
    await send(page, title, score);
    await page.request.get('/v2/inbox');
    await page.waitForTimeout(5);
  }
  await load(page);
  await page.getByRole('button', { name: 'Sort: Priority' }).click();
  await expect(page.getByRole('button', { name: 'Sort: Posted' })).toBeVisible();
  await expect(control_(page, 'Not pressing')).toHaveCount(2);
  // A message with three or more above it in this order, and no High mark.
  await expect.poll(() => titles(page)).toEqual([E, B, A, D, C]);
  await openRow(page, D);
  await expect(heading(page)).toHaveText(D);
  await expectOpened(page, 1);
  expect((await lastSent(page, 'opened'))!.body.context).toEqual(list(4, 3, 'posted'));
  await expect(viewLine(page)).toHaveCount(0);
});

test('a message opened by an agent offers no Buried', async ({ page }) => {
  await setup(page);
  await page.setViewportSize({ width: 390, height: 850 });
  await load(page);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hasFocus', { configurable: true, value: () => true });
    window.dispatchEvent(new Event('focus'));
  });
  await expect.poll(async () => (await control(page, 'state')).focusReports.length).toBeGreaterThan(0);
  await control(page, 'show', { delivery: 'sse', show: { show_id: 'show-1', item_id: idOf(E), device_id: 'browser-example', target: 'message', held_ms: 0 } });
  await expect(heading(page)).toHaveText(E);
  await expectOpened(page, 1);
  expect((await lastSent(page, 'opened'))!.body.context).toEqual({ via: 'agent' });
  await expect(viewLine(page)).toHaveCount(0);
});

test('a message opened from a notification says so and offers no Buried', async ({ page }) => {
  await setup(page);
  await page.route('**/app/config.json', async (route) => {
    const response = await route.fetch();
    const config = await response.json();
    await route.fulfill({ response, json: { ...config, flags: { ...config.flags, browserPush: true } } });
  });
  await page.route('**/v2/browser-push/intents/example', (route) => route.fulfill({ json: { item_id: idOf(E) } }));
  await page.goto('/inbox?notification=example');
  await expect(heading(page)).toHaveText(E);
  await expectOpened(page, 1);
  expect((await lastSent(page, 'opened'))!.body.context).toEqual({ via: 'notification' });
  await expect(viewLine(page)).toHaveCount(0);
});

test('answered, Progress and Alarm messages get neither control', async ({ page }) => {
  await setup(page);
  await send(page, 'An alarm', 0.99, { alarm: true });
  await send(page, 'Migration progress', 0.8, { message_type: 'fyi', progress: { percent: 10, stage: 'Copy' } });
  await control(page, 'importance-mark', { title: B, mark: 'not_pressing' });
  await page.goto('/inbox');
  await control(page, 'answer-elsewhere', { title: A });
  await expect(row(page, B).locator('.row-meta')).toHaveText('Marked not pressing · Undo');
  await expect(control_(page, 'Not pressing')).toHaveCount(0);
  await openRow(page, 'An alarm');
  await expect(heading(page)).toHaveText('An alarm');
  await expect(viewLine(page)).toHaveCount(0);
  // The marked message closes: the mark's line goes with it.
  await control(page, 'answer-elsewhere', { title: B });
  await expect(control_(page, 'Undo')).toHaveCount(0);
});

test('a mark made on another client arrives on the open tab', async ({ page }) => {
  await setup(page);
  await load(page);
  await control(page, 'importance-mark', { title: E, mark: 'buried' });
  await expect.poll(() => titles(page)).toEqual([E, A, B, C, D]);
  await expect(row(page, E).locator('.row-meta')).toContainText('Marked buried · Undo');
});

test('FYI rows that show High carry Not pressing, and opening one reports the FYI list', async ({ page }) => {
  await setup(page);
  await send(page, 'Release notes are ready', 0.75, { message_type: 'fyi', x_rank: { score: 0.75, level: 'high' } });
  await page.route('**/app/config.json', async (route) => {
    const response = await route.fetch();
    const config = await response.json();
    await route.fulfill({ response, json: { ...config, flags: { ...config.flags, fyiInbox: true } } });
  });
  await page.goto('/inbox');
  await page.getByRole('button', { name: /^Open FYIs/ }).click();
  const item = page.locator('.fyi-item');
  await expect(item.locator('.row-meta')).toHaveText('High priority · Not pressing');
  await item.locator('[data-fyi-key]').click({ position: { x: 80, y: 12 } });
  await expectOpened(page, 1);
  expect((await lastSent(page, 'opened'))!.body.context).toEqual(list(1, 0));
  await page.getByRole('button', { name: 'Back to FYIs' }).click();
  await item.getByRole('button', { name: 'Not pressing' }).click();
  await expect(item.locator('.row-meta')).toHaveText('Marked not pressing · Undo');
  await item.getByRole('button', { name: 'Undo' }).click();
  await expect(item.locator('.row-meta')).toHaveText('High priority · Not pressing');
});

test('a reload that brings the message back reports no open', async ({ page }) => {
  await setup(page);
  await send(page, 'Release notes are ready', 0.2, { message_type: 'fyi' });
  await page.route('**/app/config.json', async (route) => {
    const response = await route.fetch();
    const config = await response.json();
    await route.fulfill({ response, json: { ...config, flags: { ...config.flags, fyiInbox: true } } });
  });
  await page.goto('/inbox');
  await page.getByRole('button', { name: /^Open FYIs/ }).click();
  await page.locator('[data-fyi-key]').click({ position: { x: 80, y: 12 } });
  await expectOpened(page, 1);
  await page.reload();
  await expect(heading(page)).toHaveText('Release notes are ready');
  await expect(control_(page, 'Not pressing')).toHaveCount(2);
  expect(await sent(page, 'opened')).toHaveLength(1);
});

test('a buried FYI shows the High mark on its row when the Server serves a score and no level', async ({ page }) => {
  await setup(page);
  await control(page, 'selected-ranking');
  for (const [title, score] of [['Note one', 0.65], ['Note two', 0.55], ['Note three', 0.45], ['Note four', 0.2]] as const) {
    await send(page, title, score, { message_type: 'fyi' });
  }
  await page.route('**/app/config.json', async (route) => {
    const response = await route.fetch();
    const config = await response.json();
    await route.fulfill({ response, json: { ...config, flags: { ...config.flags, fyiInbox: true } } });
  });
  await page.goto('/inbox');
  await page.getByRole('button', { name: /^Open FYIs/ }).click();
  const item = page.locator('.fyi-item').filter({ hasText: 'Note four' });
  await item.locator('[data-fyi-key]').click({ position: { x: 80, y: 12 } });
  await control_(page, 'Buried').click();
  await expect(item.locator('.row-meta')).toHaveText('High priority · Marked buried · Undo');
  await expect(page.locator('.fyi-item .row-title .t').first()).toHaveText('Note four');
  await viewLine(page).getByRole('button', { name: 'Undo' }).click();
  await expect(item.locator('.row-meta')).toHaveCount(0);
});

/** How far the list holding this element has scrolled. */
const scrolled = (page: Page, selector: string) => page.locator(selector).first().evaluate((e) => {
  for (let n: Element | null = e; n; n = n.parentElement) {
    if (n.scrollHeight > n.clientHeight && /auto|scroll/.test(getComputedStyle(n).overflowY)) return n.scrollTop;
  }
  return document.documentElement.scrollTop;
});

test('a tap that moves a row down the FYI list leaves the list where it was', async ({ page }) => {
  await setup(page);
  await send(page, 'Release notes are ready', 0.75, { message_type: 'fyi', x_rank: { score: 0.75, level: 'high' } });
  for (let i = 0; i < 20; i++) await send(page, `Note ${i}`, 0.6, { message_type: 'fyi' });
  await page.route('**/app/config.json', async (route) => {
    const response = await route.fetch();
    const config = await response.json();
    await route.fulfill({ response, json: { ...config, flags: { ...config.flags, fyiInbox: true } } });
  });
  await page.goto('/inbox');
  await page.getByRole('button', { name: /^Open FYIs/ }).click();
  const titles = page.locator('.fyi-item .row-title .t');
  await expect(titles.first()).toHaveText('Release notes are ready');
  const item = page.locator('.fyi-item').filter({ hasText: 'Release notes are ready' });
  await item.getByRole('button', { name: 'Not pressing' }).click();
  await expect(item.locator('.row-meta')).toHaveText('Marked not pressing · Undo');
  await expect(titles.last()).toHaveText('Release notes are ready');
  // Focus follows the row without scrolling to it.
  await expect(item.getByRole('button', { name: 'Undo' })).toBeFocused();
  expect(await scrolled(page, '.fyi-item')).toBe(0);
});

test('Undo that moves a buried row down the Inbox leaves the list where it was', async ({ page }) => {
  await setup(page);
  for (let i = 0; i < 14; i++) await send(page, `Task ${i}`, 0.45);
  await send(page, 'Least pressing', 0.1);
  await page.goto('/inbox');
  await expect(rows(page)).toHaveCount(20);
  await openRow(page, 'Least pressing');
  await control_(page, 'Buried').click();
  await expect.poll(async () => (await titles(page))[0]).toBe('Least pressing');
  // Opening the last row scrolled down to it: go back to the top, where it now is.
  await rows(page).first().evaluate((e) => {
    for (let n: Element | null = e; n; n = n.parentElement) n.scrollTop = 0;
  });
  const buried = row(page, 'Least pressing');
  await buried.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => (await titles(page)).at(-1)).toBe('Least pressing');
  await expect(buried).toBeFocused();
  expect(await scrolled(page, '.rows')).toBe(0);
});

test('without the feature nothing new is shown or sent', async ({ page }) => {
  await setup(page, false);
  const requests: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith('/v2/')) requests.push(path);
  });
  await load(page);
  for (const title of [A, E]) {
    await openRow(page, title);
    await expect(heading(page)).toHaveText(title);
  }
  await expect(page.locator('.quiet-control, .msg-mark')).toHaveCount(0);
  await expect(row(page, A).locator('.row-meta')).toHaveText('High priority · Needs an answer');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  expect(await sent(page)).toEqual([]);
  expect(requests.filter((path) => /opened|importance/.test(path))).toEqual([]);
  // The one read of the account that every tab already makes.
  expect(requests.filter((path) => path === '/v2/me')).toHaveLength(1);
});

test('switched off while the tab is open, the controls go and nothing more is sent', async ({ page }) => {
  await setup(page);
  await load(page);
  await control(page, 'importance-mark', { title: B, mark: 'not_pressing' });
  await expect(control_(page, 'Undo')).toHaveCount(1);
  await control(page, 'importance', { on: false });
  // The mark stops applying, through the feed.
  await expect(control_(page, 'Undo')).toHaveCount(0);
  // The next open finds the route gone, and the tab asks what is offered.
  await openRow(page, E);
  await expect(page.locator('.quiet-control, .msg-mark')).toHaveCount(0);
  const before = (await sent(page)).length;
  await openRow(page, D);
  await expect(heading(page)).toHaveText(D);
  expect((await sent(page)).length).toBe(before);
});

test('switched off while the tab is away, coming back removes the controls', async ({ page }) => {
  await setup(page);
  await load(page);
  await expect(control_(page, 'Not pressing')).toHaveCount(2);
  await control(page, 'importance', { on: false });
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.locator('.quiet-control')).toHaveCount(0);
  expect(await sent(page)).toEqual([]);
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`the quiet words match their line in ${colorScheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await setup(page);
    await load(page);
    await openRow(page, E);
    for (const line of [row(page, A).locator('.row-meta'), viewLine(page)]) {
      const [own, words] = await line.evaluate((e) => [getComputedStyle(e).color, getComputedStyle(e.querySelector('button')!).color]);
      expect(words).toBe(own);
    }
  });
}

test('a failed open report is silent and later opens are still sent', async ({ page }) => {
  await setup(page);
  await load(page);
  let attempts = 0;
  await page.route('**/opened', async (route) => {
    attempts++;
    if (attempts > 1) return route.continue();
    await route.fulfill({ status: 500, json: { error: 'internal_error', retryable: false, request_id: 'rq_example' } });
  });
  await openRow(page, D);
  await expect.poll(() => attempts).toBe(1);
  await openRow(page, A);
  await openRow(page, D);
  await expect.poll(() => attempts).toBe(3);
  await expectOpened(page, 2);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

for (const order of ['the mark arrives first', 'the failure comes first'] as const) {
  test(`a tap taken whose answer is lost leaves no failure words: ${order}`, async ({ page }) => {
    await setup(page);
    await load(page);
    let lose!: () => void;
    const held = new Promise<void>((resolve) => { lose = resolve; });
    await page.route('**/importance-mark', async (route) => {
      if (order === 'the mark arrives first') {
        await route.fetch();
        await held;
      }
      await route.abort('connectionfailed');
    });
    await row(page, A).getByRole('button', { name: 'Not pressing' }).click();
    if (order === 'the mark arrives first') {
      await expect(row(page, A).locator('.row-meta')).toHaveText('Marked not pressing · Undo');
      lose();
    } else {
      await expect(row(page, A).locator('.row-meta')).toContainText('Couldn’t save. Try again.');
      await control(page, 'importance-mark', { title: A, mark: 'not_pressing' });
    }
    await expect(row(page, A).getByRole('button', { name: 'Undo' })).toBeEnabled();
    await expect(row(page, A).locator('.row-meta')).toHaveText('Marked not pressing · Undo');
  });
}

for (const [size, width] of [['phone', 390], ['desktop', 1280]] as const) {
  test(`the control is on the priority label's line on ${size}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await setup(page);
    await control(page, 'importance-mark', { title: B, mark: 'buried' });
    await load(page);
    for (const title of [A, B]) {
      const [label, words] = await row(page, title).locator('.row-meta').evaluate((line) =>
        [line.querySelector('span')!, line.querySelector('button')!].map((e) => e.getClientRects()[0].top));
      expect(Math.abs(words - label)).toBeLessThan(3);
    }
  });
}

test('a row with a control keeps the name it has without one', async ({ page }) => {
  await setup(page, false);
  await load(page);
  const name = `example ${await row(page, A).locator('.time').textContent()} ${A} High priority · Needs an answer About: ${A}`;
  await expect(row(page, A)).toHaveAccessibleName(name);
  await control(page, 'importance', { on: true });
  await page.reload();
  await expect(row(page, A).locator('.quiet-control')).toHaveCount(1);
  await expect(row(page, A).locator('.row-hit')).toHaveAccessibleName(name);
});

test('a keyboard tap keeps focus on what replaced the control', async ({ page }) => {
  await setup(page);
  await load(page);
  await row(page, B).getByRole('button', { name: 'Not pressing' }).press('Enter');
  await expect(row(page, B).getByRole('button', { name: 'Undo' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(row(page, B).getByRole('button', { name: 'Not pressing' })).toBeFocused();

  // In the message's own view, and on a row that is left with no control.
  await openRow(page, E);
  await viewLine(page).getByRole('button', { name: 'Buried' }).press('Enter');
  await expect(viewLine(page).getByRole('button', { name: 'Undo' })).toBeFocused();
  await row(page, E).getByRole('button', { name: 'Undo' }).press('Enter');
  await expect(row(page, E).locator('.quiet-control')).toHaveCount(0);
  await expect(row(page, E)).toBeFocused();
});
