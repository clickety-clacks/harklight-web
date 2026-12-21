// Client API v2 in the browser: the transport, the feed's recovery paths and
// the rules that keep the composer and written answers available.
import { expect, test, type Page } from '@playwright/test';

const control = (page: Page, what: string, body: unknown = {}) =>
  page.request.post(`/__fake/${what}`, { data: body }).then((r) => r.json());
const openRow = (page: Page, title: string) => page.getByTestId('row').filter({ hasText: title }).first().click();
const row = (page: Page, title: string) => page.getByTestId('row').filter({ hasText: title });

test.beforeEach(async ({ page }) => {
  await control(page, 'reset');
  await page.setViewportSize({ width: 1280, height: 800 });
});

async function openInbox(page: Page) {
  await page.goto('/inbox');
  await expect(page.getByTestId('row').first()).toBeVisible();
}

test('an automated notice keeps its answer and saved history without opening Chat', async ({ page }) => {
  const sender_id = 'sender:monitor';
  const message_id = 'notice';
  const title = 'Service health notice';
  await control(page, 'send', {
    chat: false,
    message: {
      sender_id, message_id, title, display_name: 'Service monitor', sender_kind: 'process',
      message_type: 'request',
      answer_ui: { schema: 'attention-client.actions/1', actions: [{ id: 'ok', label: 'Acknowledge', kind: 'value', value: 'ok' }] },
    },
  });
  await control(page, 'reply', { sender_id, message_id, text: 'Previously saved entry' });
  await openInbox(page);
  await expect(row(page, title)).toContainText('Service monitor · Automated notice');
  const replyRow = page.getByTestId('reply-row').filter({ hasText: title });
  await replyRow.click();
  const history = page.getByRole('region', { name: 'Conversation history' });
  await expect(history.getByText('Previously saved entry')).toBeVisible();
  await expect(replyRow).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Chat', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Chat/ })).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => {
    const state = window.history.state;
    window.history.pushState({ ...state, chat: true }, '', location.href);
    window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
  });
  await expect(history.getByText('Previously saved entry')).toBeVisible();
  await expect(page.getByRole('dialog', { name: /^Chat/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Chat/ })).toHaveCount(0);
  await page.getByRole('radio', { name: 'Acknowledge' }).click();
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(page.getByTestId('answered')).toContainText('Acknowledge');
  expect((await control(page, 'state')).lastDiscussion).toBeNull();
});

test('opening an automated request from its Inbox row does not mark it Seen', async ({ page }) => {
  const title = 'Automated request';
  await control(page, 'send', {
    chat: false,
    message: {
      sender_id: 'sender:monitor', message_id: 'request', title, display_name: 'Service monitor',
      sender_kind: 'process', message_type: 'request',
    },
  });
  await openInbox(page);
  const seenWrites: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/seen')) {
      seenWrites.push(request.url());
    }
  });
  const entries = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith('/entries'));
  await openRow(page, title);
  await entries;
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  expect(seenWrites).toEqual([]);
});

test('a dropped feed resumes with Last-Event-ID and shows what changed meanwhile', async ({ page }) => {
  await openInbox(page);
  await control(page, 'send', { message: { sender_id: 'agent:news', message_id: 'n1', title: 'Before the drop' } });
  await expect(row(page, 'Before the drop')).toBeVisible();
  await control(page, 'drop-feeds');
  await control(page, 'send', { message: { sender_id: 'agent:news', message_id: 'n2', title: 'During the drop' } });
  await expect(row(page, 'During the drop')).toBeVisible();
  const opens = (await control(page, 'state')).feedOpens as { lastEventId: string | null }[];
  expect(opens.length).toBeGreaterThanOrEqual(2);
  expect(opens.at(-1)!.lastEventId).not.toBeNull();
});

test('an expired cursor reads the whole inbox again: an item removed meanwhile is gone', async ({ page }) => {
  await openInbox(page);
  await expect(row(page, 'Quarterly report is ready')).toBeVisible();
  await control(page, 'expire-cursor', { remove: 'Quarterly report is ready' });
  await expect(row(page, 'Quarterly report is ready')).toHaveCount(0);
  await control(page, 'send', { message: { sender_id: 'agent:news', message_id: 'n3', title: 'After the rebaseline' } });
  await expect(row(page, 'After the rebaseline')).toBeVisible();
});

test('signing out elsewhere ends the feed (revoked) and the tab leaves for sign-in', async ({ page }) => {
  await openInbox(page);
  await control(page, 'end-session');
  await expect(page).toHaveURL(/\/devices$/);
});

test('an internal feed error pauses live updates and copies safe details from a failed recovery', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openInbox(page);
  await expect.poll(async () => (await control(page, 'state')).feeds).toBe(1);
  await control(page, 'closing', { reason: 'internal_error' });
  const banner = page.getByRole('alert').filter({ hasText: 'Live updates paused.' });
  await expect(banner).toBeVisible();
  await control(page, 'internal-error', { path: '/changes' });
  const batch = page.waitForResponse((res) => new URL(res.url()).pathname === '/v2/changes' && res.status() === 500);
  await banner.getByRole('button', { name: 'Try again' }).click();
  const requestId = (await batch).headers()['request-id'];
  expect(requestId).toBeTruthy();
  await expect(banner).toBeVisible();
  await banner.getByRole('button', { name: 'Copy details' }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(
    `Operation: changes\nError: internal_error\nHTTP status: 500\nRequest-Id: ${requestId}`,
  );
  await control(page, 'internal-error', { on: false });
  await banner.getByRole('button', { name: 'Try again' }).click();
  await expect(banner).toHaveCount(0);
  await expect.poll(async () => (await control(page, 'state')).feeds).toBe(1);
});

test('a failed older inbox page is not fetched again by the short-list effect', async ({ page }) => {
  await control(page, 'bulk', { count: 25 });
  let attempts = 0;
  let refuse = true;
  await page.route('**/v2/inbox?page=*', (route) => {
    attempts++;
    return refuse && attempts <= 4
      ? route.fulfill({ status: 500, json: { error: 'internal_error', retryable: false } })
      : route.continue();
  });
  await openInbox(page);
  await page.getByRole('tab', { name: 'Replied' }).click();
  await expect(page.getByRole('button', { name: 'Copy details' })).toBeVisible();
  await expect.poll(() => attempts).toBeGreaterThan(0);
  await page.waitForTimeout(250);
  expect(attempts).toBe(1);
  refuse = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect.poll(() => attempts).toBe(2);
});

test('a failed visible reply read-position write is not repeated by the observer', async ({ page }) => {
  const attempted: string[] = [];
  let refuse = true;
  await page.route('**/v2/items/*/read-position', (route) => {
    attempted.push(route.request().postDataJSON().entry_id);
    return refuse && attempted.length <= 4
      ? route.fulfill({ status: 500, json: { error: 'internal_error', retryable: false } })
      : route.continue();
  });
  await openInbox(page);
  await openRow(page, 'Which hotel should I book for Lisbon?');
  await expect(page.getByRole('button', { name: 'Copy details' })).toBeVisible();
  await expect.poll(() => attempted.length).toBeGreaterThan(0);
  await page.waitForTimeout(250);
  expect(attempted).toHaveLength(1);
  refuse = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect.poll(() => attempted.filter((entry) => entry === attempted[0]).length).toBe(2);
});

test('a failed UI/1 picture GET is logged and exposes its Request-Id without repeating', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  let attempts = 0;
  let refuse = true;
  await page.route('**/v2/files/*', (route) => {
    attempts++;
    if (!refuse) return route.continue();
    return route.fulfill({ status: 500, headers: { 'Request-Id': 'rq_picture' }, json: { error: 'internal_error', retryable: false } });
  });
  await openInbox(page);
  await openRow(page, 'Which cover for the November issue?');
  await expect(page.locator('.u-img-missing')).toBeVisible();
  await page.getByRole('button', { name: 'Copy details' }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(
    'Operation: file_preview\nError: internal_error\nHTTP status: 500\nRequest-Id: rq_picture',
  );
  expect(attempts).toBe(1);
  refuse = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('svg image')).toHaveAttribute('href', /^blob:/);
  expect(attempts).toBe(2);
});

test('a successful UI/1 picture does not clear another picture’s failure', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  let failFirst = true;
  let firstReads = 0;
  let secondReads = 0;
  let releaseSecond!: () => void;
  const secondReady = new Promise<void>((resolve) => { releaseSecond = resolve; });
  await page.route('**/v2/inbox*', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const item = body.items.find((it: { message: { title: string } }) => it.message.title === 'Which cover for the November issue?');
    if (item) {
      item.seen = true;
      const first = item.files[0];
      item.files.push({ ...first, file_id: 'second-picture', name: 'cover-b.avif', content_type: 'image/avif' });
      item.message.answer_ui.illustrations[1].primitives.push({ kind: 'image', x: 0, y: 0, width: 400, height: 240, file: 'cover-b.avif' });
      await page.route(`**/v2/files/${first.file_id}`, (get) => {
        firstReads++;
        return failFirst
          ? get.fulfill({ status: 500, headers: { 'Request-Id': 'rq_first_picture' }, json: { error: 'internal_error', retryable: false } })
          : get.continue();
      });
    }
    await route.fulfill({ response, json: body });
  });
  await page.route('**/v2/files/second-picture', async (route) => {
    secondReads++;
    await secondReady;
    await route.fulfill({ path: 'tests/fixtures/cover-2x2.avif', contentType: 'application/octet-stream' });
  });
  await openInbox(page);
  await openRow(page, 'Which cover for the November issue?');
  const copy = page.getByRole('button', { name: 'Copy details' });
  try {
    await expect(copy).toBeVisible();
  } finally {
    releaseSecond();
  }
  await expect(page.locator('svg image')).toHaveCount(1);
  await expect(page.locator('.u-img-missing')).toHaveCount(1);
  await copy.click({ timeout: 1500 });
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('Request-Id: rq_first_picture');
  expect([firstReads, secondReads]).toEqual([1, 1]);
  failFirst = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('svg image')).toHaveCount(2);
  await expect(copy).toHaveCount(0);
  expect([firstReads, secondReads]).toEqual([2, 1]);
});

test('a paused account keeps the inbox readable and says messages are paused', async ({ page }) => {
  await openInbox(page);
  await openRow(page, 'Which hotel should I book for Lisbon?');
  await control(page, 'inactive');
  await expect(page.getByText(/paused/i).first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Which hotel should I book for Lisbon?' })).toBeVisible();
  await expect(page.getByTestId('row').first()).toBeVisible();
});

test('a custom form’s pictures show with chat files off: they arrive as files, but belong to the message', async ({ page }) => {
  await control(page, 'attachments', { on: false });
  await page.setViewportSize({ width: 1280, height: 900 });
  await openInbox(page);
  await openRow(page, 'Which cover for the November issue?');
  await expect(page.locator('svg image')).toHaveCount(1);
  await expect(page.locator('.u-img-missing')).toHaveCount(0);
});

for (const contentType of ['image/avif', 'application/octet-stream']) {
  test(`UI/1 decodes an AVIF illustration with stored type ${contentType}`, async ({ page }) => {
    await page.route('**/v2/inbox*', async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      const item = body.items.find((it: { message: { title: string } }) => it.message.title === 'Which cover for the November issue?');
      if (item) {
        const [file] = item.files;
        if (contentType === 'application/octet-stream') {
          item.message = JSON.parse(JSON.stringify(item.message).replaceAll('cover-a.png', 'cover-a.avif'));
          file.name = 'cover-a.avif';
        }
        file.content_type = contentType;
        await page.route(`**/v2/files/${file.file_id}`, (get) =>
          get.fulfill({ path: 'tests/fixtures/cover-2x2.avif', contentType: 'application/octet-stream' }));
      }
      await route.fulfill({ response, json: body });
    });
    await openInbox(page);
    await openRow(page, 'Which cover for the November issue?');
    const picture = page.locator('svg image');
    await expect(picture).toHaveAttribute('href', /^blob:/);
    const size = await picture.evaluate(async (node) => {
      const image = new Image();
      image.src = node.getAttribute('href')!;
      await image.decode();
      return [image.naturalWidth, image.naturalHeight];
    });
    expect(size).toEqual([2, 2]);
  });
}

test('a message with no agent conversation has no composer (Chat.available false)', async ({ page }) => {
  await openInbox(page);
  await openRow(page, 'The hosting card expires next month');
  await expect(page.locator('.chat-col')).toContainText('did not open a chat');
  await expect(page.getByRole('textbox', { name: 'Write a message' })).toHaveCount(0);
});

test('shared chat names speakers, shows Seen and the answer, and clears scope on downgrade', async ({ page }) => {
  await control(page, 'shared-messages', { on: true });
  const requests: { path: string; feature?: string; token?: string; after?: string | null; queryFeature?: string | null; queryToken?: string | null; sse?: boolean }[] = [];
  page.on('request', (r) => {
    const { pathname: path, searchParams } = new URL(r.url());
    if (path.startsWith('/v2/')) requests.push({
      path, feature: r.headers()['harklight-features'], token: r.headers()['harklight-continuation'],
      ...(path === '/v2/changes' ? {
        after: searchParams.get('after'), queryFeature: searchParams.get('features'),
        queryToken: searchParams.get('continuation'), sse: r.headers().accept === 'text/event-stream',
      } : {}),
    });
  });
  await openInbox(page);
  await expect(page.getByTestId('reply-row').filter({ hasText: 'Launch date' })).toContainText('2 new');
  await expect(row(page, 'Launch date')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Replied' }).click();
  await openRow(page, 'Launch date');
  await expect(page.getByLabel('Shared with')).toContainText('Dana · Seen');
  await expect(page.getByLabel('Shared with')).toContainText('Lee · Unseen');
  await expect(page.getByTestId('answered')).toContainText('Answered by Dana');
  await expect(page.locator('.turn', { hasText: 'Works for me' })).toContainText('Dana');
  await expect(page.locator('.turn', { hasText: 'Works for me' })).not.toContainText('Delivered');
  await expect(page.locator('.turn', { hasText: 'Thursday is available' })).toContainText('Release team');
  await expect(page.locator('.turn', { hasText: 'Chat opened' })).toContainText('Harklight');
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download', exact: true }).click();
  expect((await downloaded).suggestedFilename()).toBe('schedule.txt');
  await expect(page.locator('.turn--me', { hasText: 'Checking the date' })).toContainText('You');
  await expect(page.getByTestId('reply-row').filter({ hasText: 'Launch date' })).toHaveCount(0);
  expect(requests.some((r) => r.path.endsWith('/seen'))).toBe(false);
  expect(requests.find((r) => r.path === '/v2/me')?.feature).toBeUndefined();
  const firstFeed = requests.find((r) => r.sse && r.queryFeature === 'shared_messages');
  expect(firstFeed).toMatchObject({ queryFeature: 'shared_messages', queryToken: expect.any(String), feature: undefined, token: undefined });
  const optIn = requests.findIndex((r) => r.path === '/v2/inbox' && r.feature === 'shared_messages');
  expect(optIn).toBeGreaterThan(0);
  expect(requests.slice(optIn).filter((r) => !r.sse).every((r) => r.feature === 'shared_messages')).toBe(true);

  const legacyBaseline = page.waitForResponse((r) => new URL(r.url()).pathname === '/v2/inbox' && !r.request().headers()['harklight-features']);
  await control(page, 'shared-messages', { on: false, drop: true });
  const { rev } = await (await legacyBaseline).json();
  await expect(row(page, 'Launch date')).toHaveCount(0);
  await expect.poll(() => requests.filter((r) => r.path === '/v2/changes').at(-1)).toEqual({
    path: '/v2/changes', feature: undefined, token: undefined, after: String(rev),
    queryFeature: null, queryToken: null, sse: true,
  });
});

test('feature off keeps legacy attribution and omits shared request headers', async ({ page }) => {
  await control(page, 'shared-messages', { on: false });
  const headers: Record<string, string>[] = [];
  page.on('request', (r) => {
    const path = new URL(r.url()).pathname;
    if (path.startsWith('/v2/') && path !== '/v2/browser-accounts') headers.push(r.headers());
  });
  await openInbox(page);
  await expect(row(page, 'Launch date')).toHaveCount(0);
  await openRow(page, 'Which hotel should I book for Lisbon?');
  await expect(page.locator('.turn--me').first()).toContainText('You');
  await expect(page.getByLabel('Shared with')).toHaveCount(0);
  expect(headers.every((h) => !h['harklight-features'] && !h['harklight-continuation'])).toBe(true);
});

test('a shared feed rejected with 410 uses a new baseline and continuation', async ({ page }) => {
  await control(page, 'shared-messages', { on: true });
  const tokens: (string | null)[] = [];
  const batches: { feature?: string; token?: string }[] = [];
  const feeds = /\/v2\/changes\?/;
  await page.route(feeds, async (route) => {
    const headers = route.request().headers();
    if (headers.accept !== 'text/event-stream') {
      batches.push({ feature: headers['harklight-features'], token: headers['harklight-continuation'] });
      if (batches.length === 1) {
        await route.fulfill({ status: 410, json: { error: 'cursor_expired', retryable: false } });
      } else await route.continue();
      return;
    }
    const token = new URL(route.request().url()).searchParams.get('continuation');
    if (!token) return route.continue();
    tokens.push(token);
    if (tokens.length === 1) {
      await route.fulfill({ status: 410, json: { error: 'cursor_expired', retryable: false } });
    } else {
      await route.continue();
    }
  });
  await openInbox(page);
  await expect.poll(() => tokens.length).toBe(2);
  expect(tokens[0]).toBeTruthy();
  expect(tokens[1]).toBeTruthy();
  expect(tokens[1]).not.toBe(tokens[0]);
  expect(batches).toEqual([{ feature: 'shared_messages', token: tokens[0] }]);
  await expect.poll(async () => (await control(page, 'state')).feeds).toBe(1);
});


test('the answerer also finds the settled shared message only in Replied', async ({ page }) => {
  await control(page, 'shared-messages', { on: true, viewer: 'answerer' });
  await openInbox(page);
  await expect(row(page, 'Launch date')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Replied' }).click();
  await openRow(page, 'Launch date');
  await expect(page.getByTestId('answered')).toContainText('Answered by Dana');
});

test('shared native reconnect keeps the scoped URL and Last-Event-ID', async ({ page }) => {
  await control(page, 'shared-messages', { on: true });
  const urls: string[] = [];
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (url.pathname === '/v2/changes' && url.searchParams.has('features') && r.headers().accept === 'text/event-stream') urls.push(r.url());
  });
  await openInbox(page);
  await expect.poll(() => urls.length).toBe(1);
  await control(page, 'send', { message: { sender_id: 'example:release', message_id: 'before-drop', title: 'Before the reconnect' } });
  await expect(row(page, 'Before the reconnect')).toBeVisible();
  await control(page, 'drop-feeds');
  await expect.poll(() => urls.length, { timeout: 6000 }).toBe(2);
  expect(urls[1]).toBe(urls[0]);
  const after = Number(new URL(urls[0]).searchParams.get('after'));
  await expect.poll(async () => (await control(page, 'state')).feedOpens.at(-1)).toMatchObject({
    lastEventId: expect.any(String),
  });
  const resumed = (await control(page, 'state')).feedOpens.at(-1);
  expect(resumed.after).toBe(Number(resumed.lastEventId));
  expect(resumed.after).toBeGreaterThan(after);
});

test('the shared SSE fixture refuses duplicate aliases, conflicts and unavailable opt-in', async ({ page }) => {
  await control(page, 'shared-messages', { on: true });
  const shared = 'features=shared_messages&continuation=example';
  for (const [query, headers] of [
    [shared + '&features=shared_messages', {}],
    [shared + '&continuation=example', {}],
    [shared, { 'harklight-features': 'different' }],
    [shared, { 'harklight-continuation': 'different' }],
  ] as const) {
    const response = await page.request.get(`/v2/changes?after=0&${query}`, {
      headers: { accept: 'text/event-stream', ...headers },
    });
    expect(response.status()).toBe(400);
    expect(await response.json()).toMatchObject({ error: 'invalid_field' });
  }
  await control(page, 'shared-messages', { on: false });
  const response = await page.request.get(`/v2/changes?after=0&${shared}`, { headers: { accept: 'text/event-stream' } });
  expect(response.status()).toBe(400);
  expect(await response.json()).toMatchObject({ error: 'unsupported' });
});

test('a held discovery leaves the legacy Inbox live, then upgrades without duplicate rows', async ({ page }) => {
  await control(page, 'shared-messages', { on: true });
  const release = Promise.withResolvers<void>();
  const discovery = page.waitForRequest('**/v2/me');
  await page.route('**/v2/me', async (route) => {
    await release.promise;
    await route.continue();
  });
  const feeds: URL[] = [];
  page.on('request', (request) => {
    if (request.headers().accept === 'text/event-stream') feeds.push(new URL(request.url()));
  });
  try {
    await page.goto('/inbox');
    await discovery;
    const legacy = row(page, 'Which hotel should I book for Lisbon?');
    await expect(legacy).toHaveCount(1);
    await expect.poll(() => feeds.length).toBe(1);
    expect(feeds[0].searchParams.has('features')).toBe(false);
    await expect(page.getByTestId('reply-row').filter({ hasText: 'Launch date' })).toHaveCount(0);

    release.resolve();
    await expect(page.getByTestId('reply-row').filter({ hasText: 'Launch date' })).toHaveCount(1);
    await expect(legacy).toHaveCount(1);
    await expect.poll(() => feeds.length).toBe(2);
    expect(feeds[1].searchParams.get('features')).toBe('shared_messages');
    expect(feeds[1].searchParams.get('continuation')).toBeTruthy();
  } finally {
    release.resolve();
  }
});

test('unshared attachments keep native download links after opting in', async ({ page }) => {
  await control(page, 'shared-messages', { on: true });
  await openInbox(page);
  await expect(page.getByTestId('reply-row').filter({ hasText: 'Launch date' })).toBeVisible();
  await openRow(page, 'Which hotel should I book for Lisbon?');
  const file = page.locator('.chat input[type=file]');
  await file.setInputFiles({ name: 'hotel.txt', mimeType: 'text/plain', buffer: Buffer.from('Hotel details') });
  await page.getByRole('button', { name: 'Send message' }).click();
  const link = page.getByRole('link', { name: 'Download', exact: true }).filter({ visible: true }).last();
  await expect(link).toHaveAttribute('download', 'hotel.txt');
  await expect(link).toHaveAttribute('href', /^\/v2\/files\//);
  const downloaded = page.waitForEvent('download');
  await link.click();
  expect((await downloaded).suggestedFilename()).toBe('hotel.txt');
});

// Chat closes 10 minutes after a message closes. The Server sends no change at that moment.
const HOTEL = 'Which hotel should I book for Lisbon?';
const composer = (page: Page) => page.getByRole('textbox', { name: 'Write a message' });

test('Chat is open before closes_at_ms and closed after it on a screen left open', async ({ page }) => {
  const T = 1_800_000_000_000;
  await page.clock.install({ time: T });
  await control(page, 'chat-window', { title: HOTEL, chatClosesAt: T + 60_000 });
  await openInbox(page);
  await openRow(page, HOTEL);
  await expect(composer(page)).toBeVisible();
  await page.clock.runFor(61_000);
  await expect(page.getByText('This chat is closed')).toBeVisible();
  await expect(composer(page)).toHaveCount(0);
  await expect(page.locator('.chat-col').getByText('I can hold either room until 6 PM today.')).toBeVisible();
});

test('closed: true closes Chat with its history still readable', async ({ page }) => {
  await control(page, 'chat-window', { title: HOTEL, chatClosed: true });
  await openInbox(page);
  await openRow(page, HOTEL);
  await expect(page.getByText('This chat is closed')).toBeVisible();
  await expect(composer(page)).toHaveCount(0);
  await expect(page.locator('.chat-col').getByText('I can hold either room until 6 PM today.')).toBeVisible();
});

test('a send refused with 409 already_closed shows Chat closed, not a retry', async ({ page }) => {
  await openInbox(page);
  await openRow(page, HOTEL);
  await control(page, 'chat-window', { title: HOTEL, chatRefuse: true });
  await composer(page).fill('One more thing');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.getByText('Not sent. This chat is closed.')).toBeVisible();
  await expect(page.locator('.turn--me').getByRole('button', { name: 'Retry' })).toHaveCount(0);
  await expect(composer(page)).toHaveCount(0);
});

test('a send lost to a network drop that is resent after the close time ends sent, never "no chat"', async ({ page }) => {
  const T = 1_800_000_000_000;
  await page.clock.install({ time: T });
  await control(page, 'chat-window', { title: HOTEL, chatClosesAt: T + 60_000 });
  await openInbox(page);
  await openRow(page, HOTEL);
  let blocked = true;
  await page.route('**/v2/items/*/replies', (route) => (blocked ? route.abort('connectionreset') : route.continue()));
  await composer(page).fill('Typed before the close');
  await page.getByRole('button', { name: 'Send message' }).click();
  for (let i = 0; i < 7; i++) await page.clock.runFor(10_000); // well past the mark, still failing
  blocked = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  for (let i = 0; i < 3; i++) await page.clock.runFor(10_000);
  await expect(page.getByText('This message has no chat')).toHaveCount(0);
  await expect(page.locator('.turn', { hasText: 'Typed before the close' })).toBeVisible();
  await expect(page.getByText('Not sent')).toHaveCount(0);
});


test('message headers name each sender on a shared route and preserve older sender information', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const created_at = new Date('2025-01-15T12:34:00Z').getTime();
  await page.clock.install({ time: new Date('2026-02-01T10:00:00Z') });
  const fixtures = [
    { message_id: 'byline-fern', display_name: 'Fern agent', title: 'Review the fern plan' },
    { message_id: 'byline-cedar', display_name: 'Cedar agent', title: 'Review the cedar plan' },
    { message_id: 'byline-older', title: 'Review the older plan', sender_kind: 'process' },
  ];
  for (const fixture of fixtures) {
    await control(page, 'send', {
      via: { kind: 'connector', id: 'fixture-route', label: 'Example desk' },
      message: { sender_id: 'app:example-relay', created_at, message_type: 'request',
        body: 'Please review this plan.',
        answer_ui: { schema: 'attention-client.actions/1', actions: [{ id: 'ok', label: 'Approve plan', kind: 'value', value: 'ok' }] },
        ...fixture },
    });
  }
  await openInbox(page);
  for (const fixture of fixtures) {
    const name = 'display_name' in fixture ? fixture.display_name : 'example-relay';
    await expect(row(page, fixture.title)).toContainText(`${name} · via Example desk`);
    await openRow(page, fixture.title);
    const header = page.locator('.detail .msg-head');
    await expect(header).toContainText(`${name}${'sender_kind' in fixture ? ' · Automated notice' : ''} · Jan 15, 2025, 12:34 PM`);
    await expect(header.locator('.initials')).toHaveCount(0);
    await expect(header).not.toContainText('via');
    await expect(page.getByRole('heading', { name: fixture.title })).toBeVisible();
    await expect(page.locator('.detail .msg-title .icon')).toHaveCount(1);
    await expect(page.locator('.detail .msg-body')).toContainText('Please review this plan.');
    await header.getByRole('button', { name: 'Copy message ID' }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(`it_${Buffer.from(`app:example-relay\0${fixture.message_id}`).toString('base64url')}`);
    if ('display_name' in fixture) {
      await control(page, 'reply', { sender_id: 'app:example-relay', message_id: fixture.message_id, text: 'Plan details' });
      await expect(page.locator('.chat-col .who').filter({ hasText: name }).first()).toContainText(`${name} · via Example desk`);
    }
    await page.getByRole('radio', { name: 'Approve plan' }).click();
    await page.getByRole('button', { name: 'Send answer' }).click();
    await expect(page.getByTestId('answered')).toContainText('Approve plan');
  }
});
