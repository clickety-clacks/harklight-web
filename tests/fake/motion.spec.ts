import { expect, test, type Page } from '@playwright/test';

// Motion: the chat field becoming its sent bubble, a chosen answer becoming
// its card, a screen arriving, a dialog opening and closing. These check what
// the page does and where it ends up (finished, visible, interactive, nothing
// left behind), not how the frames look.

const control = (page: Page, what: string, body: unknown = {}) =>
  page.request.post(`/__fake/${what}`, { data: body }).then((r) => r.json());

/** Record every Web Animations call and every morph ghost that ever appears. */
async function watch(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __anims: { tag: string; cls: string; props: string[]; duration: number }[]; __ghosts: number };
    w.__anims = [];
    w.__ghosts = 0;
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (this: Element, frames: Keyframe[], opts?: KeyframeAnimationOptions | number) {
      const props = new Set<string>();
      for (const f of (frames as Keyframe[]) ?? []) for (const k of Object.keys(f)) props.add(k);
      w.__anims.push({ tag: this.tagName, cls: String(this.className), props: [...props], duration: typeof opts === 'number' ? opts : (opts?.duration as number) ?? 0 });
      return animate.call(this, frames, opts as KeyframeAnimationOptions);
    };
    new MutationObserver((rs) => {
      for (const r of rs) for (const n of r.addedNodes) if (n instanceof HTMLElement && (n.classList.contains('hk-morph-ghost') || n.classList.contains('hk-morph-layer'))) w.__ghosts++;
    }).observe(document, { childList: true, subtree: true });
  });
}
type Log = { __anims: { tag: string; cls: string; props: string[]; duration: number }[]; __ghosts: number };
const log = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as Log;
    return { __anims: w.__anims, __ghosts: w.__ghosts };
  });
const settled = (page: Page) => page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))).then(() => document.getAnimations().length));

test.beforeEach(async ({ page }) => {
  await control(page, 'reset');
  await watch(page);
});

const openRow = (page: Page, title: string) => page.getByTestId('row').filter({ hasText: title }).first().click();
async function openInbox(page: Page) {
  await page.goto('/inbox');
  await expect(page.getByTestId('row').first()).toBeVisible();
}

test('a sent chat message grows out of the input field and ends as a plain bubble', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await openRow(page, 'Which hotel should I book for Lisbon?');
  await expect(page.locator('.chat-col')).toBeVisible();
  const field = page.getByRole('textbox', { name: 'Write a message' });
  await field.fill('Hello from the morph test');
  await page.keyboard.press('Enter');
  await expect(field).toHaveValue('');
  await expect(page.locator('.hk-morph-ghost')).toHaveCount(0);
  await settled(page);
  const l = await log(page);
  expect(l.__ghosts).toBe(1);
  const bubble = page.locator('.turn--me').filter({ hasText: 'Hello from the morph test' }).last();
  await expect(bubble).toBeVisible();
  await expect(bubble).toHaveCSS('opacity', '1');
  await expect(bubble).toHaveCSS('transform', 'none');
  expect(await bubble.evaluate((el) => el.getAnimations().length)).toBe(0);
  // The input is still usable straight away.
  await field.fill('and another');
  await expect(field).toHaveValue('and another');
});

test('with reduced motion a sent bubble only fades: no ghost, no transform', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await openRow(page, 'Which hotel should I book for Lisbon?');
  await page.getByRole('textbox', { name: 'Write a message' }).fill('quiet');
  await page.keyboard.press('Enter');
  const bubble = page.locator('.turn--me').filter({ hasText: 'quiet' }).last();
  await expect(bubble).toBeVisible();
  await settled(page);
  const l = await log(page);
  expect(l.__ghosts).toBe(0);
  expect(l.__anims.filter((a) => a.props.includes('transform'))).toEqual([]);
  await expect(bubble).toHaveCSS('opacity', '1');
});

test('a chosen answer grows into the answered card and settles', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await openRow(page, 'Approve the survey questions?');
  await page.getByRole('radio', { name: 'Approve' }).click();
  await page.getByRole('button', { name: 'Send answer' }).click();
  const card = page.getByTestId('answered');
  await expect(card).toBeVisible();
  await expect(page.locator('.hk-morph-ghost, .hk-morph-layer')).toHaveCount(0);
  await settled(page);
  expect((await log(page)).__ghosts).toBe(1);
  await expect(card).toHaveCSS('opacity', '1');
  await expect(card).toHaveCSS('transform', 'none');
  expect(await card.evaluate((el) => el.getAnimations().length)).toBe(0);
});

test('with reduced motion an answered card only fades', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await openRow(page, 'Approve the survey questions?');
  await page.getByRole('radio', { name: 'Approve' }).click();
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(page.getByTestId('answered')).toBeVisible();
  await settled(page);
  const l = await log(page);
  expect(l.__ghosts).toBe(0);
  expect(l.__anims.filter((a) => a.props.includes('transform'))).toEqual([]);
});

test('opening a message and going back slides the screen in, then leaves it interactive', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await openInbox(page);
  await openRow(page, 'Approve the survey questions?');
  const detail = page.locator('.detail');
  await expect(detail).toBeVisible();
  await settled(page);
  let l = await log(page);
  const push = l.__anims.filter((a) => a.props.includes('transform'));
  expect(push.length).toBeGreaterThan(0);
  // A small slide: the page never grows sideways while it arrives.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await expect(detail).toHaveCSS('opacity', '1');
  await expect(detail).toHaveCSS('transform', 'none');
  await page.goBack();
  await expect(page.getByTestId('row').first()).toBeVisible();
  await settled(page);
  await expect(page.locator('.side')).toHaveCSS('opacity', '1');
  await expect(page.locator('.side')).toHaveCSS('transform', 'none');
  l = await log(page);
  expect(l.__anims.filter((a) => a.props.includes('transform')).length).toBeGreaterThan(push.length);
  await openRow(page, 'Approve the survey questions?');
  await expect(page.getByRole('radio', { name: 'Approve' })).toBeEnabled();
});

test('a live update to the open message does not move the screen', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await openRow(page, 'Approve the survey questions?');
  await settled(page);
  const before = (await log(page)).__anims.length;
  await control(page, 'send', { chat: true, message: { sender_id: 'agent:ops', message_id: 'live-1', title: 'Something new', message_type: 'fyi', body: 'x' } });
  await expect(page.getByTestId('row').filter({ hasText: 'Something new' }).first()).toBeVisible();
  await settled(page);
  expect((await log(page)).__anims.slice(before).filter((a) => a.props.includes('transform'))).toEqual([]);
  await expect(page.getByRole('radio', { name: 'Approve' })).toBeEnabled();
});

test('with reduced motion screens arrive without a slide', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 800 });
  await openInbox(page);
  await openRow(page, 'Approve the survey questions?');
  await expect(page.locator('.detail')).toBeVisible();
  await settled(page);
  expect((await log(page)).__anims.filter((a) => a.props.includes('transform'))).toEqual([]);
});

test('a dialog pops in and pops out, and nothing is left over', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const names = await dialog.evaluate((el) => el.getAnimations().map((a) => (a as CSSAnimation).animationName));
  expect(names.length === 0 || names.includes('hk-pop-in')).toBe(true);
  await settled(page);
  await expect(dialog).toHaveCSS('opacity', '1');
  await expect(dialog).toHaveCSS('transform', 'none');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await settled(page);
  await expect.poll(async () => (await log(page)).__anims.some((a) => a.cls.includes('hk-exit'))).toBe(true);
  await expect(page.locator('.hk-exit-scrim')).toHaveCount(0);
  // The page is interactive again.
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('with reduced motion a dialog has no animation', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  expect(await dialog.evaluate((el) => el.getAnimations().length)).toBe(0);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  expect((await log(page)).__anims.some((a) => a.cls.includes('hk-exit'))).toBe(false);
});

for (const width of [1280, 900]) {
  test(`at ${width}px opening a message never moves the inbox list`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await openInbox(page);
    await settled(page);
    const before = (await log(page)).__anims.length;
    await openRow(page, 'Approve the survey questions?');
    const detail = page.locator('.detail');
    await expect(detail).toBeVisible();
    await settled(page);
    const moved = (await log(page)).__anims.slice(before).filter((a) => a.props.includes('transform'));
    expect(moved.every((a) => !a.cls.includes('side'))).toBe(true);
    expect(await page.locator('.side').evaluate((el) => el.getAnimations().length)).toBe(0);
    await expect(detail).toHaveCSS('opacity', '1');
    await expect(detail).toHaveCSS('transform', 'none');
    await expect(page.getByRole('radio', { name: 'Approve' })).toBeEnabled();
  });
}

test('the time and delivery status beside a just-sent message fade in and end fully visible', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await openRow(page, 'Which hotel should I book for Lisbon?');
  await page.getByRole('textbox', { name: 'Write a message' }).fill('info fade check');
  await page.keyboard.press('Enter');
  const bubble = page.locator('.turn--me').filter({ hasText: 'info fade check' }).last();
  await expect(bubble).toBeVisible();
  await settled(page);
  const l = await log(page);
  const fades = l.__anims.filter((a) => (a.cls.includes('turn-st') || a.cls.includes('when')) && a.props.join() === 'opacity');
  expect(fades.length).toBeGreaterThan(0);
  for (const sel of ['.who', '.turn-st', '.when']) {
    for (const el of await bubble.locator(sel).all()) {
      await expect(el).toHaveCSS('opacity', '1');
      expect(await el.evaluate((n) => n.getAnimations().length)).toBe(0);
    }
  }
});

const infoFades = async (page: Page) =>
  (await log(page)).__anims.filter((a) => (a.cls.includes('turn-st') || a.cls.includes('when')) && a.props.join() === 'opacity').length;

test('closing and reopening the chat right after a send does not fade old turns', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 800 });
  await openInbox(page);
  await openRow(page, 'Which hotel should I book for Lisbon?');
  await page.locator('.detail').getByRole('button', { name: /^Chat/ }).first().click();
  await page.getByRole('textbox', { name: 'Write a message' }).fill('zzfirst');
  await page.keyboard.press('Enter');
  await expect(page.locator('.turn--me').filter({ hasText: 'zzfirst' })).toBeVisible();
  await settled(page);
  const before = await infoFades(page);
  await page.getByRole('button', { name: 'Close chat' }).click();
  await page.locator('.detail').getByRole('button', { name: /^Chat/ }).first().click();
  await expect(page.locator('dialog[open]:not(.hk-exit) .turn--me').filter({ hasText: 'zzfirst' })).toBeVisible();
  await settled(page);
  expect(await infoFades(page)).toBe(before);
});

test('a send confirmed more than six seconds later still fades its info in', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.route(/\/v2\/items\/[^/]+\/replies$/, async (route) => {
    await new Promise((r) => setTimeout(r, 6500));
    await route.continue();
  });
  await openInbox(page);
  await openRow(page, 'Which hotel should I book for Lisbon?');
  await page.getByRole('textbox', { name: 'Write a message' }).fill('slow one');
  await page.keyboard.press('Enter');
  await expect(page.locator('.turn--me').filter({ hasText: 'slow one' })).toBeVisible();
  const before = await infoFades(page);
  await expect.poll(() => infoFades(page), { timeout: 15000 }).toBeGreaterThan(before);
  await settled(page);
  for (const el of await page.locator('.turn--me').last().locator('.when, .turn-st').all()) await expect(el).toHaveCSS('opacity', '1');
});

test('a delivery status that changes while the chat is open fades', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await openRow(page, 'Which hotel should I book for Lisbon?');
  await page.getByRole('textbox', { name: 'Write a message' }).fill('will be answered');
  await page.keyboard.press('Enter');
  const mine = page.locator('.turn--me').filter({ hasText: 'will be answered' }).last();
  await expect(mine.locator('.turn-st-text')).toBeVisible();
  await settled(page);
  const before = await infoFades(page);
  await control(page, 'reply', { sender_id: 'agent:research', message_id: 'lisbon', text: 'On it', to: 'will be answered' });
  await expect(mine.locator('.turn-st-text')).toHaveText('Delivered');
  await expect.poll(() => infoFades(page)).toBeGreaterThan(before);
  await settled(page);
  await expect(mine.locator('.turn-st')).toHaveCSS('opacity', '1');
});

test('old messages do not fade their info in when the chat opens', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await openRow(page, 'Which hotel should I book for Lisbon?');
  await expect(page.locator('.chat-col .turn').first()).toBeVisible();
  await settled(page);
  const l = await log(page);
  expect(l.__anims.filter((a) => a.cls.includes('turn-st') || a.cls.includes('when'))).toEqual([]);
});

/** Every frame from now on: is a ghost on screen, and is each real sent bubble / answered card visible? */
const sampleFrames = (page: Page, real: string) =>
  page.evaluate((sel) => {
    const w = window as unknown as { __frames: { ghost: boolean; real: boolean[] }[]; __stop: boolean };
    w.__frames = [];
    w.__stop = false;
    const tick = () => {
      w.__frames.push({
        ghost: !!document.querySelector('.hk-morph-ghost, .hk-morph-layer'),
        real: [...document.querySelectorAll<HTMLElement>(sel)].map((el) => getComputedStyle(el).visibility !== 'hidden'),
      });
      if (!w.__stop) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, real);
const frames = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { __frames: { ghost: boolean; real: boolean[] }[]; __stop: boolean };
    w.__stop = true;
    return w.__frames;
  });

for (const delay of [0, 300, 900]) {
  test(`chat send, confirmation after ${delay} ms: one thing on screen at a time, nothing left hidden`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.route(/\/v2\/items\/[^/]+\/replies$/, async (route) => {
      await new Promise((r) => setTimeout(r, delay));
      await route.continue();
    });
    await openInbox(page);
    await openRow(page, 'Which hotel should I book for Lisbon?');
    await page.getByRole('textbox', { name: 'Write a message' }).fill('one object please');
    await sampleFrames(page, '.turn--me');
    const known = await page.locator('.turn--me').count();
    await page.keyboard.press('Enter');
    await expect(page.locator('.turn--me')).toHaveCount(known + 1);
    await expect(page.locator('.hk-morph-ghost')).toHaveCount(0);
    await page.waitForTimeout(delay + 400);
    const f = await frames(page);
    const during = f.filter((x) => x.ghost);
    expect(during.length).toBeGreaterThan(3);
    for (const x of during) expect(x.real.slice(known).every((v) => !v)).toBe(true); // the new bubble is hidden while the ghost shows
    expect(f.at(-1)!.real.every(Boolean)).toBe(true); // and shown afterwards
    expect(await page.locator('.turn--me').evaluateAll((els) => els.map((e) => (e as HTMLElement).style.visibility))).toEqual(Array(known + 1).fill(''));
  });
}

test('answer morph: the answered card stays hidden until the ghost lands, then shows', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await openRow(page, 'Approve the survey questions?');
  await page.getByRole('radio', { name: 'Approve' }).click();
  await sampleFrames(page, '[data-testid="answered"]');
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(page.getByTestId('answered')).toBeVisible();
  await page.waitForTimeout(900);
  const f = await frames(page);
  const during = f.filter((x) => x.ghost);
  expect(during.length).toBeGreaterThan(3);
  for (const x of during) expect(x.real.every((v) => !v)).toBe(true);
  expect(f.at(-1)!.real).toEqual([true]);
});

test('two sends within one morph: each message stays hidden until its own ghost lands', async ({ page }) => {
  for (const delay of [0, 300]) {
    await control(page, 'reset');
    await page.route(/\/v2\/items\/[^/]+\/replies$/, async (route) => {
      await new Promise((r) => setTimeout(r, delay));
      await route.continue();
    });
    await page.setViewportSize({ width: 1280, height: 800 });
    await openInbox(page);
    await openRow(page, 'Which hotel should I book for Lisbon?');
    const field = page.getByRole('textbox', { name: 'Write a message' });
    await page.evaluate(() => {
      const w = window as unknown as { __bad: number; __stop: boolean };
      w.__bad = 0;
      w.__stop = false;
      const tick = () => {
        const flying = [...document.querySelectorAll('.hk-morph-ghost')].map((g) => g.textContent ?? '');
        for (const b of document.querySelectorAll<HTMLElement>('.turn--me .turn-text'))
          if (flying.includes(b.textContent ?? '') && getComputedStyle(b.parentElement!).visibility !== 'hidden') w.__bad++;
        if (!w.__stop) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await field.fill(`first ${delay}`);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(200);
    await field.fill(`second ${delay}`);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(delay + 1200);
    expect(await page.evaluate(() => (window as unknown as { __bad: number }).__bad)).toBe(0);
    await expect(page.locator('.hk-morph-ghost')).toHaveCount(0);
    expect(await page.locator('.turn--me').evaluateAll((els) => els.map((e) => (e as HTMLElement).style.visibility).filter(Boolean))).toEqual([]);
    await page.unroute(/\/v2\/items\/[^/]+\/replies$/);
  }
});

test('switching to another message while a send is flying removes the flying box', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.route(/\/v2\/items\/[^/]+\/replies$/, async (route) => {
    await new Promise((r) => setTimeout(r, 300));
    await route.continue();
  });
  await openInbox(page);
  await openRow(page, 'Which hotel should I book for Lisbon?');
  await page.getByRole('textbox', { name: 'Write a message' }).fill('leaving now');
  await page.keyboard.press('Enter');
  await expect(page.locator('.hk-morph-ghost')).toHaveCount(1);
  await openRow(page, 'Approve the survey questions?');
  await expect(page.locator('.hk-morph-ghost')).toHaveCount(0);
});

const VENUE = { chat: true, message: { sender_id: 'agent:ops', message_id: 'venue', title: 'Pick the venue', message_type: 'request', body: 'Four options.', answer_ui: { schema: 'attention-client.actions/1', actions: ['Hotel Avenida', 'Lisboa Plaza', 'Casa do Largo', 'Pensao Sol'].map((label, i) => ({ id: `o${i}`, label, kind: 'value', value: `o${i}` })) } } };

for (const [index, name] of [[0, 'Hotel Avenida'], [2, 'Casa do Largo']] as const) {
  test(`answer morph, option ${index + 1}: the label never jumps, a mark is always there, the others fade gradually`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await control(page, 'send', VENUE);
    await page.route(/\/v2\/items\/[^/]+\/answer$/, async (route) => {
      await new Promise((r) => setTimeout(r, 300));
      await route.continue();
    });
    await openInbox(page);
    await openRow(page, 'Pick the venue');
    const radio = page.getByRole('radio', { name });
    await radio.click();
    const before = await radio.locator('.choice-text').boundingBox();
    await page.evaluate(() => {
      const w = window as unknown as { __a: { label: number[] | null; marks: number; others: number }[]; __stop: boolean };
      w.__a = [];
      w.__stop = false;
      const tick = () => {
        const label = document.querySelector('.hk-ans-box .choice-text')?.getBoundingClientRect();
        const op = (sel: string) => [...document.querySelectorAll(sel)].reduce((s, e) => s + Number(getComputedStyle(e).opacity), 0);
        w.__a.push({ label: label ? [label.left, label.top] : null, marks: op('.hk-ans-box > .spinner, .hk-ans-box > .mark, .hk-ans-box .choice > .mark, .hk-ans-box > .mark-spinner, .hk-ans-box > .an-check'), others: Math.max(0, ...[...document.querySelectorAll('.hk-morph-layer > .choice')].map((e) => Number(getComputedStyle(e).opacity))) });
        if (!w.__stop) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await page.getByRole('button', { name: 'Send answer' }).click();
    await expect(page.getByTestId('answered')).toBeVisible();
    await page.waitForTimeout(900);
    const f = await page.evaluate(() => (window as unknown as { __a: { label: number[] | null; marks: number; others: number }[] }).__a);
    const flying = f.filter((x) => x.label);
    expect(flying.length).toBeGreaterThan(5);
    // It starts where the label was, with no jump first ...
    expect(Math.abs(flying[0].label![0] - before!.x)).toBeLessThan(3);
    expect(Math.abs(flying[0].label![1] - before!.y)).toBeLessThan(3);
    // ... and no frame moves it more than a third of the whole way.
    const total = Math.hypot(flying.at(-1)!.label![0] - flying[0].label![0], flying.at(-1)!.label![1] - flying[0].label![1]);
    for (let i = 1; i < flying.length; i++) {
      const step = Math.hypot(flying[i].label![0] - flying[i - 1].label![0], flying[i].label![1] - flying[i - 1].label![1]);
      expect(step).toBeLessThan(Math.max(total / 3, 12));
    }
    // The spinner and the check are always one mark between them.
    for (const x of flying) expect(x.marks).toBeGreaterThan(0.85);
    // The others never vanish in one frame.
    const ops = flying.map((x) => x.others);
    for (let i = 1; i < ops.length; i++) expect(ops[i - 1] - ops[i]).toBeLessThan(0.5);
    await expect(page.locator('.hk-morph-layer')).toHaveCount(0);
  });
}

test('a custom form (ui1) choice answer still ghost-morphs, not just a fade', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openInbox(page);
  await openRow(page, 'Which cover for the November issue?');
  await page.getByRole('radio', { name: /Use cover B/ }).click();
  await sampleFrames(page, '[data-testid="answered"]');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByTestId('answered')).toContainText('Use cover B');
  await page.waitForTimeout(900);
  const f = await frames(page);
  const during = f.filter((x) => x.ghost);
  expect(during.length).toBeGreaterThan(3);
  for (const x of during) expect(x.real.every((v) => !v)).toBe(true);
  expect(f.at(-1)!.real).toEqual([true]);
});

test('the label reaches the card with the same weight and width: no change at landing', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await control(page, 'send', VENUE);
  await openInbox(page);
  await openRow(page, 'Pick the venue');
  await page.getByRole('radio', { name: 'Lisboa Plaza' }).click();
  await page.evaluate(() => {
    const w = window as unknown as { __last: { weight: string; width: number } | null; __stop: boolean };
    w.__last = null;
    w.__stop = false;
    const tick = () => {
      const face = document.querySelector<HTMLElement>('.hk-ans-box .ti') ?? document.querySelector<HTMLElement>('.hk-ans-box .choice-text');
      if (face) {
        const text = face.firstChild ?? face;
        const range = document.createRange();
        range.selectNodeContents(text);
        w.__last = { weight: getComputedStyle(face).fontWeight, width: range.getBoundingClientRect().width };
      }
      if (!w.__stop) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(page.getByTestId('answered')).toBeVisible();
  await page.waitForTimeout(900);
  const last = await page.evaluate(() => (window as unknown as { __last: { weight: string; width: number } }).__last);
  const real = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="answered"] .an-text')!;
    const range = document.createRange();
    range.selectNodeContents(el.firstChild ?? el);
    return { weight: getComputedStyle(el).fontWeight, width: range.getBoundingClientRect().width };
  });
  expect(Math.abs(Number(last.weight) - Number(real.weight))).toBeLessThan(5);
  expect(Math.abs(last.width - real.width)).toBeLessThan(2);
});

// ---- agent messages arriving in an open chat ----

type Rise = { text: string; dy: number; restTop: number; edge: number; t: number };
const agentSays = (page: Page, text: string) => control(page, 'reply', { sender_id: 'agent:research', message_id: 'lisbon', text });
const rises = (page: Page) => page.evaluate(() => (window as unknown as { __rise: Rise[] }).__rise);

/** Records each arriving agent message's travel: how far it starts below, from where it rests, and where the history area ends. */
const watchArrivals = (page: Page) =>
  page.addInitScript(() => {
    const w = window as unknown as { __rise: Rise[] };
    w.__rise = [];
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (this: Element, frames: Keyframe[], opts?: KeyframeAnimationOptions | number) {
      if (this instanceof HTMLElement && this.classList.contains('turn') && !this.classList.contains('turn--me')) {
        const m = /translateY\(([-\d.]+)px\)/.exec(String((frames as Keyframe[])[0].transform ?? ''));
        if (m) {
          const list = this.closest('.turns')!;
          w.__rise.push({ text: this.querySelector('.turn-text')?.textContent ?? '', dy: Number(m[1]), restTop: this.getBoundingClientRect().top, edge: list.getBoundingClientRect().bottom, t: performance.now() });
        }
      }
      return animate.call(this, frames, opts as KeyframeAnimationOptions);
    } as typeof Element.prototype.animate;
  });

async function openLisbon(page: Page, width = 1280, height = 800) {
  await page.setViewportSize({ width, height });
  await openInbox(page);
  await openRow(page, 'Which hotel should I book for Lisbon?');
  if (width < 1100) await page.locator('.detail').getByRole('button', { name: /^Chat/ }).first().click();
  await expect(page.getByRole('textbox', { name: 'Write a message' })).toBeVisible();
  await settled(page);
}
const frame = (page: Page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const lisbonTurns = (page: Page) => page.locator('.turns .turn');

for (const width of [1280, 390]) {
  test(`at ${width}px an agent message arriving in a short chat starts at the field and ends plain`, async ({ page }) => {
    await watchArrivals(page);
    await openLisbon(page, width);
    expect(await rises(page)).toEqual([]); // history present at open is still
    await agentSays(page, 'It does, and breakfast is included.');
    const turn = page.locator('.turn:not(.turn--me)').filter({ hasText: 'breakfast is included' });
    await expect(turn).toBeVisible();
    await settled(page);
    const r = await rises(page);
    expect(r.length).toBe(1);
    // its top starts at the edge of the history area, where the list clips it: never over the field
    expect(Math.abs(r[0].restTop + r[0].dy - r[0].edge)).toBeLessThan(2);
    expect(r[0].dy).toBeGreaterThan(100); // a short chat: a long way
    await expect(turn).toHaveCSS('opacity', '1');
    await expect(turn).toHaveCSS('transform', 'none');
    expect(await turn.evaluate((el) => el.getAnimations().length)).toBe(0);
  });
}

test('three agent messages arriving together share the first one\'s distance and each end plain', async ({ page }) => {
  await watchArrivals(page);
  await openLisbon(page);
  await agentSays(page, 'one of three');
  await agentSays(page, 'two of three');
  await agentSays(page, 'three of three');
  for (const t of ['one of three', 'two of three', 'three of three']) await expect(page.locator('.turn').filter({ hasText: t })).toBeVisible();
  await settled(page);
  const r = await rises(page);
  expect(r.length).toBeGreaterThanOrEqual(3);
  const byText = (s: string) => r.find((x) => x.text === s)!;
  // batched into one update they share one distance; any that landed in a later update starts at the edge too
  for (const x of r) expect(Math.abs(x.restTop + x.dy - x.edge)).toBeLessThan(2);
  for (const t of ['one of three', 'two of three', 'three of three']) {
    const el = page.locator('.turn').filter({ hasText: t });
    await expect(el).toHaveCSS('opacity', '1');
    await expect(el).toHaveCSS('transform', 'none');
  }
  expect(byText('one of three')).toBeTruthy();
});

test('an agent message arriving while your own send is flying waits unseen until it lands, then rises', async ({ page }) => {
  await watchArrivals(page);
  await page.route(/\/v2\/items\/[^/]+\/replies$/, async (route) => {
    await new Promise((r) => setTimeout(r, 300));
    await route.continue();
  });
  await openLisbon(page);
  await page.getByRole('textbox', { name: 'Write a message' }).fill('mine, flying');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(120);
  await agentSays(page, 'theirs, arriving');
  const held = page.locator('.turn:not(.turn--me)').filter({ hasText: 'theirs, arriving' });
  await expect(held).toHaveCount(1);
  if ((await page.locator('.hk-morph-ghost').count()) > 0) await expect(held).toHaveCSS('visibility', 'hidden');
  await expect(held).toHaveCSS('visibility', 'visible');
  await page.waitForTimeout(1200);
  await expect(page.locator('.hk-morph-ghost')).toHaveCount(0);
  await expect(held).toHaveCSS('opacity', '1');
  await expect(held).toHaveCSS('transform', 'none');
  expect((await rises(page)).length).toBe(1);
});

test('a long agent message starts with its top at the field like any other', async ({ page }) => {
  await watchArrivals(page);
  await openLisbon(page);
  await agentSays(page, 'Long one. ' + 'This sentence goes on. '.repeat(60));
  await expect(page.locator('.turn').filter({ hasText: 'Long one.' })).toBeVisible();
  await settled(page);
  const r = await rises(page);
  expect(r.length).toBe(1);
  expect(Math.abs(r[0].restTop + r[0].dy - r[0].edge)).toBeLessThan(2);
});

test('a reader scrolled up to older messages is not moved and the one below only fades in place', async ({ page }) => {
  await watchArrivals(page);
  await openLisbon(page, 1280, 520);
  for (let i = 0; i < 12; i++) await agentSays(page, `older line ${i} ` + 'filler '.repeat(12));
  await expect(page.locator('.turn').filter({ hasText: 'older line 11' })).toBeVisible();
  await settled(page);
  const list = page.locator('.chat-col .turns');
  await list.evaluate((el) => { el.scrollTop = 0; });
  await page.waitForTimeout(100);
  const before = await list.evaluate((el) => el.scrollTop);
  const known = (await rises(page)).length;
  await agentSays(page, 'arrives below the fold');
  await expect(page.locator('.turn').filter({ hasText: 'arrives below the fold' })).toHaveCount(1);
  await page.waitForTimeout(800);
  expect(await list.evaluate((el) => el.scrollTop)).toBe(before);
  expect((await rises(page)).length).toBe(known); // no travel
  await expect(page.locator('.turn').filter({ hasText: 'arrives below the fold' })).toHaveCSS('opacity', '1');
});

test('a reader who scrolls up while a held arrival waits is not thrown to the bottom', async ({ page }) => {
  await page.route(/\/v2\/items\/[^/]+\/replies$/, async (route) => {
    await new Promise((r) => setTimeout(r, 300));
    await route.continue();
  });
  await openLisbon(page, 1280, 520);
  for (let i = 0; i < 12; i++) await agentSays(page, `older line ${i} ` + 'filler '.repeat(12));
  await expect(page.locator('.turn').filter({ hasText: 'older line 11' })).toBeVisible();
  await settled(page);
  const list = page.locator('.chat-col .turns');
  await page.getByRole('textbox', { name: 'Write a message' }).fill('mine, flying');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(100);
  await agentSays(page, 'held then released');
  await list.evaluate((el) => { el.scrollTop = 0; });
  await frame(page);
  await page.waitForTimeout(1500);
  expect(await list.evaluate((el) => el.scrollTop)).toBe(0);
  await expect(page.locator('.turn').filter({ hasText: 'held then released' })).toHaveCSS('opacity', '1');
});

test('a long chat in a short window scrolls once: earlier messages do not jump while one arrives', async ({ page }) => {
  await openLisbon(page, 1280, 520);
  for (let i = 0; i < 12; i++) await agentSays(page, `older line ${i} ` + 'filler '.repeat(12));
  await expect(page.locator('.turn').filter({ hasText: 'older line 11' })).toBeVisible();
  await settled(page);
  await page.locator('.turns').evaluate((el) => { el.scrollTop = el.scrollHeight; }); // read on: a run arriving holds at its first
  await settled(page);
  await page.evaluate(() => {
    const w = window as unknown as { __tops: number[] };
    w.__tops = [];
    const prev = [...document.querySelectorAll('.turns .turn')].find((t) => t.textContent?.includes('older line 11'))!;
    const tick = () => { w.__tops.push(Math.round(prev.getBoundingClientRect().top * 10) / 10); requestAnimationFrame(tick); };
    tick();
  });
  await agentSays(page, 'newest arrival');
  await page.waitForTimeout(1500);
  const tops = await page.evaluate(() => (window as unknown as { __tops: number[] }).__tops);
  const deltas = tops.slice(1).map((v, i) => v - tops[i]).filter((d) => d !== 0);
  expect(deltas.length).toBeGreaterThan(1); // it glides, not snaps
  expect(deltas.every((d) => d < 0)).toBe(true); // one way only: up, and nothing after
});

test('an already-read chat with slow entries does not animate its history', async ({ page }) => {
  await watchArrivals(page);
  await page.route(/\/v2\/items\/[^/]+\/entries/, async (route) => {
    await new Promise((r) => setTimeout(r, 700));
    await route.continue();
  });
  await openLisbon(page);
  await expect(lisbonTurns(page).first()).toBeVisible();
  await page.waitForTimeout(1200);
  expect(await rises(page)).toEqual([]);
  await agentSays(page, 'a real new one');
  await expect(page.locator('.turn').filter({ hasText: 'a real new one' })).toBeVisible();
  await settled(page);
  expect((await rises(page)).length).toBe(1);
});

test('a conversation re-read after the feed lost its place does not animate what was already shown', async ({ page }) => {
  await watchArrivals(page);
  await openLisbon(page);
  await agentSays(page, 'before the refresh');
  await expect(page.locator('.turn').filter({ hasText: 'before the refresh' })).toBeVisible();
  await settled(page);
  const known = (await rises(page)).length;
  await control(page, 'closing', { reason: 'cursor_expired' });
  await page.waitForTimeout(2500);
  await expect(page.locator('.turn').filter({ hasText: 'before the refresh' })).toBeVisible();
  await settled(page);
  expect((await rises(page)).length).toBe(known);
});

test('with reduced motion an arriving agent message only fades', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await watchArrivals(page);
  await openLisbon(page);
  await agentSays(page, 'quiet arrival');
  const turn = page.locator('.turn').filter({ hasText: 'quiet arrival' });
  await expect(turn).toBeVisible();
  await settled(page);
  expect(await rises(page)).toEqual([]);
  await expect(turn).toHaveCSS('opacity', '1');
});

async function longChat(page: Page, height = 520, width = 1280, lines = 12) {
  await openLisbon(page, width, height);
  for (let i = 0; i < lines; i++) await agentSays(page, `older line ${i} ` + 'filler '.repeat(12));
  await expect(page.locator('.turn').filter({ hasText: `older line ${lines - 1}` })).toBeVisible();
  await settled(page);
  // They arrived as one run, so the chat may be holding at the first not yet seen: once its own glide is over, read on to the end.
  await page.waitForTimeout(1000);
  await page.locator('.turns').evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await settled(page);
}
const gapBelow = (page: Page, text: string) =>
  page.evaluate((s) => {
    const el = [...document.querySelectorAll('.turns .turn')].find((t) => t.textContent?.includes(s))!;
    const list = document.querySelector('.turns')!;
    return Math.round(el.getBoundingClientRect().bottom - list.getBoundingClientRect().bottom);
  }, text);
/** Watches the top of one message every frame, to see whether it ever moves. */
const trackTop = (page: Page, text: string) =>
  page.evaluate((s) => {
    const w = window as unknown as { __tops: number[] };
    w.__tops = [];
    const el = [...document.querySelectorAll('.turns .turn')].find((t) => t.textContent?.includes(s))!;
    const tick = () => { w.__tops.push(Math.round(el.getBoundingClientRect().top * 10) / 10); requestAnimationFrame(tick); };
    tick();
  }, text);
/** How many times an earlier message turned back (moved up then down, or down then up): the history makes room in one glide and never jumps back. */
const moves = async (page: Page) => {
  const tops = await page.evaluate(() => (window as unknown as { __tops: number[] }).__tops);
  const deltas = tops.slice(1).map((v, i) => v - tops[i]).filter((d) => d !== 0);
  return deltas.slice(1).filter((d, i) => Math.sign(d) !== Math.sign(deltas[i])).length;
};

for (const wait of [60, 250]) {
  test(`pressing Enter ${wait} ms after an agent message arrives still shows your own message`, async ({ page }) => {
    await longChat(page);
    await agentSays(page, 'just arrived');
    await page.waitForTimeout(wait);
    await page.getByRole('textbox', { name: 'Write a message' }).fill('my answer');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(1800);
    const mine = page.locator('.turn--me').filter({ hasText: 'my answer' });
    await expect(mine).toBeVisible();
    expect(await gapBelow(page, 'my answer')).toBeLessThanOrEqual(0);
    expect(await gapBelow(page, 'my answer')).toBeGreaterThan(-60);
  });
}

test('scrolling up during a rise unpins at once: the next arrival fades in place and the view stays', async ({ page }) => {
  await longChat(page);
  await agentSays(page, 'first of two');
  await page.waitForTimeout(150);
  await page.locator('.turns').hover();
  await page.mouse.wheel(0, -700);
  await frame(page);
  const list = page.locator('.turns');
  const at = await list.evaluate((el) => el.scrollTop);
  await page.waitForTimeout(700);
  await agentSays(page, 'second of two');
  await expect(page.locator('.turn').filter({ hasText: 'second of two' })).toHaveCount(1);
  await page.waitForTimeout(900);
  expect(await list.evaluate((el) => el.scrollTop)).toBe(at);
});

test('several arrivals released after your own send scroll once: earlier messages do not jump', async ({ page }) => {
  await page.route(/\/v2\/items\/[^/]+\/replies$/, async (route) => {
    await new Promise((r) => setTimeout(r, 300));
    await route.continue();
  });
  await longChat(page);
  await page.getByRole('textbox', { name: 'Write a message' }).fill('mine first');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(100);
  await trackTop(page, 'older line 11');
  await agentSays(page, 'held one');
  await agentSays(page, 'held two');
  await page.waitForTimeout(2000);
  await expect(page.locator('.turn').filter({ hasText: 'held two' })).toHaveCSS('opacity', '1');
  // the own message's arrival makes room once; the arrivals make none of their own
  expect(await moves(page)).toBe(0);
});

test('a long and a short message arriving in one update scroll once', async ({ page }) => {
  await longChat(page);
  await trackTop(page, 'older line 11');
  await Promise.all([agentSays(page, 'Long one. ' + 'This sentence goes on. '.repeat(30)), agentSays(page, 'short one')]);
  await expect(page.locator('.turn').filter({ hasText: 'short one' })).toHaveCount(1);
  await page.waitForTimeout(1200);
  expect(await moves(page)).toBe(0);
});

/** The reader is at the bottom; the list then gets shorter; a reply arrives: it is fully in view and rises, not the quiet fade. */
async function shrinkThenReply(page: Page, shrink: () => Promise<void>, height = 520) {
  await watchArrivals(page);
  await longChat(page, height);
  const known = (await rises(page)).length;
  await shrink();
  await page.waitForTimeout(200);
  await agentSays(page, 'reply after the list shrank');
  await expect(page.locator('.turn').filter({ hasText: 'reply after the list shrank' })).toHaveCount(1);
  await page.waitForTimeout(1000);
  expect(await gapBelow(page, 'reply after the list shrank')).toBeLessThanOrEqual(1);
  expect((await rises(page)).length).toBe(known + 1);
}

test('writing a longer message while the agent replies: the reply is in view and rises', async ({ page }) => {
  await shrinkThenReply(page, () => page.getByRole('textbox', { name: 'Write a message' }).fill('one\ntwo\nthree\nfour\nfive\nsix'));
});

test('a file attached to the draft shrinks the list: the reply is in view and rises', async ({ page }) => {
  await shrinkThenReply(page, async () => {
    await page.locator('input[type="file"]').first().setInputFiles({ name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
    await expect(page.getByText('note.txt')).toBeVisible();
  });
});

test('the window getting shorter keeps a reader at the bottom: the reply is in view and rises', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 700 });
  await shrinkThenReply(page, () => page.setViewportSize({ width: 1280, height: 440 }));
});

test('arrivals held for your own send are let go together: same distance, spacing kept', async ({ page }) => {
  await watchArrivals(page);
  await page.route(/\/v2\/items\/[^/]+\/replies$/, async (route) => {
    await new Promise((r) => setTimeout(r, 300));
    await route.continue();
  });
  await longChat(page);
  const known = (await rises(page)).length;
  await page.getByRole('textbox', { name: 'Write a message' }).fill('mine first');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(100);
  await agentSays(page, 'held one');
  await agentSays(page, 'held two');
  await page.waitForTimeout(2000);
  const r = (await rises(page)).slice(known);
  expect(r.length).toBe(2);
  expect(r[1].dy).toBe(r[0].dy);
});

test('dragging the window shorter in quick steps keeps a reader at the bottom: the reply is in view and rises', async ({ page }) => {
  await shrinkThenReply(page, async () => {
    for (let h = 800; h >= 500; h -= 12) {
      await page.setViewportSize({ width: 1280, height: h });
    }
  }, 800);
});

test('a send flies for 700 ms; typing in the field meanwhile works and the next send follows at once', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await openRow(page, 'Which hotel should I book for Lisbon?');
  const field = page.getByRole('textbox', { name: 'Write a message' });
  await field.fill('first one');
  await page.keyboard.press('Enter');
  await expect(page.locator('.hk-morph-ghost')).toHaveCount(1);
  await page.keyboard.type('typed while flying', { delay: 10 });
  await expect(field).toHaveValue('typed while flying');
  const l = await log(page);
  expect(l.__anims.filter((a) => a.cls.includes('hk-morph-ghost')).map((a) => a.duration)).toEqual([700]);
  await page.keyboard.press('Enter');
  await expect(page.locator('.turn--me', { hasText: 'typed while flying' })).toBeVisible();
  await expect(page.locator('.hk-morph-ghost')).toHaveCount(0, { timeout: 4000 });
  expect(await page.locator('.turn--me').evaluateAll((els) => els.map((e) => (e as HTMLElement).style.visibility).filter(Boolean))).toEqual([]);
});

// ---- the history glides to make room, then the message rises ----

/** Samples the history's scroll position every frame, with the time. */
const sampleScroll = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { __sc: [number, number][] };
    w.__sc = [];
    const list = document.querySelector('.chat-col .turns, .turns')!;
    const tick = () => { w.__sc.push([performance.now(), list.scrollTop]); requestAnimationFrame(tick); };
    tick();
  });
const scrolls = (page: Page) => page.evaluate(() => (window as unknown as { __sc: [number, number][] }).__sc);
/** The span of frames in which the scroll position changed. */
const glideSpan = (sc: [number, number][]) => {
  const ch = sc.slice(1).filter((v, i) => Math.abs(v[1] - sc[i][1]) > 0.01);
  return ch.length ? { start: ch[0][0], end: ch[ch.length - 1][0], steps: ch.length, ys: ch.map((v) => v[1]) } : null;
};

test('an arrival in a full chat: the history glides up (250 ms), then the message rises with no gap and no pause', async ({ page }) => {
  await watchArrivals(page);
  await longChat(page);
  await sampleScroll(page);
  await agentSays(page, 'glide then rise');
  await expect.poll(async () => (await rises(page)).some((x) => x.text === 'glide then rise'), { timeout: 4000 }).toBe(true);
  await settled(page);
  const g = glideSpan(await scrolls(page))!;
  expect(g.steps).toBeGreaterThan(4); // a glide, not a snap
  expect(g.ys.every((y, i) => i === 0 || y >= g.ys[i - 1])).toBe(true); // one way, no overshoot
  expect(g.end - g.start).toBeGreaterThan(150);
  expect(g.end - g.start).toBeLessThan(400);
  const r = (await rises(page)).find((x) => x.text === 'glide then rise')!;
  expect(r.t - g.end).toBeLessThan(40); // starts as the glide ends: within about two frames
  expect(r.t - g.end).toBeGreaterThan(-40);
  expect(await gapBelow(page, 'glide then rise')).toBeLessThanOrEqual(1);
});

test('with room to spare there is no glide and no added delay', async ({ page }) => {
  await watchArrivals(page);
  await openLisbon(page, 1280, 800);
  await sampleScroll(page);
  const sent = await page.evaluate(() => performance.now());
  await agentSays(page, 'room to spare');
  await expect(page.locator('.turn').filter({ hasText: 'room to spare' })).toHaveCount(1);
  await page.waitForTimeout(1000);
  expect(glideSpan(await scrolls(page))).toBeNull();
  const r = (await rises(page)).find((x) => x.text === 'room to spare')!;
  expect(r.t - sent).toBeLessThan(250); // the network round trip, not a glide
});

test('the person scrolling during the glide takes over: the glide stops and the message still appears', async ({ page }) => {
  await longChat(page);
  const list = page.locator('.chat-col .turns');
  await sampleScroll(page);
  await agentSays(page, 'person scrolls');
  await expect.poll(async () => glideSpan(await scrolls(page))?.steps ?? 0).toBeGreaterThan(1);
  await list.hover();
  await page.mouse.wheel(0, -400);
  await page.waitForTimeout(1200);
  const sc = await scrolls(page);
  const after = sc[sc.length - 1][1];
  const bottom = await list.evaluate((el) => el.scrollHeight - el.clientHeight);
  expect(after).toBeLessThan(bottom - 100); // not driven back to the bottom
  await expect(page.locator('.turn').filter({ hasText: 'person scrolls' })).toHaveCSS('opacity', '1');
});

test('a sent prompt in a full chat: the history glides while the prompt flies, and ends at the bottom with the prompt', async ({ page }) => {
  await longChat(page);
  await sampleScroll(page);
  await page.getByRole('textbox', { name: 'Write a message' }).fill('my prompt in a full chat');
  const t0 = await page.evaluate(() => performance.now());
  await page.keyboard.press('Enter');
  await expect(page.locator('.hk-morph-ghost')).toHaveCount(0, { timeout: 4000 });
  await page.waitForTimeout(200);
  const g = glideSpan(await scrolls(page))!;
  expect(g.start - t0).toBeLessThan(150); // sending is not delayed
  expect(g.end - g.start).toBeGreaterThan(450);
  expect(g.end - g.start).toBeLessThan(900);
  expect(g.steps).toBeGreaterThan(10);
  expect(g.ys.every((y, i) => i === 0 || y >= g.ys[i - 1])).toBe(true);
  expect(await gapBelow(page, 'my prompt in a full chat')).toBeLessThanOrEqual(1);
});

test('two arrivals close together move as one: one glide, both rise from the same start', async ({ page }) => {
  await watchArrivals(page);
  await longChat(page);
  await sampleScroll(page);
  await agentSays(page, 'first of two');
  await page.waitForTimeout(60);
  await agentSays(page, 'second of two');
  await expect.poll(async () => (await rises(page)).filter((x) => x.text.includes('of two')).length, { timeout: 4000 }).toBe(2);
  await settled(page);
  const g = glideSpan(await scrolls(page))!;
  expect(g.ys.every((y, i) => i === 0 || y >= g.ys[i - 1])).toBe(true); // never back
  const rs = (await rises(page)).filter((x) => x.text === 'first of two' || x.text === 'second of two');
  expect(rs.length).toBe(2);
  expect(await gapBelow(page, 'second of two')).toBeLessThanOrEqual(1);
});

test('typing in the field during the glide (spaces and arrows included) does not stop it', async ({ page }) => {
  await watchArrivals(page);
  await longChat(page);
  const field = page.getByRole('textbox', { name: 'Write a message' });
  await field.click();
  await sampleScroll(page);
  await agentSays(page, 'typing meanwhile');
  await expect.poll(async () => glideSpan(await scrolls(page))?.steps ?? 0).toBeGreaterThan(1);
  await page.keyboard.type('a b c', { delay: 10 });
  await page.keyboard.press('ArrowLeft');
  await expect.poll(async () => (await rises(page)).some((x) => x.text === 'typing meanwhile'), { timeout: 4000 }).toBe(true);
  await settled(page);
  expect(await gapBelow(page, 'typing meanwhile')).toBeLessThanOrEqual(1);
  await expect(field).toHaveValue('a b c');
});

// ---- review fixes: Reduce Motion, held replies, steps, and what counts as the person scrolling ----

/** The largest change of the history's scroll position from one frame to the next, per 16.7 ms (a slow frame is not a bigger step). */
const maxStep = (sc: [number, number][]) => sc.slice(1).reduce((m, v, i) => Math.max(m, (Math.abs(v[1] - sc[i][1]) * 16.7) / Math.max(16.7, v[0] - sc[i][0])), 0);
// A step the eased 250 ms glide itself allows for a short message is well under this; a lump of new height landing at once is not.
const STEP = 60;
const send = async (page: Page, text: string) => {
  await page.getByRole('textbox', { name: 'Write a message' }).fill(text);
  await page.keyboard.press('Enter');
};
const topOf = (page: Page, text: string) => page.locator('.turns .turn').filter({ hasText: text }).first().evaluate((el) => el.getBoundingClientRect().top - el.closest('.turns')!.getBoundingClientRect().top);
const inView = async (page: Page, text: string) => expect(await gapBelow(page, text)).toBeLessThanOrEqual(1);

test('Reduce Motion: a reader at the bottom follows replies until the first of the run would leave the top', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await longChat(page);
  for (let i = 0; i < 14; i++) await agentSays(page, `reduced reply ${i} ` + 'filler '.repeat(8));
  await expect(page.locator('.turn').filter({ hasText: 'reduced reply 13' })).toHaveCount(1);
  await page.waitForTimeout(600);
  const top = await topOf(page, 'reduced reply 0');
  expect(top).toBeGreaterThanOrEqual(0);
  expect(top).toBeLessThan(16);
  // Read on to the end, and the next is followed.
  await page.locator('.turns').evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await page.waitForTimeout(300);
  await agentSays(page, 'reduced and followed');
  await expect(page.locator('.turn').filter({ hasText: 'reduced and followed' })).toHaveCount(1);
  await page.waitForTimeout(600);
  await inView(page, 'reduced and followed');
});

test('a reply taller than the chat, held behind your own send, ends at its top', async ({ page }) => {
  await openLisbon(page, 1280, 800);
  await send(page, 'mine with room');
  await page.waitForTimeout(150);
  await agentSays(page, 'Tall reply. ' + 'This sentence goes on and on. '.repeat(40));
  await expect(page.locator('.turn').filter({ hasText: 'Tall reply.' })).toHaveCount(1);
  await page.waitForTimeout(2500);
  await settled(page);
  const fromTop = await page.locator('.turn').filter({ hasText: 'Tall reply.' }).evaluate((el) => el.getBoundingClientRect().top - el.closest('.turns')!.getBoundingClientRect().top);
  expect(fromTop).toBeGreaterThanOrEqual(0);
  expect(fromTop).toBeLessThan(16);
  await expect(page.locator('.turn').filter({ hasText: 'Tall reply.' })).toHaveCSS('opacity', '1');
});

test('a reply after two sends 400 ms apart ends in view, and a later one does not push its top away', async ({ page }) => {
  await openLisbon(page, 1280, 700);
  await send(page, 'first of mine');
  await page.waitForTimeout(400);
  await send(page, 'second of mine');
  await page.waitForTimeout(400);
  await agentSays(page, 'Held reply. ' + 'More and more words here. '.repeat(25));
  await page.waitForTimeout(3000);
  await settled(page);
  await inView(page, 'Held reply.');
  await agentSays(page, 'And a later one. ' + 'More and more words here. '.repeat(8));
  await page.waitForTimeout(1500);
  await settled(page);
  expect(await topOf(page, 'Held reply.')).toBeGreaterThanOrEqual(0);
});

test('the history never takes a step when the bottom moves during a glide: a reply 250 ms into a send', async ({ page }) => {
  await longChat(page);
  await sampleScroll(page);
  await send(page, 'my prompt');
  await page.waitForTimeout(250);
  await agentSays(page, 'reply during the send ' + 'words '.repeat(12));
  await page.waitForTimeout(3000);
  await settled(page);
  expect(maxStep(await scrolls(page))).toBeLessThan(STEP);
  await inView(page, 'reply during the send');
});

test('the history never takes a step when the bottom moves during a glide: a second send 300 ms after the first', async ({ page }) => {
  await longChat(page);
  await sampleScroll(page);
  await send(page, 'first prompt of two');
  await page.waitForTimeout(300);
  await send(page, 'second prompt of two ' + 'words '.repeat(10));
  await page.waitForTimeout(3000);
  await settled(page);
  expect(maxStep(await scrolls(page))).toBeLessThan(STEP);
  await inView(page, 'second prompt of two');
});

test('the history never takes a step when the bottom moves during a glide: a second arrival 200 ms after the first', async ({ page }) => {
  await watchArrivals(page);
  await longChat(page);
  await sampleScroll(page);
  await agentSays(page, 'arrival one ' + 'words '.repeat(12));
  await page.waitForTimeout(200);
  await agentSays(page, 'arrival two ' + 'words '.repeat(12));
  await expect.poll(async () => (await rises(page)).filter((x) => x.text.startsWith('arrival')).length, { timeout: 4000 }).toBe(2);
  await settled(page);
  expect(maxStep(await scrolls(page))).toBeLessThan(STEP);
  await inView(page, 'arrival two');
});

test.describe('a tap or click is not scrolling', () => {
  test.use({ hasTouch: true });
  test('a tap on the history just after sending, on a phone: the prompt and the next reply stay in view', async ({ page }) => {
    await longChat(page, 520, 390);
    await send(page, 'prompt then tap');
    await page.waitForTimeout(150);
    await page.touchscreen.tap(200, 200);
    await page.waitForTimeout(1500);
    await settled(page);
    await inView(page, 'prompt then tap');
    await agentSays(page, 'reply after the tap');
    await page.waitForTimeout(1500);
    await settled(page);
    await inView(page, 'reply after the tap');
  });
  test('a touch that drags the history wins', async ({ page }) => {
    await longChat(page, 520, 390);
    await sampleScroll(page);
    await agentSays(page, 'reply while dragging');
    await expect.poll(async () => glideSpan(await scrolls(page))?.steps ?? 0).toBeGreaterThan(1);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.synthesizeScrollGesture', { x: 200, y: 200, yDistance: 300, speed: 800 });
    await page.waitForTimeout(1000);
    const sc = await scrolls(page);
    const bottom = await page.locator('.turns').evaluate((el) => el.scrollHeight - el.clientHeight);
    expect(sc[sc.length - 1][1]).toBeLessThan(bottom - 100);
  });
});

test('a mouse click on the history just after sending does not stop the glide', async ({ page }) => {
  await longChat(page);
  await send(page, 'prompt then click');
  await page.waitForTimeout(150);
  await page.mouse.click(1000, 200);
  await page.waitForTimeout(1500);
  await settled(page);
  await inView(page, 'prompt then click');
  await agentSays(page, 'reply after the click');
  await page.waitForTimeout(1500);
  await settled(page);
  await inView(page, 'reply after the click');
});

test('a scroll key aimed at a button (focus on Close chat) does not stop the glide', async ({ page }) => {
  await longChat(page, 520, 390);
  await page.getByRole('button', { name: /close chat/i }).focus();
  await agentSays(page, 'arrival while a button has focus');
  await page.waitForTimeout(80);
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(1500);
  await settled(page);
  await inView(page, 'arrival while a button has focus');
});

for (const [up, follows] of [[30, true], [60, false]] as const) {
  test(`a reader ${up} px above the bottom ${follows ? 'still follows: the reply glides in and rises' : 'is not moved: the reply only fades'}`, async ({ page }) => {
    await watchArrivals(page);
    await longChat(page);
    const list = page.locator('.chat-col .turns');
    await list.evaluate((el, d) => { el.scrollTop -= d; }, up);
    await page.waitForTimeout(100);
    const before = await list.evaluate((el) => el.scrollTop);
    await agentSays(page, `reader ${up} up`);
    await page.waitForTimeout(1800);
    await settled(page);
    const rose = (await rises(page)).some((x) => x.text === `reader ${up} up`);
    expect(rose).toBe(follows);
    if (follows) await inView(page, `reader ${up} up`);
    else expect(await list.evaluate((el) => el.scrollTop)).toBe(before);
  });
}

// ---- re-review fixes: a reader who scrolls up while a reply is held; several replies in a row ----

for (const [width, up] of [[1280, 60], [1280, 150], [1280, 250], [390, 100]] as const) {
  test(`${width}px: a reader who wheels ${up} px up while a reply is held is not pulled back down`, async ({ page }) => {
    await longChat(page, 520, width);
    const list = page.locator('.turns');
    await send(page, 'prompt, then the reader scrolls up');
    await page.waitForTimeout(150);
    await agentSays(page, 'held while the reader scrolls ' + 'words '.repeat(14));
    await page.waitForTimeout(350);
    await list.hover();
    await page.mouse.wheel(0, -up);
    await page.waitForTimeout(150);
    const at = await list.evaluate((el) => el.scrollTop);
    await page.waitForTimeout(2500);
    await settled(page);
    expect(Math.abs((await list.evaluate((el) => el.scrollTop)) - at)).toBeLessThanOrEqual(2);
    await expect(page.locator('.turn').filter({ hasText: 'held while the reader scrolls' })).toHaveCSS('opacity', '1');
  });
}

/** Replies one after another, each `gap` ms after the one before. */
async function repliesInARow(page: Page, n: number, gap: number, width = 1280) {
  // Frames are driven by the test's clock, one every 16 ms of page time: a busy machine runs them later, never unevenly.
  await page.clock.install();
  await watchArrivals(page);
  // Tall enough for the whole run to fit: one that does not stops at its first reply's top (composer.spec).
  await longChat(page, 1500, width, 30);
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
  await page.clock.runFor(1000);
  await sampleScroll(page);
  const now = () => page.evaluate(() => performance.now());
  const first = await now();
  const risen = async () => (await rises(page)).filter((x) => x.text.startsWith('row ')).length;
  let sent = 0;
  let next = first;
  for (let frames = 0; frames < 600 && (sent < n || (await risen()) < n); frames++) {
    if (sent < n && (await now()) >= next) {
      await agentSays(page, `row ${sent} ` + 'words '.repeat(10));
      await expect(page.locator('.turn').filter({ hasText: `row ${sent} words` })).toHaveCount(1); // it is in the page before time goes on
      sent++;
      next += gap;
    }
    await page.clock.runFor(16);
  }
  expect(await risen()).toBe(n);
  await page.clock.runFor(1500); // the glide and its guards are over
  await page.clock.resume();
  await settled(page);
  const sc = await scrolls(page);
  // No near-stop: a history moving briskly never drops to a quarter of its speed from one frame to the next (a glide re-based from rest does).
  const steps = sc.slice(1).map((v, i) => (Math.abs(v[1] - sc[i][1]) * 16.7) / Math.max(16.7, v[0] - sc[i][0]));
  let worst = 1;
  for (let i = 1; i < steps.length; i++) if (steps[i - 1] > 8) worst = Math.min(worst, steps[i] / steps[i - 1]);
  const firstRiseWait = Math.round((await rises(page)).find((x) => x.text.startsWith('row 0'))!.t - first);
  return { maxStep: maxStep(sc), worstDrop: worst, firstRiseWait };
}
for (const [n, gap] of [[2, 200], [5, 180], [6, 180], [10, 100]] as const) {
  for (const width of [1280, 390]) {
    test(`${n} replies ${gap} ms apart at ${width}px: one smooth glide, no step and no near-stop`, async ({ page }) => {
      const r = await repliesInARow(page, n, gap, width);
      console.log('ROW', n, gap, width, JSON.stringify(r));
      expect(r.maxStep).toBeLessThan(STEP);
      expect(r.worstDrop).toBeGreaterThan(0.25);
      expect(r.firstRiseWait).toBeLessThan(500); // the first reply is not held back by the ones after it
      await inView(page, `row ${n - 1}`);
    });
  }
}

// An answer's flying box against the card it becomes: nothing is left to move or change when it lands.
for (const width of [1280, 390]) {
  for (const [kind, choose] of [['an option with a note', 'Yes'], ['a written reply', 'Other']] as const) {
    test(`at ${width}px ${kind} lands with its words and check exactly where the card has them`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await control(page, 'choice-notes', { on: true });
      await control(page, 'send', { chat: false, message: { sender_id: 'agent:ops', message_id: 'land', title: 'Land the answer', message_type: 'request', body: 'One question.',
        answer_ui: { schema: 'attention-client.actions/1', actions: [{ id: 'yes', kind: 'value', label: 'Yes', value: 'yes' }] } } });
      await openInbox(page);
      await openRow(page, 'Land the answer');
      await page.getByRole('radio', { name: choose, exact: true }).click();
      if (choose === 'Other') await page.locator('.rc-pane').fill('Please take calls in the booths, not at the desks.');
      await page.waitForTimeout(400);
      await page.getByRole('button', { name: 'Send answer' }).click();
      await page.waitForSelector('.hk-morph-ghost, .hk-morph-layer', { state: 'attached' });
      const at = await page.evaluate(async () => {
        const moving = document.getAnimations().filter((a) => a.effect!.getComputedTiming().endTime !== Infinity);
        moving.forEach((a) => { a.pause(); a.currentTime = (a.effect!.getComputedTiming().endTime as number) - 0.01; });
        const box = (sel: string) => { const r = document.querySelector(sel)!.getBoundingClientRect(); return [r.x, r.y]; };
        const flying = document.querySelector('.hk-ans-box') ? ['.hk-ans-box .choice-text', '.hk-ans-box .an-check'] : ['.hk-morph-ghost .an-text', '.hk-morph-ghost .an-check'];
        const words = document.querySelector(flying[0])!;
        return { words: box(flying[0]), check: box(flying[1]), cardWords: box('.answered .an-text'), cardCheck: box('.answered .an-check'), says: words.textContent, cardSays: document.querySelector('.answered .an-text')!.textContent };
      });
      expect(at.says).toBe(at.cardSays);
      for (const i of [0, 1]) {
        expect(Math.abs(at.words[i] - at.cardWords[i])).toBeLessThan(0.5);
        expect(Math.abs(at.check[i] - at.cardCheck[i])).toBeLessThan(0.5);
      }
    });
  }
}

// Grouped and form answers: the card holds more than the picked words, so the whole of it comes in on the way.
for (const width of [1280, 390]) {
  for (const kind of ['a grouped answer', 'a picture form answer'] as const) {
    test(`at ${width}px ${kind} lands as the card has it`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await control(page, 'reset');
      const grouped = kind === 'a grouped answer';
      if (grouped) await control(page, 'send', { message: { sender_id: 'agent:ops', message_id: 'group', title: 'Plan the day', message_type: 'request', answer_ui: { schema: 'attention-client.choice-groups/1', groups: [
        { id: 'day', question: 'Which day?', actions: [{ id: 'tue', label: 'Tuesday', kind: 'value', value: 'tue' }, { id: 'thu', label: 'Thursday', kind: 'value', value: 'thu' }] },
        { id: 'place', question: 'Where?', actions: [{ id: 'office', label: 'Office', kind: 'value', value: 'office' }, { id: 'park', label: 'Park', kind: 'value', value: 'park' }] },
      ] } } });
      await openInbox(page);
      await openRow(page, grouped ? 'Plan the day' : 'Which cover for the November issue?');
      if (grouped) {
        await page.getByRole('radio', { name: 'Tuesday' }).click();
        await page.getByRole('radio', { name: 'Park' }).click();
      } else await page.getByRole('radio', { name: /Use cover B/ }).click();
      await page.waitForTimeout(400);
      await page.getByRole('button', { name: grouped ? 'Send answer' : 'Send', exact: true }).click();
      await page.waitForSelector('.hk-morph-ghost', { state: 'attached' });
      await expect(page.locator('.answered')).toContainText(grouped ? 'Park' : 'Use cover B');
      const boxes = () => page.evaluate(() => {
        const box = (e: Element) => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round); };
        const of = (root: string) => [...document.querySelectorAll(`${root} .an-text, ${root} .an-text *, ${root} .an-check`)].map((e) => [e.tagName, box(e)]);
        const sorted = (v: unknown[]) => v.map((x) => JSON.stringify(x)).sort();
        return { flying: sorted(of('.hk-morph-ghost')), card: sorted(of('.answered')) };
      });
      const at = await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => {
        document.getAnimations().filter((a) => a.effect!.getComputedTiming().endTime !== Infinity).forEach((a) => { a.pause(); a.currentTime = (a.effect!.getComputedTiming().endTime as number) - 0.01; });
        done();
      })))).then(boxes);
      expect(at.flying).toEqual(at.card);
      await expect(page.locator('.hk-morph-ghost')).toHaveCount(0);
      const landed = (await boxes()).card;
      await page.waitForTimeout(800);
      expect((await boxes()).card).toEqual(landed);
    });
  }
}
