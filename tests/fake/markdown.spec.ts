import { expect, test, type Page } from '@playwright/test';

// Markdown in messages and chat shows what the iPhone and iPad app shows
// (markdown-parity): each expected line below is the app's own output.

const control = (page: Page, what: string, body: unknown = {}) =>
  page.request.post(`/__fake/${what}`, { data: body }).then((r) => r.json());

const SOURCE = [
  '# Heading **one**', 'soft', 'break', 'hard  ', 'break', '',
  '**bold** *italic* __bold2__ ~~struck~~ `code` snake_case_word', '',
  '- first', '- second', '  - nested', '', '3. three', '4. four', '- [ ] todo', '',
  '> quoted', '> still', '', '```js', 'const a = 1;', '  indented', '```', '',
  '---', '', '| h1 | h2 |', '|----|----|', '| a | b |', '',
  '<b>not bold</b> <script>x</script> <img src=x onerror=alert(1)>', '',
  '![alt text](https://a.b/i.png) &amp; \\*literal\\*', '',
  '[guide](https://a.b/c/) [mail](mailto:a@b.c) [rel](/x) [js](javascript:alert(1)) www.a.b', '',
  '**https://a.b/c/** `https://a.b/c/` https://a.b/__init__/x https://a.b/*d*/x', '',
  '**see https://a.b/c/** <https://a.b/z> [https://a.b/l](https://a.b/l)',
].join('\n');

const LINES = [
  'Heading one', 'soft', 'break', 'hard', 'break', 'bold italic bold2 struck code snake_case_word',
  '• first', '• second', '• nested', '3. three', '4. four', '• [ ] todo', '▏ quoted', '▏ still',
  'const a = 1;', '  indented', '⸻', 'h1', 'h2', 'a', 'b',
  '<b>not bold</b> <script>x</script> <img src=x onerror=alert(1)>', 'alt text & *literal*',
  'guide mail rel js www.a.b',
  'https://a.b/c/ https://a.b/c/ https://a.b/__init__/x https://a.b/*d*/x',
  'see https://a.b/c/ https://a.b/z https://a.b/l',
];
const HREFS = ['https://a.b/c/', 'mailto:a@b.c', 'https://a.b/c/', 'https://a.b/c/', 'https://a.b/__init__/x', 'https://a.b/*d*/x',
  'https://a.b/c/', 'https://a.b/z', 'https://a.b/l'];

async function expectFormatted(page: Page, scope: string, spaced: boolean) {
  const box = page.locator(scope);
  await expect(box.locator('a.auto-link')).toHaveCount(HREFS.length);
  expect(await box.locator('a.auto-link').evaluateAll((as) => as.map((a) => [a.getAttribute('href'), a.getAttribute('target'), a.getAttribute('rel')])))
    .toEqual(HREFS.map((h) => [h, '_blank', 'noopener']));
  // Polled: an arriving reply stays hidden, with no inner text, while the history glides to make room for it.
  await expect.poll(() => box.evaluate((e) => (e as HTMLElement).innerText)).toBe(LINES.join('\n'));
  await expect(box.locator('strong')).toHaveText(['Heading one', 'bold', 'bold2', 'https://a.b/c/', 'see https://a.b/c/']);
  await expect(box.locator('em')).toHaveText(['italic']);
  await expect(box.locator('del')).toHaveText(['struck']);
  // A message body draws each line on its own, so a code block is one element a line there.
  const block = spaced ? ['const a = 1;', '  indented'] : ['const a = 1;\n  indented\n'];
  expect(await box.locator('code').evaluateAll((all) => all.map((c) => c.textContent))).toEqual(['code', ...block, 'https://a.b/c/']);
  await expect(box.locator('b, script, img, h1, ul, ol, li, table, blockquote, pre')).toHaveCount(0);
}

async function openMessage(page: Page, width: number, message: object) {
  await control(page, 'reset');
  await control(page, 'send', { chat: true, message: { sender_id: 'agent:ops', message_id: 'md', title: 'A **bold** title', message_type: 'fyi', body: SOURCE, ...message } });
  await page.setViewportSize({ width, height: 900 });
  await page.goto('/inbox');
}
const openRow = (page: Page) => page.getByTestId('row').filter({ hasText: 'A bold title' }).first().click();
async function openChat(page: Page, width: number) {
  if (width < 1100) await page.locator('.detail').getByRole('button', { name: /^Chat/ }).first().click();
}

for (const width of [1280, 390]) {
  test(`message body, title and row show Markdown as the app does, at ${width}px`, async ({ page }) => {
    await openMessage(page, width, {});
    const row = page.getByTestId('row').filter({ hasText: 'A bold title' }).first();
    await expect(row.locator('.row-title strong')).toHaveText('bold');
    await expect(row.locator('.row-body')).toContainText('Heading one');
    await expect(row.locator('a')).toHaveCount(0);
    await openRow(page);
    await expect(page.locator('.msg-title strong')).toHaveText('bold');
    await expectFormatted(page, '.msg-body', true);
  });

  test(`chat, sent and agent, shows Markdown as the app does, at ${width}px`, async ({ page }) => {
    await openMessage(page, width, {});
    await openRow(page);
    await openChat(page, width);
    await control(page, 'reply', { sender_id: 'agent:ops', message_id: 'md', text: SOURCE });
    const field = page.getByRole('textbox', { name: 'Write a message' });
    await field.fill(SOURCE);
    await field.press('Control+Enter');
    await expect(field).toHaveValue('');
    await expect(page.locator('.hk-morph-ghost')).toHaveCount(0);
    await expectFormatted(page, '.turn--me .turn-text', false);
    await expectFormatted(page, '.turn:not(.turn--me) .turn-text', false);
  });

  for (const [ends, text] of [['plain', 'Just words'], ['list', 'Then:\n\n- one\n- two'], ['heading', 'Then:\n\n## Done'], ['code', 'Then:\n\n```\nrun it\n```'], ['lines', 'one\ntwo\n\nthree']]) {
    test(`a sent bubble ending in ${ends} keeps equal space above and below, at ${width}px`, async ({ page }) => {
      await openMessage(page, width, {});
      await openRow(page);
      await openChat(page, width);
      const field = page.getByRole('textbox', { name: 'Write a message' });
      await field.fill(text);
      await field.press('Control+Enter');
      await expect(page.locator('.hk-morph-ghost')).toHaveCount(0);
      await expect(page.locator('.turn--me .turn-st-text')).toHaveText('Sent');
      const gap = await page.locator('.turn--me').evaluate((bubble) => {
        const b = bubble.getBoundingClientRect();
        const first = bubble.querySelector('.who')!.getBoundingClientRect();
        const last = bubble.lastElementChild!.getBoundingClientRect();
        return { above: first.top - b.top, below: b.bottom - last.bottom, text: bubble.querySelector('.turn-text')!.getBoundingClientRect().height };
      });
      console.log(`gap ${width} ${ends}: above ${gap.above} below ${gap.below} text ${gap.text}`);
      expect(Math.abs(gap.above - gap.below)).toBeLessThanOrEqual(2.5);
    });
  }
}

test('a message the parser cannot take is shown as written', async ({ page }) => {
  await openMessage(page, 390, { body: `${'>'.repeat(20000)} deep` });
  await openRow(page);
  await expect(page.locator('.msg-body')).toContainText('deep');
});

// So the send motion lands with no jump, the flying copy shows the bubble's words.
test('the flying copy of a formatted send already shows the formatting', async ({ page }) => {
  await openMessage(page, 1280, {});
  await openRow(page);
  const field = page.getByRole('textbox', { name: 'Write a message' });
  await field.fill('**Bold**\n\n- item');
  await field.press('Control+Enter');
  await expect(page.locator('.hk-morph-ghost strong')).toHaveText('Bold');
  await expect(page.locator('.hk-morph-ghost')).toHaveCount(0);
  await expect(page.locator('.turn--me .turn-text')).toHaveText('Bold\n• item', { useInnerText: true });
});

// Deliberately unlike the app: a single line break stays one. A blank line
// starts a paragraph, with the body's gap and, as in the app, no empty line.
for (const width of [1280, 390]) {
  test(`single line breaks are kept and blank lines start paragraphs, at ${width}px`, async ({ page }) => {
    const text = 'one\ntwo\n\nthree';
    await openMessage(page, width, { body: text });
    await openRow(page);
    const body = page.locator('.msg-body');
    expect(await body.evaluate((e) => (e as HTMLElement).innerText)).toBe('one\ntwo\nthree');
    const tops = await body.evaluate((e) => {
      const at = (word: string) => {
        const walk = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          const i = n.textContent!.indexOf(word);
          if (i < 0) continue;
          const range = document.createRange();
          range.setStart(n, i);
          range.setEnd(n, i + word.length);
          return range.getBoundingClientRect().top;
        }
        return NaN;
      };
      return [at('one'), at('two'), at('three')];
    });
    expect(tops[2] - tops[1]).toBeGreaterThan(tops[1] - tops[0] + 4);

    await openChat(page, width);
    const field = page.getByRole('textbox', { name: 'Write a message' });
    await field.fill(text);
    await field.press('Control+Enter');
    await expect(page.locator('.hk-morph-ghost')).toHaveCount(0);
    expect(await page.locator('.turn--me .turn-text').evaluate((e) => (e as HTMLElement).innerText)).toBe('one\ntwo\nthree');
  });
}

// Typed text that differs from what the bubble shows, with no styled words: the
// flying copy must still show the bubble's words, or they jump on landing.
test('the flying copy of a multi-line send matches the bubble', async ({ page }) => {
  await openMessage(page, 1280, {});
  await openRow(page);
  const field = page.getByRole('textbox', { name: 'Write a message' });
  await field.fill('one\ntwo\n\n- three');
  await field.press('Control+Enter');
  await expect(page.locator('.hk-morph-ghost')).toHaveText('one\ntwo\n• three', { useInnerText: true });
  await expect(page.locator('.hk-morph-ghost')).toHaveCount(0);
  await expect(page.locator('.turn--me .turn-text')).toHaveText('one\ntwo\n• three', { useInnerText: true });
});

test('the FYI digest card shows Markdown, with nothing to tap inside it', async ({ page }) => {
  await control(page, 'reset');
  await control(page, 'send', { chat: true, message: { sender_id: 'agent:news', message_id: 'd', title: 'Digest', message_type: 'fyi',
    body: 'FYI Digest:\n## Build\n- **shipped** [notes](https://a.b/n)\nhttps://a.b/x' } });
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto('/inbox#preview');
  const preview = page.locator('.fyi-summary .fyi-preview');
  await expect(preview).toHaveText('Build\n• shipped notes\nhttps://a.b/x', { useInnerText: true });
  await expect(preview.locator('strong')).toHaveText(['Build', 'shipped']);
  await expect(preview.locator('a')).toHaveCount(0);
});

const shown = (page: Page, scope: string) => page.locator(scope).first().evaluate((e) => (e as HTMLElement).innerText);

for (const width of [390, 1280]) {
  test(`a single break inside a quote keeps the bar, and a list item's next line stays with it, at ${width}px`, async ({ page }) => {
    const text = '> first\n> second\nlazy\n\n- item\n  more\n- next';
    const lines = '▏ first\n▏ second\n▏ lazy\n• item\nmore\n• next';
    await openMessage(page, width, { body: text });
    expect(await page.getByTestId('row').filter({ hasText: 'A bold title' }).locator('.row-body').evaluate((e) => (e as HTMLElement).innerText)).toBe(lines);
    await openRow(page);
    expect(await shown(page, '.msg-body')).toBe(lines);
    // In the body "more" follows its item without the gap that starts a new line of its own.
    const tops = await page.locator('.msg-body .md-line').evaluateAll((all) => all.map((e) => ({ text: e.textContent, height: e.getBoundingClientRect().height })));
    const item = tops.find((t) => t.text === '• item\nmore')!;
    expect(item.height).toBeGreaterThan(tops.find((t) => t.text === '• next')!.height * 1.5);
    await openChat(page, width);
    const field = page.getByRole('textbox', { name: 'Write a message' });
    await field.fill(text);
    await field.press('Control+Enter');
    await expect(page.locator('.hk-morph-ghost')).toHaveCount(0);
    expect(await shown(page, '.turn--me .turn-text')).toBe(lines);
  });

  test(`grouped questions show their line breaks, asked and answered, at ${width}px`, async ({ page }) => {
    const question = 'Which day?\nPick one:\n\n- soon\n- later\n\n> from the plan\n> page two';
    const lines = 'Which day?\nPick one:\n• soon\n• later\n▏ from the plan\n▏ page two';
    await control(page, 'reset');
    await control(page, 'send', { message: { sender_id: 'agent:ops', message_id: 'g', title: 'Zebra\nlines', message_type: 'request',
      answer_ui: { schema: 'attention-client.choice-groups/1', groups: [
        { id: 'day', question, actions: [{ id: 'tue', label: 'Tuesday', kind: 'value', value: 'tue' }] },
      ] } } });
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/inbox');
    await page.getByTestId('row').filter({ hasText: 'Zebra' }).click();
    expect(await shown(page, '.cg-question')).toBe(lines);
    // A title keeps reading a break as a space.
    expect(await shown(page, '.msg-title')).toBe('Zebra lines');
    await page.getByRole('radio', { name: 'Tuesday' }).click();
    await page.getByRole('button', { name: 'Send answer' }).click();
    await expect(page.getByTestId('answered')).toBeVisible();
    expect(await shown(page, '.an-groups dt')).toBe(lines);
  });
}

// Addresses with Markdown right against them; expected words and links are the
// app's own output.
const U = 'https://a.b/c';
const V = 'https://a.b/d';
const TIGHT: [string, string, string[]][] = [
  [`see [docs](${U})'s intro`, "see docs's intro", [U]],
  [`[docs](${U})—and`, 'docs—and', [U]],
  [`[PR](${U})/[CI](${V})`, 'PR/CI', [U, V]],
  [`[a](${U}),[b](${V})`, 'a,b', [U, V]],
  [`[1](${U})[2](${V})`, '12', [U, V]],
  [`|h|i|\n|-|-|\n|[a](${U})|ok|`, 'h\ni\na\nok', [U]],
  [`|h|i|\n|-|-|\n|${U}|fail|`, `h\ni\n${U}\nfail`, [U]],
  [`_Source: ${U}_`, `Source: ${U}`, [U]],
  [`*Source: ${U}*`, `Source: ${U}`, [U]],
  [`__Source: ${U}__`, `Source: ${U}`, [U]],
  [`_see [d](${U})_`, 'see d', [U]],
  [`_${U}_`, U, [U]],
  ['https://a.b/__init__/x', 'https://a.b/__init__/x', ['https://a.b/__init__/x']],
  ['https://a.b/x_ y', 'https://a.b/x_ y', ['https://a.b/x_']],
  ['_a_ https://a.b/x_', 'a https://a.b/x_', ['https://a.b/x_']],
  ['https://a.b/x|y', 'https://a.b/x|y', ['https://a.b/x|y']],
  [`\`${U}\`,\`${V}\``, `${U},${V}`, [U, V]],
  ['[x](https://a.b/?a=1&amp;b=2)', 'x', ['https://a.b/?a=1&b=2']],
  [`[${U}][1]\n\n[1]: ${V}`, U, [V]],
  ['[a](https://a.b/x_(y))z', 'az', ['https://a.b/x_(y)']],
];
for (const width of [390, 1280]) {
  test(`Markdown right against an address, at ${width}px`, async ({ page }) => {
    await openMessage(page, width, { body: 'start' });
    await openRow(page);
    await openChat(page, width);
    for (const [source] of TIGHT) await control(page, 'reply', { sender_id: 'agent:ops', message_id: 'md', text: source });
    const turns = page.locator('.turn:not(.turn--me) .turn-text');
    await expect(turns).toHaveCount(TIGHT.length);
    // Polled: an arriving message is hidden, and reads as empty, until it lands.
    await expect.poll(() => turns.evaluateAll((all) => all.map((e) => [(e as HTMLElement).innerText, [...e.querySelectorAll('a')].map((a) => a.getAttribute('href'))])))
      .toEqual(TIGHT.map(([, words, links]) => [words, links]));
    await expect(turns.filter({ hasText: 'Source:' }).locator('em')).toHaveCount(2);
  });
}
