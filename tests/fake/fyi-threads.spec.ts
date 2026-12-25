import { expect, test, type Page } from '@playwright/test';

// The FYI list groups FYIs from one thread (same sender and thread) on a
// shared card. A lone FYI stays on its own. Each FYI keeps its own open,
// Seen and Acknowledge controls.

const fake = (page: Page, what: string, data: unknown = {}) => page.request.post(`/__fake/${what}`, { data });
const SEEN_ACTION = { schema: 'attention-client.actions/1', actions: [{ id: 'seen', label: 'Seen', kind: 'value', value: 'seen' }] };

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 900 };

// Sent oldest first, so posted order is the reverse of this list.
const FYIS = [
  { sender_id: 'agent:parks', message_id: 'inspection', title: 'Bridge inspection booked', body: 'An inspector visits on Friday.', thread: 'West trail' },
  { sender_id: 'agent:atlas', message_id: 'guide', title: 'Field guide printed', body: 'Copies are at the visitor center.', message_kind: 'success' },
  { sender_id: 'agent:trail', message_id: 'footbridge', title: 'Footbridge closed', body: 'Use the west trail until the bridge reopens.', thread: 'West trail', message_kind: 'blocker', urgency: 'high' },
  { sender_id: 'agent:harbor', message_id: 'canceled', title: 'Morning ferry canceled', body: 'High winds stopped the morning crossing.', thread: 'Island ferry', message_kind: 'blocker', urgency: 'now' },
  { sender_id: 'agent:trail', message_id: 'detour', title: 'Detour map ready', body: 'The new map shows the route around the bridge.', thread: 'West trail' },
  { sender_id: 'agent:harbor', message_id: 'restored', title: 'Ferry service restored', body: 'The noon sailing will leave from Pier 2.', thread: 'Island ferry', message_kind: 'success' },
];

/** The fake posts an item when it first serves it: serve each one as it is sent. */
async function sendFyi(page: Page, m: Record<string, unknown>) {
  await fake(page, 'send', { chat: true, message: { message_type: 'fyi', answer_ui: SEEN_ACTION, ...m } });
  await page.request.get('/v2/inbox');
  await page.waitForTimeout(5);
}

/** The production setup: Seen (eye) kept apart from Acknowledged (checkmark). */
async function setup(page: Page, size: { width: number; height: number }, colorScheme: 'light' | 'dark') {
  await fake(page, 'reset');
  await fake(page, 'progress-seen-flag', { on: true });
  await fake(page, 'progress-seen', { version: true, reminders: true, bulkDismiss: true, viewed: true });
  await fake(page, 'client-version', { version: '2026-12-12' });
  await fake(page, 'clear');
  for (const m of FYIS) {
    await sendFyi(page, m);
  }
  await page.emulateMedia({ colorScheme });
  await page.setViewportSize(size);
  await page.goto('/inbox#preview');
  await page.getByRole('button', { name: /^Open FYIs/ }).click();
  await expect(page.getByRole('heading', { name: 'FYIs', exact: true })).toBeVisible();
}

/** The list as shown: one array of titles per card, lone FYIs as arrays of one. */
const layout = (page: Page) => page.locator('.fyi-entries').evaluate((list) =>
  Array.from(list.children, (li) => Array.from(li.querySelectorAll('.row-title .t'), (t) => t.textContent!.trim())));

const lone = (page: Page) => page.locator('.fyi-entries').evaluate((list) =>
  Array.from(list.children).filter((li) => !li.classList.contains('fyi-group')).map((li) => li.querySelector('.row-title .t')!.textContent!.trim()));

const sort = (page: Page) => page.getByRole('navigation', { name: 'FYI list controls' }).getByRole('button', { name: /^Sort:/ });

const combos = [
  { name: 'phone, Dusk', size: PHONE, scheme: 'dark' as const },
  { name: 'desktop, Light', size: DESKTOP, scheme: 'light' as const },
];

for (const { name, size, scheme } of [...combos, { name: 'phone, Light', size: PHONE, scheme: 'light' as const }, { name: 'desktop, Dusk', size: DESKTOP, scheme: 'dark' as const }]) {
  test(`FYIs from one thread share a card and a lone FYI stays alone (${name})`, async ({ page }) => {
    await setup(page, size, scheme);
    await expect.poll(() => layout(page)).toEqual([
      ['Ferry service restored', 'Morning ferry canceled'],
      ['Detour map ready', 'Footbridge closed'],
      ['Field guide printed'],
      // Same thread name from another sender is another thread.
      ['Bridge inspection booked'],
    ]);
    await expect(page.locator('.fyi-group')).toHaveCount(2);
    expect(await lone(page)).toEqual(['Field guide printed', 'Bridge inspection booked']);
    // Never a raw thread name or ID on screen.
    await expect(page.locator('.fyi-list')).not.toContainText(/Island ferry|West trail/);

    const look = await page.locator('.fyi-group').first().evaluate((card) => {
      const probe = (cls: string, prop: string) => {
        const e = document.createElement('div');
        e.className = cls;
        e.style.background = `var(${prop})`;
        card.appendChild(e);
        const value = getComputedStyle(e).backgroundColor;
        e.remove();
        return value;
      };
      const style = getComputedStyle(card);
      const rows = card.querySelectorAll<HTMLElement>('.fyi-item');
      const next = card.nextElementSibling!.getBoundingClientRect();
      return {
        background: style.backgroundColor, panel: probe('', '--panel'),
        border: style.borderTopWidth, radius: style.borderTopLeftRadius,
        firstRowTop: getComputedStyle(rows[0]).borderTopWidth, secondRowTop: getComputedStyle(rows[1]).borderTopStyle,
        badges: Array.from(rows, (row) => getComputedStyle(row.querySelector('.row-symbol')!).backgroundColor),
        tints: [probe('type-done', '--t-bg'), probe('type-warn', '--t-bg')],
        gap: next.top - card.getBoundingClientRect().bottom,
      };
    });
    expect(look.background).toBe(look.panel);
    expect(look.border).toBe('1px');
    expect(look.radius).toBe('15px');
    expect(look.firstRowTop).toBe('0px');
    expect(look.secondRowTop).toBe('solid');
    expect(look.badges).toEqual(look.tints);
    expect(look.gap).toBeGreaterThanOrEqual(18);
    // A lone FYI is as before: no badge behind its icon.
    await expect(page.locator('.fyi-entries > li:not(.fyi-group) .row-symbol').first()).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(size.width);
    await page.screenshot({ path: `test-results/screens/fyi-threads-${size === PHONE ? 'phone' : 'desktop'}-${scheme === 'dark' ? 'dusk' : 'light'}.png`, fullPage: true });
  });
}

for (const { name, size, scheme } of combos) {
  test(`Priority orders groups by their highest unseen FYI, then newest, fully seen last; Posted by newest (${name})`, async ({ page }) => {
    await setup(page, size, scheme);
    await expect(sort(page)).toHaveAccessibleName('Sort: Priority');
    // The ferry's Urgent FYI leads while unseen.
    await expect.poll(() => layout(page)).toEqual([
      ['Ferry service restored', 'Morning ferry canceled'],
      ['Detour map ready', 'Footbridge closed'],
      ['Field guide printed'],
      ['Bridge inspection booked'],
    ]);
    // Once seen it no longer counts: the trail's High leads, and the ferry
    // ties the lone FYIs on Normal and goes ahead of them on its newest FYI.
    await page.getByRole('button', { name: 'Mark seen: Morning ferry canceled' }).click();
    await expect.poll(() => layout(page)).toEqual([
      ['Detour map ready', 'Footbridge closed'],
      ['Ferry service restored', 'Morning ferry canceled'],
      ['Field guide printed'],
      ['Bridge inspection booked'],
    ]);
    // A group with nothing unseen goes last.
    await page.getByRole('button', { name: 'Mark seen: Ferry service restored' }).click();
    await expect.poll(() => layout(page)).toEqual([
      ['Detour map ready', 'Footbridge closed'],
      ['Field guide printed'],
      ['Bridge inspection booked'],
      ['Ferry service restored', 'Morning ferry canceled'],
    ]);
    // Posted: by each group's newest FYI, seen or not.
    await sort(page).click();
    await expect(sort(page)).toHaveAccessibleName('Sort: Posted');
    await expect.poll(() => layout(page)).toEqual([
      ['Ferry service restored', 'Morning ferry canceled'],
      ['Detour map ready', 'Footbridge closed'],
      ['Field guide printed'],
      ['Bridge inspection booked'],
    ]);
  });

  test(`each FYI in a group opens on its own, and Acknowledge removes only that FYI (${name})`, async ({ page }) => {
    await setup(page, size, scheme);
    const card = page.locator('.fyi-group').filter({ hasText: 'Detour map ready' });
    for (const title of ['Detour map ready', 'Footbridge closed']) {
      await card.getByRole('button', { name: new RegExp(`^${title}`) }).click();
      await expect(page.locator('.detail').getByRole('heading', { name: title })).toBeVisible();
      await page.getByRole('button', { name: 'Back to FYIs' }).click();
      await expect(page.getByRole('heading', { name: 'FYIs', exact: true })).toBeVisible();
    }
    const acks: string[] = [];
    page.on('request', (r) => { if (r.method() === 'POST' && /\/answer$/.test(new URL(r.url()).pathname)) acks.push(r.url()); });
    await card.getByRole('button', { name: 'Acknowledge: Detour map ready' }).click();
    await expect(page.getByRole('button', { name: /^Detour map ready/ })).toHaveCount(0);
    expect(acks).toHaveLength(1);
    // Its thread mate stays, now on its own (opened, so seen, so last); the
    // other card is untouched.
    await expect.poll(() => layout(page)).toEqual([
      ['Ferry service restored', 'Morning ferry canceled'],
      ['Field guide printed'],
      ['Bridge inspection booked'],
      ['Footbridge closed'],
    ]);
    await expect(page.locator('.fyi-group')).toHaveCount(1);
  });
}

test('FYIs from one thread share a card without the Progress page flag', async ({ page }) => {
  await fake(page, 'reset');
  await fake(page, 'clear');
  for (const m of FYIS) {
    await sendFyi(page, m);
  }
  await page.setViewportSize(DESKTOP);
  await page.goto('/inbox#preview');
  await page.getByRole('button', { name: /^Open FYIs/ }).click();
  await expect.poll(() => layout(page)).toEqual([
    ['Ferry service restored', 'Morning ferry canceled'],
    ['Detour map ready', 'Footbridge closed'],
    ['Field guide printed'],
    ['Bridge inspection booked'],
  ]);
  await page.getByRole('button', { name: 'Mark seen: Morning ferry canceled' }).click();
  await expect.poll(() => layout(page)).toEqual([
    ['Detour map ready', 'Footbridge closed'],
    ['Ferry service restored'],
    ['Field guide printed'],
    ['Bridge inspection booked'],
  ]);
});

// A later FYI in a card drops the sender header when it matches the item above.
for (const { name, size, scheme } of [...combos, { name: 'phone, Light', size: PHONE, scheme: 'light' as const }, { name: 'desktop, Dusk', size: DESKTOP, scheme: 'dark' as const }]) {
  test(`a thread card shows the sender header only when it changes (${name})`, async ({ page }) => {
    await setup(page, size, scheme);
    const heads = (title: string) => page.locator('.fyi-group').filter({ hasText: title }).locator('.fyi-item')
      .evaluateAll((rows) => rows.map((r) => ({ sender: r.querySelector('.sender')?.textContent ?? null, time: !!r.querySelector('.row-head .time'), dot: !!r.querySelector('.unseen-dot') })));
    // The first keeps its header; the later one under the same sender has none, yet keeps time and dot.
    const [first, second] = await heads('Detour map ready');
    expect(first.sender).toContain('trail');
    expect(second).toEqual({ sender: null, time: true, dot: true });
    await expect(page.locator('.fyi-group').first().locator('.fyi-item').nth(1).locator('.initials')).toHaveCount(0);
    // Single FYIs keep their header.
    await expect(page.locator('.fyi-entries > li:not(.fyi-group) .sender')).toHaveCount(2);

    // A different via on a newer FYI shows its header again.
    await page.request.post('/__fake/send', { data: { chat: true, via: { kind: 'connector', label: 'Release desk', id: 'c1' }, message: { message_type: 'fyi', answer_ui: SEEN_ACTION, sender_id: 'agent:trail', message_id: 'viafyi', title: 'Via FYI with a deliberately long title that wraps across several lines on a phone', body: 'b', thread: 'West trail' } } });
    await page.request.get('/v2/inbox');
    await page.reload();
    await page.getByRole('button', { name: /^Open FYIs/ }).click();
    await expect.poll(async () => (await heads('Via FYI')).map((h) => h.sender !== null)).toEqual([true, true, false]);
    expect((await heads('Via FYI'))[0].sender).toContain('Release desk');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(size.width);
    await page.screenshot({ path: `test-results/screens/fyi-sender-${size === PHONE ? 'phone' : 'desktop'}-${scheme}.png`, fullPage: true });
  });
}
