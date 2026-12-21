import { expect, test, type Page } from '@playwright/test';

test.afterEach(async ({ page }) => { await page.request.post('/__fake/reset'); });

const titles = ['Latest result', 'Earlier result', 'Other request result', 'Repeated request result', 'Without a request', 'Oldest result'];
const asks = ['Review the release', 'Review the release', 'Choose a region', 'Review the release', undefined, 'Review the release'];
const row = (page: Page, title: string) => page.getByTestId('row').filter({ hasText: title }).first();
async function fixture(page: Page) {
  await page.request.post('/__fake/reset');
  for (const [i, title] of [...titles, 'Other sender result', 'Standalone result'].entries()) {
    const response = await page.request.post('/__fake/send', { data: { chat: true, message: {
      sender_id: i === 6 ? 'sender:other' : 'sender:release', message_id: `thread-${i}`, title,
      display_name: 'Release assistant', message_type: 'request', created_at: Date.now() - i * 60000,
      ...(i === 0 ? { body: 'The **release notes** are ready. [Read the draft](https://example.com/draft).' }
        : i === 1 ? { body: 'The previous build passed its smoke checks.' } : {}),
    } } });
    expect(response.ok()).toBe(true);
  }
  await page.route(/\/v2\/inbox(?:\?|$)/, async route => {
    const url = new URL(route.request().url());
    url.searchParams.set('limit', '2');
    const response = await route.fetch({ url: url.href });
    const json = await response.json();
    for (const item of json.items) {
      const i = titles.indexOf(item.message.title);
      if (i >= 0 || item.message.title === 'Other sender result') item.thread = 'Release planning';
      if (i >= 0) {
        item.created_at_ms = 1800000000000 - i * 60000;
        if (asks[i] !== undefined) item.ask = asks[i];
        if (i === 1) { item.message.message_type = 'fyi'; item.acknowledged = false; item.seen = true; }
        if (i === 3) { item.acknowledged = false; item.seen = true; }
        if (i === 4) { item.message.message_type = 'fyi'; item.acknowledged = false; item.seen = true; }
        if (i === 2) item.terminal = { state: 'answered', answer: { kind: 'reply', text: 'Region selected' } };
      }
    }
    await route.fulfill({ response, json });
  });
}

for (const width of [1280, 390]) for (const colorScheme of ['light', 'dark'] as const) {
  test(`padded thread rows, order, scope, selection and Back at ${width} ${colorScheme}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await fixture(page);
    await page.goto('/inbox');
    // Read enough Inbox pages to reach the selected row through normal scrolling.
    for (let i = 0; i < 15 && !(await row(page, titles[0]).isVisible()); i++) {
      await page.locator('.rows').evaluate(el => { el.scrollTop = el.scrollHeight; });
      await page.waitForTimeout(80);
    }
    await expect(row(page, titles[0])).toBeVisible();
    const inboxOrder = await page.getByTestId('row').allTextContents();
    const top = await page.locator('.rows').evaluate(el => el.scrollTop);
    await row(page, titles[0]).click();
    await expect(page.getByRole('heading', { name: titles[0], exact: true })).toBeVisible();
    if (width === 1280) {
      await page.goBack();
      await page.goBack();
      await expect(page.getByRole('tab', { name: 'Inbox', exact: true })).toBeVisible();
      await expect(page.getByRole('complementary', { name: 'Thread', exact: true })).toHaveCount(0);
      await row(page, titles[0]).click();
      await expect(page.getByRole('button', { name: 'Next message', exact: true })).toBeEnabled();
      await page.getByRole('button', { name: 'Next message', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Earlier result', exact: true })).toBeVisible();
      await page.getByRole('button', { name: 'Previous message', exact: true }).click();
      await expect(page.getByRole('heading', { name: titles[0], exact: true })).toBeVisible();
      await page.getByRole('button', { name: 'Close chat', exact: true }).click();
      await expect(page.getByRole('region', { name: 'Chat', exact: true })).toHaveCount(0);
    } else await page.goBack();
    const thread = page.getByRole('complementary', { name: 'Thread', exact: true });
    await expect(thread).toBeVisible();
    await expect(thread.locator('.thread-subject')).toHaveText(titles);
    await expect(thread.locator('.thread-request')).toHaveText(['Review the release', 'Choose a region', 'Review the release', 'Review the release']);
    await expect(thread).not.toContainText('Other sender result');
    await expect(thread.getByRole('button', { name: /Other request result/ })).toContainText('Answered · Region selected');
    await expect(thread.getByRole('button', { name: /Repeated request result/ }).locator('small')).toHaveText('Needs an answer');
    await expect(thread.getByRole('button', { name: /Without a request/ }).locator('small')).toHaveText('FYI');
    const firstGroup = thread.locator('.thread-exchange').first();
    const pair = firstGroup.locator('.thread-member');
    await expect(pair).toHaveCount(2);
    await expect(pair.locator('.sender')).toHaveText(['Release assistant', 'Release assistant']);
    await expect(pair.locator('.time')).toHaveText([/\S/, /\S/]);
    await expect(pair.first().locator('.row-tile--request svg')).toHaveCount(1);
    await expect(pair.last().locator('.row-symbol svg')).toHaveCount(1);
    await expect(pair.first().locator('.row-body strong')).toHaveText('release notes');
    await expect(pair.first().locator('.row-body')).toContainText('Read the draft');
    await expect(pair.first().getByRole('link')).toHaveCount(0);
    await expect(thread.getByRole('button', { name: /Other request result/ }).locator('.row-body')).toHaveCount(0);
    const selected = firstGroup.locator('.thread-member[aria-current]');
    const tinted = firstGroup.locator('.thread-member:not([aria-current])');
    await expect(selected).toContainText(titles[0]);
    await page.mouse.move(width - 1, 0);
    const dark = colorScheme === 'dark';
    await expect(selected).toHaveCSS('background-color', dark ? 'rgb(255, 185, 128)' : 'rgb(118, 52, 80)');
    for (const selector of ['.thread-subject', '.sender', '.time', '.row-body', '.row-meta']) {
      await expect(selected.locator(selector)).toHaveCSS('color', dark ? 'rgb(53, 31, 55)' : 'rgb(255, 255, 255)');
    }
    await expect(tinted).toHaveCSS('background-color', dark ? 'rgb(11, 33, 51)' : 'rgb(218, 242, 255)');
    await expect(thread.getByRole('button', { name: /Other request result/ }))
      .toHaveCSS('background-color', dark ? 'rgb(0, 38, 31)' : 'rgb(211, 248, 239)');
    await expect(thread.getByRole('button', { name: /Without a request/ }))
      .toHaveCSS('background-color', dark ? 'rgb(11, 33, 51)' : 'rgb(218, 242, 255)');
    await page.evaluate(() => document.fonts.ready);
    const gaps = await thread.locator('.thread-timeline').evaluate(el => {
      const [first, second] = el.querySelectorAll('.thread-member');
      const secondAsk = el.children[1].querySelector('.thread-request')!;
      return {
        withinAsk: second.getBoundingClientRect().top - first.getBoundingClientRect().bottom,
        betweenAsks: secondAsk.getBoundingClientRect().top - second.getBoundingClientRect().bottom,
        connector: getComputedStyle(el.firstElementChild!, '::before').left,
        branch: getComputedStyle(first, '::before').left,
      };
    });
    expect(gaps).toEqual({ withinAsk: 4, betweenAsks: 18, connector: '0px', branch: '-18px' });
    await testInfo.attach('measured gaps', { body: JSON.stringify(gaps), contentType: 'application/json' });
    await page.screenshot({ path: testInfo.outputPath(`thread-${width}-${colorScheme}.png`) });
    await thread.getByRole('button', { name: /Oldest result/ }).click();
    await expect(page.getByRole('heading', { name: 'Oldest result', exact: true })).toBeVisible();
    if (width === 390) await page.goBack();
    else await expect(thread.locator('[aria-current=true]')).toContainText('Oldest result');
    await thread.getByRole('button', { name: '‹ Inbox', exact: true }).click();
    await expect(page.getByRole('tab', { name: 'Inbox', exact: true })).toBeVisible();
    await expect(thread).toHaveCount(0);
    expect(await page.locator('.rows').evaluate(el => el.scrollTop)).toBe(top);
    // Paging for the thread may have filled older Inbox pages, without moving existing rows.
    expect((await page.getByTestId('row').allTextContents()).slice(0, inboxOrder.length)).toEqual(inboxOrder);
    if (width === 1280) await expect(page.getByRole('heading', { name: 'Oldest result', exact: true })).toBeVisible();
    await row(page, 'Standalone result').scrollIntoViewIfNeeded();
    await row(page, 'Standalone result').click();
    await expect(page.getByRole('heading', { name: 'Standalone result', exact: true })).toBeVisible();
    await page.goBack();
    await expect(thread).toHaveCount(0);
    await expect(page.getByRole('tab', { name: 'Inbox', exact: true })).toBeVisible();
  });
}

test('a one-known-item thread has a Thread stop and account switching keeps membership separate', async ({ page }) => {
  await page.request.post('/__fake/reset');
  await page.request.post('/__fake/accounts');
  await page.route(/\/v2\/inbox(?:\?|$)/, async route => {
    const response = await route.fetch();
    const json = await response.json();
    for (const item of json.items) {
      if (['Which hotel should I book for Lisbon?', 'Approve the press kit?'].includes(item.message.title)) {
        item.thread = 'Shared thread name';
        item.sender = 'sender:planning';
      }
    }
    await route.fulfill({ response, json });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/account/sign-in');
  await page.getByRole('button', { name: 'Sign in as dana' }).click();
  await row(page, 'Which hotel should I book for Lisbon?').click();
  await page.getByRole('button', { name: 'Back to thread', exact: true }).click();
  const thread = page.getByRole('complementary', { name: 'Thread', exact: true });
  await expect(thread.locator('.thread-subject')).toHaveText(['Which hotel should I book for Lisbon?']);
  await thread.getByRole('button', { name: '‹ Inbox', exact: true }).click();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('link', { name: 'Sign in to another account' }).click();
  await page.getByRole('button', { name: 'Sign in as mara' }).click();
  await page.getByRole('dialog', { name: 'Name this account' }).getByRole('button', { name: 'Save' }).click();
  await row(page, 'Approve the press kit?').click();
  await page.goBack();
  await expect(thread.locator('.thread-subject')).toHaveText(['Approve the press kit?']);
  await expect(thread).not.toContainText('Which hotel should I book for Lisbon?');
  await thread.getByRole('button', { name: '‹ Inbox', exact: true }).click();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByTestId('account').filter({ hasText: 'Northwind' }).getByRole('button', { name: /^Northwind/ }).click();
  await expect(thread).toHaveCount(0);
  await row(page, 'Which hotel should I book for Lisbon?').click();
  await page.goBack();
  await expect(thread.locator('.thread-subject')).toHaveText(['Which hotel should I book for Lisbon?']);
});

for (const laterSelection of [false, true]) test(`resize and Chat preserve Thread Back, selection and focus (${laterSelection})`, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  await fixture(page);
  await page.goto('/inbox');
  await expect(page.getByTestId('row').first()).toBeVisible();
  for (let i = 0; i < 15 && !(await row(page, titles[0]).count()); i++) {
    await page.locator('.rows').evaluate(el => { el.scrollTop = el.scrollHeight; });
    await page.waitForTimeout(80);
  }
  await row(page, titles[0]).click();
  const thread = page.getByRole('complementary', { name: 'Thread', exact: true });
  await expect(thread.locator('.thread-subject')).toHaveCount(6);
  const chosen = laterSelection ? 'Oldest result' : titles[0];
  if (laterSelection) await thread.getByRole('button', { name: /Oldest result/ }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Back to thread', exact: true }).click();
  await expect(thread).toBeVisible();
  await expect(thread.locator('[aria-current=true]')).toContainText(chosen);
  await expect(thread.locator('[aria-current=true]')).toBeFocused();
  await page.reload();
  await expect(thread.locator('[aria-current=true]')).toContainText(chosen);
  await page.goForward();
  await expect(page.getByRole('heading', { name: chosen, exact: true })).toBeFocused();
  await page.goBack();
  await expect(thread.locator('[aria-current=true]')).toContainText(chosen);
  await thread.locator('[aria-current=true]').click();
  await page.locator('.detail').getByRole('button', { name: /^Chat/ }).click();
  await expect(page.getByRole('textbox', { name: 'Write a message' })).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 844 });
  await expect(page.locator('.chat-col')).toBeVisible();
  const returning = laterSelection ? titles[0] : chosen;
  if (laterSelection) await thread.getByRole('button', { name: /Latest result/ }).click();
  await expect(page.getByRole('heading', { name: returning, exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('dialog', { name: /^Chat with/ })).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => !!history.state?.chat)).toBe(false);
  await expect(page.getByRole('heading', { name: returning, exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Back to thread', exact: true }).click();
  await expect(thread).toBeVisible();
  await expect(thread.locator('[aria-current=true]')).toContainText(returning);
  await thread.getByRole('button', { name: '‹ Inbox', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Inbox', exact: true })).toBeVisible();
});

test('hidden phone Inbox does not hydrate standalone history', async ({ page }) => {
  await page.request.post('/__fake/reset');
  await page.setViewportSize({ width: 390, height: 844 });
  for (let i = 0; i < 40; i++) await page.request.post('/__fake/send', { data: { message: {
    sender_id: 'sender:standalone', message_id: `standalone-${i}`, title: `Standalone ${i}`,
  } } });
  let reads = 0;
  await page.route(/\/v2\/inbox(?:\?|$)/, async route => {
    const url = new URL(route.request().url()); url.searchParams.set('limit', '10');
    reads++;
    await route.fulfill({ response: await route.fetch({ url: url.href }) });
  });
  await page.goto('/inbox');
  await expect(page.getByTestId('row').first()).toBeVisible();
  await page.waitForTimeout(300);
  const initial = reads;
  await page.getByTestId('row').first().click();
  await expect(page.locator('.detail .msg-title')).toBeVisible();
  await page.waitForTimeout(300);
  expect(reads).toBe(initial);
});

for (const width of [1280, 390]) test(`deep selection and manual reading survive a live standalone arrival at ${width}`, async ({ page }) => {
  await page.request.post('/__fake/reset');
  await page.setViewportSize({ width, height: 844 });
  for (let i = 0; i < 40; i++) await page.request.post('/__fake/send', { data: { message: {
    sender_id: 'sender:long', message_id: `long-${i}`, title: `Long result ${i}!`, thread: 'Long history', created_at: 1800000000000 - i * 60000,
  } } });
  await page.goto('/inbox');
  await expect(page.getByTestId('row').first()).toBeVisible();
  for (let i = 0; i < 10 && !(await row(page, 'Long result 0!').count()); i++) {
    await page.locator('.rows').evaluate(el => { el.scrollTop = el.scrollHeight; });
    await page.waitForTimeout(80);
  }
  await row(page, 'Long result 0!').scrollIntoViewIfNeeded();
  const top = await page.locator('.rows').evaluate(el => el.scrollTop);
  await row(page, 'Long result 0!').click();
  if (width === 390) await page.goBack();
  const thread = page.getByRole('complementary', { name: 'Thread', exact: true });
  await expect(thread.locator('.thread-subject')).toHaveCount(40);
  await expect(thread.locator('[aria-current=true]')).toBeInViewport();
  await expect(thread.getByRole('button', { name: '‹ Inbox', exact: true })).toBeInViewport();
  await thread.evaluate(el => { el.scrollTop = 0; });
  await thread.locator('.thread-member').first().focus();
  const focused = await thread.locator('.thread-member').first().textContent();
  await page.request.post('/__fake/send', { data: { message: {
    sender_id: 'sender:unrelated', message_id: 'live-arrival', title: 'Unrelated live arrival',
  } } });
  await expect(row(page, 'Unrelated live arrival')).toHaveCount(1);
  expect(await thread.evaluate(el => el.scrollTop)).toBe(0);
  await expect(thread.locator('.thread-member').first()).toBeFocused();
  expect(await thread.locator('.thread-member').first().textContent()).toBe(focused);
  await thread.getByRole('button', { name: '‹ Inbox', exact: true }).click();
  expect(await page.locator('.rows').evaluate(el => el.scrollTop)).toBe(top);
});

test('standalone detail before Thread returns to Inbox and Forward retains the member', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  await fixture(page);
  await page.goto('/inbox');
  for (let i = 0; i < 15 && !(await row(page, 'Standalone result').count()); i++) {
    await page.locator('.rows').evaluate(el => { el.scrollTop = el.scrollHeight; });
    await page.waitForTimeout(80);
  }
  await row(page, 'Standalone result').click();
  await row(page, titles[0]).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Back to thread', exact: true }).click();
  const thread = page.getByRole('complementary', { name: 'Thread', exact: true });
  await thread.getByRole('button', { name: '‹ Inbox', exact: true }).click();
  await expect(page.locator('.detail')).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Inbox', exact: true })).toBeVisible();
  await page.goForward();
  await expect(thread.locator('[aria-current=true]')).toContainText(titles[0]);
  await expect(thread.locator('[aria-current=true]')).toBeFocused();
});

test('wide Inbox scroll survives a thread round trip through narrow layout', async ({ page }) => {
  await page.request.post('/__fake/reset');
  await page.setViewportSize({ width: 1280, height: 844 });
  for (let i = 0; i < 40; i++) await page.request.post('/__fake/send', { data: { message: {
    sender_id: 'sender:scroll', message_id: `scroll-${i}`, title: `Scroll result ${i}!`, thread: 'Scroll thread',
  } } });
  await page.goto('/inbox');
  await expect(page.getByTestId('row').first()).toBeVisible();
  for (let i = 0; i < 10 && !(await row(page, 'Scroll result 3!').count()); i++) {
    await page.locator('.rows').evaluate(el => { el.scrollTop = el.scrollHeight; });
    await page.waitForTimeout(80);
  }
  await row(page, 'Scroll result 3!').scrollIntoViewIfNeeded();
  const top = await page.locator('.rows').evaluate(el => el.scrollTop);
  expect(top).toBeGreaterThan(500);
  await row(page, 'Scroll result 3!').click();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('button', { name: 'Back to thread', exact: true })).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 844 });
  await page.getByRole('complementary', { name: 'Thread', exact: true }).getByRole('button', { name: '‹ Inbox', exact: true }).click();
  expect(await page.locator('.rows').evaluate(el => el.scrollTop)).toBe(top);
  await expect(page.getByRole('heading', { name: 'Scroll result 3!', exact: true })).toBeVisible();
});

for (const width of [390, 1280]) for (const ask of [undefined, 'One recorded request']) {
  test(`live thread prepend preserves the focused member and Enter at ${width}, ask ${ask !== undefined}`, async ({ page }) => {
    await page.request.post('/__fake/reset');
    await page.setViewportSize({ width, height: 844 });
    const send = (title: string) => page.request.post('/__fake/send', { data: { message: {
      sender_id: 'sender:keyboard', message_id: title, title, thread: 'Keyboard thread',
      ...(ask !== undefined ? { ask } : {}),
    } } });
    await send('First');
    await send('Second');
    await page.goto('/inbox');
    await row(page, 'First').click();
    if (width === 390) await page.goBack();
    const thread = page.getByRole('complementary', { name: 'Thread', exact: true });
    const second = thread.getByRole('button', { name: /Second/ });
    await second.focus();
    const original = await second.elementHandle();
    const top = await thread.evaluate(el => el.scrollTop);
    const order = await thread.locator('.thread-subject').allTextContents();
    await send('Third');
    await expect(thread.locator('.thread-subject')).toHaveText(['Third', ...order]);
    if (ask !== undefined) await expect(thread.locator('.thread-request')).toHaveText([ask]);
    expect(await original!.evaluate(el => el.isConnected && document.activeElement === el)).toBe(true);
    expect(await thread.evaluate(el => el.scrollTop)).toBe(top);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Second', exact: true })).toBeVisible();
    if (width === 390) await page.goBack();
    await expect(thread.locator('[aria-current=true]')).toContainText('Second');
  });
}
