import { expect, test, type Page } from '@playwright/test';

const control = (page: Page, action: string, body: object = {}) => page.request.post(`/__fake/${action}`, { data: body });
const field = (page: Page) => page.getByRole('textbox', { name: 'Write a message' });
const height = (page: Page) => field(page).evaluate((el) => (el as HTMLElement).offsetHeight);
const gapToEnd = (page: Page) => page.locator('.turns').evaluate((el) => Math.round(el.scrollHeight - el.clientHeight - el.scrollTop));
const LINES = 'first line\nsecond line\nthird line\nfourth line\nfifth line';

async function openChat(page: Page, width: number, title = 'Which hotel should I book for Lisbon?') {
  await page.setViewportSize({ width, height: 700 });
  await page.getByTestId('row').filter({ hasText: title }).first().click();
  if (width < 1100) await page.locator('.detail').getByRole('button', { name: /^Chat/ }).first().click();
  await expect(field(page)).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await control(page, 'reset');
  await page.goto('/inbox');
  await expect(page.getByTestId('row').first()).toBeVisible();
});

for (const width of [1280, 390]) {
  for (const by of ['button', 'Ctrl+Enter']) {
    test(`${width}px: sending a multi-line message by ${by} returns the box to one line at once`, async ({ page }) => {
      await openChat(page, width);
      for (let i = 0; i < 8; i++) await control(page, 'reply', { sender_id: 'agent:research', message_id: 'lisbon', text: `older message ${i} ` + 'filler '.repeat(20) });
      await expect(page.locator('.turns .turn').filter({ hasText: 'older message 7' })).toBeVisible();
      await page.waitForTimeout(1000);
      await readOn(page);
      await expect.poll(() => gapToEnd(page)).toBeLessThanOrEqual(1);
      const oneLine = await height(page);
      await field(page).fill(LINES);
      const tall = await field(page).boundingBox();
      expect(tall!.height).toBeGreaterThan(oneLine + 60);
      // The history has followed the growing field to its end before we start watching.
      await expect.poll(() => gapToEnd(page)).toBeLessThanOrEqual(1);
      // Every frame from the send on: how far the history is from its start, and where the flying bubble begins.
      await page.evaluate(() => {
        const w = window as unknown as { __tops: number[]; __ghost: number | null };
        w.__tops = [];
        w.__ghost = null;
        const list = document.querySelector('.turns')!;
        const animate = Element.prototype.animate;
        Element.prototype.animate = function (this: Element, frames, opts) {
          if (this.classList.contains('hk-morph-ghost') && w.__ghost === null) w.__ghost = this.getBoundingClientRect().top;
          return animate.call(this, frames, opts);
        };
        const tick = () => { w.__tops.push(list.scrollTop); requestAnimationFrame(tick); };
        tick();
      });
      if (by === 'button') await page.getByRole('button', { name: 'Send message' }).click();
      else await field(page).press('Control+Enter');
      await expect(field(page)).toHaveValue('');
      expect(await height(page)).toBe(oneLine);
      await expect.poll(() => gapToEnd(page)).toBeLessThanOrEqual(1);
      await expect(page.locator('.hk-morph-ghost')).toHaveCount(0);
      const seen = await page.evaluate(() => {
        const w = window as unknown as { __tops: number[]; __ghost: number };
        return { __tops: w.__tops, __ghost: w.__ghost };
      });
      // The bubble starts where the tall field was.
      expect(Math.abs(seen.__ghost - tall!.y)).toBeLessThan(2);
      // The history only ever moves toward the end, a little each frame: no jump back and no snap.
      const steps = seen.__tops.slice(1).map((t, i) => t - seen.__tops[i]);
      expect(Math.min(...steps)).toBeGreaterThanOrEqual(0);
      expect(Math.max(...steps)).toBeLessThan(60);
    });
  }

  test(`${width}px: after a failed send the box is one line and the failed row keeps the text`, async ({ page }) => {
    await page.route(/\/v2\/items\/[^/]+\/replies$/, (route) => route.fulfill({ status: 422, json: {} }));
    await openChat(page, width);
    const oneLine = await height(page);
    await field(page).fill(LINES);
    await field(page).press('Enter');
    const row = page.locator('.turns .turn').filter({ hasText: 'fifth line' });
    await expect(row).toContainText('Not sent.');
    await expect(row.getByRole('button', { name: 'Retry' })).toBeVisible();
    await expect(field(page)).toHaveValue('');
    expect(await height(page)).toBe(oneLine);
    await expect.poll(() => gapToEnd(page)).toBeLessThanOrEqual(1);
  });

  test(`${width}px: a multi-line draft is tall again when its chat is closed and opened again`, async ({ page }) => {
    await openChat(page, width);
    const oneLine = await height(page);
    await field(page).fill(LINES);
    const tall = await height(page);
    await page.getByRole('button', { name: 'Close chat' }).click();
    await expect(field(page)).toHaveCount(0);
    await page.locator('.detail').getByRole('button', { name: /^Chat/ }).first().click();
    await expect(field(page)).toHaveValue(LINES);
    expect(await height(page)).toBe(tall);
    expect(tall).toBeGreaterThan(oneLine + 60);
  });
}

// A window that grew with the chat at its end (a phone keyboard closing): what comes next still glides.
/** The history's largest move in one frame while `act` runs. */
async function largestStep(page: Page, act: () => Promise<unknown>) {
  await page.evaluate(() => {
    const w = window as unknown as { __tops: number[] };
    const list = document.querySelector('.turns')!;
    const tops = (w.__tops = [list.scrollTop]);
    const tick = () => { if (w.__tops !== tops) return; tops.push(list.scrollTop); requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });
  await act();
  await page.waitForTimeout(1200);
  const tops = await page.evaluate(() => (window as unknown as { __tops: number[] }).__tops);
  return Math.max(...tops.slice(1).map((t, i) => t - tops[i]));
}
async function history(page: Page) {
  for (let i = 0; i < 12; i++) await control(page, 'reply', { sender_id: 'agent:research', message_id: 'lisbon', text: `older message ${i} ` + 'filler '.repeat(12) });
  await expect(page.locator('.turns .turn').filter({ hasText: 'older message 11' })).toBeVisible();
  await page.waitForTimeout(1000);
  await readOn(page);
}
/** Replies that arrive as one run leave the chat holding at the first not yet seen: read on to the end. */
async function readOn(page: Page) {
  await page.locator('.turns').evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await page.waitForTimeout(200);
}

for (const [width, low, high] of [[390, 400, 700], [1280, 600, 800]] as const) {
  for (const what of ['sends', 'replies']) {
    test(`${width}px: ${what} glide, with no jump, after the window grows from ${low} to ${high} high`, async ({ page }) => {
      await openChat(page, width);
      await page.setViewportSize({ width, height: high });
      await history(page);
      await page.setViewportSize({ width, height: low });
      await page.waitForTimeout(400);
      await page.setViewportSize({ width, height: high });
      await page.waitForTimeout(400);
      for (let n = 0; n < 3; n++) {
        if (what === 'sends') await field(page).fill(`after growing ${n}`);
        const step = await largestStep(page, () => what === 'sends'
          ? field(page).press('Enter')
          : control(page, 'reply', { sender_id: 'agent:research', message_id: 'lisbon', text: `after growing ${n} ` + 'word '.repeat(10) }));
        expect(step, `number ${n}`).toBeLessThan(45);
        await expect.poll(() => gapToEnd(page)).toBeLessThanOrEqual(1);
      }
    });
  }
}

for (const width of [1280, 390]) {
  test(`${width}px: content above changing leaves a reader in place, scrolled up or at the end`, async ({ page }) => {
    await openChat(page, width);
    // Messages of your own at the top, whose captions can grow later without adding a turn (the replies answer the last one).
    for (const q of ['first question', 'second question', 'third question']) {
      await field(page).fill(q);
      await field(page).press('Enter');
      await expect(page.locator('.turns .turn[data-turn]').filter({ hasText: q })).toBeVisible();
    }
    await history(page);
    const list = page.locator('.turns');
    const size = () => list.evaluate((el) => el.scrollHeight);
    const grow = async (text: string) => {
      const before = await size();
      await control(page, 'delivery', { text, delivery: { outcome: 'not_handed', reason: 'the agent is away and cannot take it '.repeat(6) } });
      await expect.poll(size).toBeGreaterThan(before);
      await page.waitForTimeout(300);
    };
    // At the end: it stays at the end.
    await grow('first question');
    expect(await gapToEnd(page)).toBeLessThanOrEqual(1);
    // Scrolled up: the message being read does not move.
    await list.hover();
    await page.mouse.wheel(0, -350);
    await page.waitForTimeout(400);
    const reading = list.locator('.turn').filter({ hasText: 'older message 9 ' });
    const top = () => reading.evaluate((el) => el.getBoundingClientRect().top);
    const at = await top();
    await grow('second question');
    expect(Math.abs((await top()) - at)).toBeLessThan(2);
  });
}

// The chat keeps to its end through the field growing and the window shrinking again (a phone keyboard), and the next reply is followed.
for (const width of [1280, 390]) {
  const reply = (page: Page, n: number) => control(page, 'reply', { sender_id: 'agent:research', message_id: 'lisbon', text: `followed ${n} ` + 'word '.repeat(20) });
  const staysAtEnd = async (page: Page) => {
    await page.waitForTimeout(500);
    expect(await gapToEnd(page), 'before the reply').toBeLessThanOrEqual(1);
    await reply(page, 1);
    await expect(page.locator('.turns .turn').filter({ hasText: 'followed 1' })).toBeVisible();
    await page.waitForTimeout(1200);
    expect(await gapToEnd(page), 'after the reply').toBeLessThanOrEqual(1);
  };

  test(`${width}px: typing four lines keeps the chat at its end, and the next reply is followed`, async ({ page }) => {
    await openChat(page, width);
    await history(page);
    for (let line = 1; line <= 4; line++) {
      await field(page).pressSequentially(`line ${line}`);
      if (line < 4) await field(page).press('Shift+Enter');
      await page.waitForTimeout(100);
    }
    await staysAtEnd(page);
  });

  test(`${width}px: the window shrinking, growing and shrinking again keeps the chat at its end`, async ({ page }) => {
    await openChat(page, width);
    await history(page);
    for (const height of [400, 700, 400]) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(400);
    }
    await staysAtEnd(page);
  });

  test(`${width}px: after the window grows, a shortened draft still glides when sent`, async ({ page }) => {
    await openChat(page, width);
    await history(page);
    await field(page).fill(LINES.split('\n').slice(0, 4).join('\n'));
    await page.setViewportSize({ width, height: 500 });
    await page.waitForTimeout(400);
    await page.setViewportSize({ width, height: 800 });
    await page.waitForTimeout(400);
    await field(page).fill('short');
    await page.waitForTimeout(400);
    expect(await largestStep(page, () => field(page).press('Enter'))).toBeLessThan(45);
    await expect.poll(() => gapToEnd(page)).toBeLessThanOrEqual(1);
  });
}

for (const width of [1280, 390]) {
  test(`${width}px: a chat opened from a reply row also stays at its end when something above grows`, async ({ page }) => {
    await openChat(page, width);
    for (const q of ['first question', 'second question']) {
      await field(page).fill(q);
      await field(page).press('Enter');
      await expect(page.locator('.turns .turn[data-turn]').filter({ hasText: q })).toBeVisible();
    }
    await page.goto('/inbox');
    for (let i = 0; i < 12; i++) await control(page, 'reply', { sender_id: 'agent:research', message_id: 'lisbon', text: `older message ${i} ` + 'filler '.repeat(12) });
    await page.getByTestId('reply-row').filter({ hasText: 'older message 11' }).first().click();
    await expect(page.locator('.turns .turn').filter({ hasText: 'older message 11' })).toBeVisible();
    await page.waitForTimeout(1000);
    expect(await gapToEnd(page)).toBeLessThanOrEqual(1);
    const size = () => page.locator('.turns').evaluate((el) => el.scrollHeight);
    const before = await size();
    await control(page, 'delivery', { text: 'first question', delivery: { outcome: 'not_handed', reason: 'the agent is away and cannot take it '.repeat(6) } });
    await expect.poll(size).toBeGreaterThan(before);
    await page.waitForTimeout(300);
    expect(await gapToEnd(page)).toBeLessThanOrEqual(1);
  });
}

// Text rewraps when the width or orientation changes (a phone turned, a window narrowed).
for (const [name, from, to] of [
  ['rotating to landscape', { width: 390, height: 844 }, { width: 844, height: 390 }],
  ['rotating to portrait', { width: 844, height: 390 }, { width: 390, height: 844 }],
  ['narrowing', { width: 470, height: 800 }, { width: 360, height: 800 }],
  ['widening', { width: 360, height: 800 }, { width: 470, height: 800 }],
] as const) {
  const long = async (page: Page) => {
    await openChat(page, from.width);
    await page.setViewportSize(from);
    for (let i = 0; i < 20; i++) await control(page, 'reply', { sender_id: 'agent:research', message_id: 'lisbon', text: `older message ${i} ` + 'filler '.repeat(25) });
    await expect(page.locator('.turns .turn').filter({ hasText: 'older message 19' })).toBeVisible();
    await page.waitForTimeout(1000);
    await readOn(page);
  };

  test(`${name}: a reader at the newest message stays there and the next reply is followed`, async ({ page }) => {
    await long(page);
    await page.setViewportSize(to);
    await page.waitForTimeout(500);
    const after = await gapToEnd(page);
    await control(page, 'reply', { sender_id: 'agent:research', message_id: 'lisbon', text: 'followed after turning ' + 'word '.repeat(20) });
    await expect(page.locator('.turns .turn').filter({ hasText: 'followed after turning' })).toBeVisible();
    await page.waitForTimeout(1200);
    const replied = await gapToEnd(page);
    console.log('GAP', name, after, replied);
    expect(after, 'after the change').toBeLessThanOrEqual(1);
    expect(replied, 'after the reply').toBeLessThanOrEqual(1);
  });

  test(`${name}: a reader scrolled up stays on the same message`, async ({ page }) => {
    await long(page);
    await page.locator('.turns').hover();
    await page.mouse.wheel(0, -1200);
    await page.waitForTimeout(500);
    // The first message that starts in view, and how far down the history it starts.
    const reading = await page.locator('.turns').evaluate((list) => {
      const top = list.getBoundingClientRect().top;
      const turn = [...list.querySelectorAll('.turn')].find((t) => t.getBoundingClientRect().top >= top)!;
      return { text: turn.textContent!.match(/older message \d+ /)![0], at: turn.getBoundingClientRect().top - top };
    });
    const now = () => page.locator('.turns .turn').filter({ hasText: reading.text }).evaluate((el) => el.getBoundingClientRect().top - el.parentElement!.getBoundingClientRect().top);
    await page.setViewportSize(to);
    await page.waitForTimeout(500);
    const moved = Math.round((await now()) - reading.at);
    console.log('MOVED', name, moved, 'gap', await gapToEnd(page));
    // The message being read, or the end of the one above it, is still at the top of the view.
    expect(Math.abs(moved)).toBeLessThan(60);
    expect(await gapToEnd(page)).toBeGreaterThan(100);
  });
}

test('at 390px a long reply opened from its row opens at its start', async ({ page }) => {
  await openChat(page, 390);
  await field(page).fill('a question');
  await field(page).press('Enter');
  await expect(page.locator('.turns .turn[data-turn]').filter({ hasText: 'a question' })).toBeVisible();
  await page.goto('/inbox');
  await control(page, 'reply', { sender_id: 'agent:research', message_id: 'lisbon', text: 'long reply ' + 'word '.repeat(300) });
  await page.getByTestId('reply-row').filter({ hasText: 'long reply' }).first().click();
  const reply = page.locator('.turns .turn').filter({ hasText: 'long reply' });
  await expect(reply).toBeVisible();
  await page.waitForTimeout(1000);
  const from = await reply.evaluate((el) => ({ top: el.getBoundingClientRect().top - el.parentElement!.getBoundingClientRect().top, taller: el.getBoundingClientRect().height - el.parentElement!.clientHeight }));
  console.log('REPLYTOP', JSON.stringify(from));
  expect(from.taller).toBeGreaterThan(0);
  expect(Math.abs(from.top)).toBeLessThan(30);
});

// An agent message that arrives for a reader at the end: the history goes no further than its top.
const topIn = (page: Page, text: string) => page.locator('.turns .turn').filter({ hasText: text }).evaluate((el) => el.getBoundingClientRect().top - el.parentElement!.getBoundingClientRect().top);
const at = (page: Page) => page.locator('.turns').evaluate((el) => el.scrollTop);
const says = (page: Page, text: string) => control(page, 'reply', { sender_id: 'agent:research', message_id: 'lisbon', text });
for (const [width, height] of [[1280, 800], [390, 700]] as const) {
  const TALL = 'tall reply ' + 'word '.repeat(width === 390 ? 250 : 500);

  test(`${width}px: a reply taller than the chat stops with its top at the top, and stays there`, async ({ page }) => {
    await openChat(page, width);
    await page.setViewportSize({ width, height });
    await history(page);
    const step = await largestStep(page, () => says(page, TALL));
    expect(step).toBeLessThan(height / 3); // a glide, not a snap
    const stays = async (what: string) => {
      await page.waitForTimeout(600);
      const top = await topIn(page, 'tall reply');
      expect(top, what).toBeGreaterThanOrEqual(0);
      expect(top, what).toBeLessThan(14);
    };
    await stays('after arriving');
    expect(await gapToEnd(page)).toBeGreaterThan(100);
    // More messages, a status change, the field growing, the keyboard and a turned phone leave it at its top.
    await says(page, 'another one ' + 'word '.repeat(30));
    await stays('after another message');
    await field(page).fill(LINES);
    await stays('while typing several lines');
    await field(page).fill('');
    await page.setViewportSize({ width, height: 420 });
    await stays('with the keyboard open');
    await page.setViewportSize({ width, height });
    await stays('with the keyboard closed');
    if (width === 390) {
      await page.setViewportSize({ width: 844, height: 390 });
      await stays('turned');
      await page.setViewportSize({ width, height });
      await stays('turned back');
    }
    // Your own message still goes to the end.
    await field(page).fill('thank you');
    await field(page).press('Enter');
    await expect.poll(() => gapToEnd(page)).toBeLessThanOrEqual(1);
    await says(page, 'and followed again');
    await expect(page.locator('.turns .turn').filter({ hasText: 'and followed again' })).toBeVisible();
    await expect.poll(() => gapToEnd(page)).toBeLessThanOrEqual(1);
  });

  test(`${width}px: scrolling to the end of a tall reply follows the next one; a reader scrolled up is left alone`, async ({ page }) => {
    await openChat(page, width);
    await page.setViewportSize({ width, height });
    await history(page);
    await says(page, TALL);
    await page.waitForTimeout(1500);
    await page.locator('.turns').hover();
    await page.mouse.wheel(0, 20000);
    await page.waitForTimeout(500);
    await says(page, 'short and followed');
    await page.waitForTimeout(1500);
    expect(await gapToEnd(page)).toBeLessThanOrEqual(1);
    await page.mouse.wheel(0, -900);
    await page.waitForTimeout(500);
    const before = await at(page);
    await says(page, 'another tall ' + 'word '.repeat(300));
    await page.waitForTimeout(1500);
    expect(await at(page)).toBe(before);
  });

  test(`${width}px: a run of replies stops at the first one's top once they no longer fit`, async ({ page }) => {
    await openChat(page, width);
    await page.setViewportSize({ width, height });
    await history(page);
    const n = width === 390 ? 60 : 110;
    for (const name of ['first of run', 'second of run', 'third of run', 'fourth of run']) await says(page, `${name} ` + 'word '.repeat(n));
    await page.waitForTimeout(2500);
    expect(await gapToEnd(page)).toBeGreaterThan(50);
    const tops = await Promise.all(['first of run', 'second of run', 'third of run'].map((t) => topIn(page, t)));
    // One of them is at the top of the view, and the history did not go past the first that could not be shown whole.
    expect(tops.some((t) => t >= 0 && t < 14)).toBe(true);
  });

  for (const apart of [300, 1200]) {
    test(`${width}px: replies ${apart} ms apart do not push the first one's top out of view`, async ({ page }) => {
      await openChat(page, width);
      await page.setViewportSize({ width, height });
      await history(page);
      const n = width === 390 ? 45 : 90;
      for (const name of ['first apart', 'second apart', 'third apart', 'fourth apart']) {
        await says(page, `${name} ` + 'word '.repeat(n));
        await page.waitForTimeout(apart);
      }
      await page.waitForTimeout(1500);
      const top = await topIn(page, 'first apart');
      expect(top).toBeGreaterThanOrEqual(0);
      expect(top).toBeLessThan(14);
      expect(await gapToEnd(page)).toBeGreaterThan(50);
    });
  }

  for (const after of [50, 400]) {
    test(`${width}px: a short reply ${after} ms into your send stays in view as the field grows and the keyboard opens`, async ({ page }) => {
      await openChat(page, width);
      await page.setViewportSize({ width, height });
      await history(page);
      await field(page).fill('mine');
      await field(page).press('Enter');
      await page.waitForTimeout(after);
      await says(page, 'quick answer');
      await page.waitForTimeout(2000);
      await expect.poll(() => gapToEnd(page)).toBeLessThanOrEqual(1);
      await field(page).fill(LINES);
      await expect.poll(() => gapToEnd(page)).toBeLessThanOrEqual(1);
      await field(page).fill('');
      await page.waitForTimeout(300);
      await page.setViewportSize({ width, height: 420 });
      await expect.poll(() => gapToEnd(page)).toBeLessThanOrEqual(1);
    });
  }
}
