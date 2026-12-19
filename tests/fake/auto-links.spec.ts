import { expect, test, type Page } from '@playwright/test';

// Every http/https address in a message body and in chat bubbles is a link.
// Cases are the shared list with the app: auto-link-cases.

const control = (page: Page, what: string, body: unknown = {}) =>
  page.request.post(`/__fake/${what}`, { data: body }).then((r) => r.json());

const LONG = `https://a.b/${'abcdefghij0123456789-_'.repeat(10)}`;
// [line of text, addresses that must be linked in it, in order]
const CASES: [string, string[]][] = [
  ['see http://a.b/c now', ['http://a.b/c']],
  ['see https://a.b/c now', ['https://a.b/c']],
  ['https://a.b/p/q?x=1&y=2#frag', ['https://a.b/p/q?x=1&y=2#frag']],
  ['https://a.b/a%20b%E2%9C%93?q=%2F', ['https://a.b/a%20b%E2%9C%93?q=%2F']],
  ['https://a.b/c/', ['https://a.b/c/']],
  ['go to https://a.b/c.', ['https://a.b/c']],
  ['https://a.b/c,', ['https://a.b/c']],
  ['https://a.b/c;', ['https://a.b/c']],
  ['https://a.b/c:', ['https://a.b/c']],
  ['https://a.b/c!', ['https://a.b/c']],
  ['https://a.b/c?', ['https://a.b/c']],
  ['https://a.b/c)', ['https://a.b/c']],
  ['[https://a.b/c]', ['https://a.b/c']],
  ['"https://a.b/c"', ['https://a.b/c']],
  ["'https://a.b/c'", ['https://a.b/c']],
  ['\u201chttps://a.b/c\u201d', ['https://a.b/c']],
  ['\u2018https://a.b/c\u2019', ['https://a.b/c']],
  ['Open: \nhttps://example.com/terminals/s/0123456789abcdef0123456789abcdef/', ['https://example.com/terminals/s/0123456789abcdef0123456789abcdef/']],
  ['https://a.b/c/.', ['https://a.b/c/']],
  ['<https://a.b/c>', ['https://a.b/c']],
  ['https://a.b/c.),', ['https://a.b/c']],
  ['https://en.wikipedia.org/wiki/Foo_(bar)', ['https://en.wikipedia.org/wiki/Foo_(bar)']],
  ['https://en.wikipedia.org/wiki/Foo_(bar).', ['https://en.wikipedia.org/wiki/Foo_(bar)']],
  ['https://en.wikipedia.org/wiki/Foo_(bar))', ['https://en.wikipedia.org/wiki/Foo_(bar)']],
  ['(see https://a.b/c)', ['https://a.b/c']],
  ['(see https://en.wikipedia.org/wiki/Foo_(bar))', ['https://en.wikipedia.org/wiki/Foo_(bar)']],
  ['https://a.b/x https://c.d/y', ['https://a.b/x', 'https://c.d/y']],
  ['https://a.b/c', ['https://a.b/c']],
  ['https://a.b/c\nnext line', ['https://a.b/c']],
  ['https://a.b/c\nhttps://a.b/d', ['https://a.b/c', 'https://a.b/d']],
  [LONG, [LONG]],
  ['https://bücher.example/straße?q=ü', ['https://bücher.example/straße?q=ü']],
  ['http://', []],
  ['https://', []],
  ['https://.', []],
  ['https:///x', []],
  ['HTTPS://A.B', ['HTTPS://A.B']],
  ['Https://Example.COM/Path', ['Https://Example.COM/Path']],
  ['ftp://a.b/c mailto:a@b.c www.a.b a.b/c', []],
];
// A blank line between cases: a single line break reads as a space, as in the app.
const TEXT = CASES.map(([t]) => t).join('\n\n');
const EXPECTED = CASES.flatMap(([, a]) => a);

async function expectLinks(page: Page, scope: string) {
  const links = page.locator(`${scope} a.auto-link`);
  await expect(links).toHaveCount(EXPECTED.length);
  expect(await links.evaluateAll((as) => as.map((a) => [a.textContent, a.getAttribute('href'), a.getAttribute('target'), a.getAttribute('rel')])))
    .toEqual(EXPECTED.map((u) => [u, u, '_blank', 'noopener']));
  // Copying yields the same characters.
  expect(await page.locator(scope).evaluateAll((els) => els.map((e) => e.textContent).join('\n'))).toContain('go to https://a.b/c.');
}

async function openMessage(page: Page, width: number, extra: object = {}) {
  await control(page, 'reset');
  await control(page, 'send', { chat: true, message: { sender_id: 'agent:ops', message_id: 'lk', title: 'Links', message_type: 'fyi', body: TEXT, ...extra } });
  await page.setViewportSize({ width, height: 900 });
  await page.goto('/inbox');
  await page.getByTestId('row').filter({ hasText: 'Links' }).first().click();
}

for (const width of [1280, 390]) {
  test(`message body links every address, at ${width}px`, async ({ page }) => {
    await openMessage(page, width);
    await expect(page.locator('.msg-body')).toBeVisible();
    await expectLinks(page, '.msg-body');
  });

  test(`chat bubbles (sent and agent) link every address, at ${width}px`, async ({ page }) => {
    await openMessage(page, width);
    if (width < 1100) await page.locator('.detail').getByRole('button', { name: /^Chat/ }).first().click();
    await control(page, 'reply', { sender_id: 'agent:ops', message_id: 'lk', text: TEXT });
    const field = page.getByRole('textbox', { name: 'Write a message' });
    await field.fill(TEXT);
    await page.keyboard.press('Enter');
    await expect(field).toHaveValue('');
    await expect(page.locator('.turn--me .turn-text a.auto-link')).toHaveCount(EXPECTED.length);
    await expect(page.locator('.turn:not(.turn--me) .turn-text a.auto-link')).toHaveCount(EXPECTED.length);
    await expectLinks(page, '.turn--me .turn-text');
    await expectLinks(page, '.turn:not(.turn--me) .turn-text');
  });
}

test('a long address that wraps is one link spanning several lines; a click opens exactly it', async ({ page, context }) => {
  await openMessage(page, 390);
  const link = page.locator('.msg-body a.auto-link', { hasText: LONG });
  await expect(link).toHaveCount(1);
  const rects = await link.evaluate((a) => [...a.getClientRects()].map((r) => Math.round(r.top)));
  expect(new Set(rects).size).toBeGreaterThan(2);
  await context.route('https://a.b/**', (route) => route.fulfill({ body: 'ok' }));
  await link.scrollIntoViewIfNeeded();
  // A tap on the first, a middle and the last line each opens the whole address.
  const n = rects.length;
  for (const k of [0, Math.floor(n / 2), n - 1]) {
    await link.scrollIntoViewIfNeeded();
    const at = await link.evaluate((a, k) => { const r = [...a.getClientRects()][k]; return { x: r.left + 4, y: r.top + r.height / 2 }; }, k);
    const [opened] = await Promise.all([context.waitForEvent('page'), page.mouse.click(at.x, at.y)]);
    expect(opened.url()).toBe(LONG);
    await opened.close();
  }
});
