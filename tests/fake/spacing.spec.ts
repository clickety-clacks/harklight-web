import { expect, test, type Locator, type Page } from '@playwright/test';

// Spacing: what is seen in a sent bubble is equally far from its top and its
// bottom whatever ends it and whatever the line spacing, and the answer controls stand a step further from the message than its blocks do
// from each other.

test.use({ deviceScaleFactor: 2 });

const fake = (page: Page, what: string, data: unknown = {}) => page.request.post(`/__fake/${what}`, { data });
const SEEN = { schema: 'attention-client.actions/1', actions: [{ id: 'seen', label: 'Seen', kind: 'value', value: 'seen' }] };
const OK = { schema: 'attention-client.actions/1', actions: [{ id: 'ok', label: 'OK', kind: 'value', value: 'ok' }] };

async function open(page: Page, width: number, answer_ui: unknown) {
  await page.setViewportSize({ width, height: 844 });
  await fake(page, 'reset');
  await fake(page, 'clear');
  await fake(page, 'send', { chat: true, message: { sender_id: 'agent:ops', message_id: 'gap-1', title: 'Rota', body: 'The rota changes on Monday.', message_type: 'request', answer_ui } });
  await page.goto('/inbox');
  await page.getByTestId('row').filter({ hasText: 'Rota' }).click();
}

/** The space above each block of the open message, by its class. */
const gaps = (page: Page) => page.locator('.detail-body').evaluate((body) => {
  const blocks = [...body.children].map((el) => ({ name: el.className, box: el.getBoundingClientRect() })).filter((b) => b.box.height);
  return blocks.slice(1).map((b, i) => ({ name: b.name, gap: Math.round(b.box.top - blocks[i].box.bottom) }));
});

/** The first and last inked rows, in page px, of one letter of the page. */
async function inkRows(page: Page, letter: { x: number; y: number; width: number; height: number }) {
  const clip = { x: letter.x, y: Math.floor(letter.y) - 3, width: letter.width, height: Math.ceil(letter.height) + 7 }; // whole px, or the picture is shifted
  const shot = (await page.screenshot({ clip, animations: 'disabled' })).toString('base64');
  const rows = await page.evaluate(async (data) => {
    const img = new Image();
    img.src = `data:image/png;base64,${data}`;
    await img.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height });
    const g = canvas.getContext('2d')!;
    g.drawImage(img, 0, 0);
    const px = g.getImageData(0, 0, img.width, img.height).data;
    const inked: number[] = [];
    for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
      const i = (y * img.width + x) * 4;
      if (Math.abs(px[i] - px[0]) + Math.abs(px[i + 1] - px[1]) + Math.abs(px[i + 2] - px[2]) > 60) { inked.push(y); break; }
    }
    return { top: inked[0], bottom: inked[inked.length - 1] + 1, scale: img.height };
  }, shot);
  const px = clip.height / rows.scale;
  return { top: clip.y + rows.top * px, bottom: clip.y + rows.bottom * px };
}

/** What is seen above and below in a bubble: its top edge to the capitals of
 * the first line, and the baseline of the last line (or the file's box) to its
 * bottom edge. The last line must start with a letter that has no descender. */
async function seenSpace(page: Page, bubble: Locator) {
  await bubble.scrollIntoViewIfNeeded();
  const at = await bubble.evaluate((el) => {
    const letter = (within: Element, last: boolean) => {
      const walker = document.createTreeWalker(within, NodeFilter.SHOW_TEXT, (n) => (n.textContent!.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP));
      let node = walker.nextNode()!;
      while (last) {
        const next = walker.nextNode();
        if (!next) break;
        node = next;
      }
      const range = document.createRange();
      const start = node.textContent!.search(/\S/);
      range.setStart(node, start);
      range.setEnd(node, start + 1);
      return range.getBoundingClientRect().toJSON();
    };
    const end = el.lastElementChild!;
    const lines = end.querySelectorAll('.md-line');
    return {
      box: el.getBoundingClientRect().toJSON(),
      first: letter(el.firstElementChild!, false),
      last: end.classList.contains('file') ? null : letter(lines.length ? lines[lines.length - 1] : end, !end.classList.contains('turn-st')),
      file: end.classList.contains('file') ? end.getBoundingClientRect().bottom : null,
    };
  });
  const above = (await inkRows(page, at.first)).top - at.box.top;
  const below = at.box.bottom - (at.file ?? (await inkRows(page, at.last!)).bottom);
  return { above, below };
}

for (const [size, width] of [['desktop', 1400], ['phone', 390]] as const) {
  for (const [control, answer_ui, name] of [['Seen button', SEEN, 'seen-under'], ['choices', OK, 'choices']] as const) {
    test(`${size}: the ${control} stands a step below the message`, async ({ page }) => {
      await open(page, width, answer_ui);
      await expect(page.locator(`.detail-body > .${name}`)).toBeVisible();
      for (const b of await gaps(page)) expect(b.gap, b.name).toBe(b.name.includes(name) ? 16 : 12);
      await page.screenshot({ path: `test-results/screens/spacing-${size}-${name}.png` });
    });
  }

  // The second round stretches the lines, as a font with other metrics would.
  for (const [spacing, css] of [['the usual line spacing', ''], ['looser line spacing', '.turn > *, .turn .md-line { line-height: 2.4 !important; }']] as const) {
    test(`${size}: a sent bubble is seen evenly spaced with ${spacing}`, async ({ page }) => {
      await open(page, width, OK);
      const chat = async () => {
        if (!(await page.locator('.compose-field').isVisible())) await page.getByRole('button', { name: /Chat/ }).first().click();
        if (css) await page.addStyleTag({ content: css });
      };
      await chat();
      const field = page.locator('.compose-field');
      const bubble = (text: string) => page.locator('.turn--me').filter({ hasText: text });
      const even = async (text: string) => {
        await expect.poll(async () => {
          const { above, below } = await seenSpace(page, bubble(text));
          return Math.abs(above - below) <= 1 ? 'even' : `${above} above, ${below} below`;
        }, { message: text }).toBe('even');
      };
      const send = async (text: string) => {
        await field.fill(text);
        await field.press('Enter');
        await expect(page.locator('.turn--me[data-turn]').filter({ hasText: text.split('\n')[0] })).toBeVisible();
      };
      await send('Plain words');
      // A code block ending in an empty line, or one of spaces, adds none.
      await send('Tidy\n\n```\nrun\n```');
      await send('Loose\n\n```\nrun\n\n```');
      await send('Spaced\n\n```\nrun\n   \n```');
      await field.fill('Attached');
      await page.locator('input[type=file]').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hi') });
      await field.press('Enter');
      await expect(page.locator('.turn--me[data-turn]').filter({ hasText: 'Attached' })).toBeVisible();

      const height = async (text: string) => (await bubble(text).boundingBox())!.height;
      expect(await height('Loose')).toBe(await height('Tidy'));
      expect(await height('Spaced')).toBe(await height('Tidy'));
      // A status line ends it.
      for (const text of ['Plain words', 'Tidy', 'Attached']) await even(text);

      // No receipt expected, so no status line: words, code or a file end it.
      for (const text of ['Plain words', 'Tidy\n\n```\nrun\n```', 'Attached']) await fake(page, 'delivery', { text, delivery: { receipt_expected: false } });
      await page.goto('/inbox');
      await page.getByTestId('row').filter({ hasText: 'Rota' }).first().click();
      await chat();
      for (const text of ['Plain words', 'Tidy', 'Attached']) {
        await expect(bubble(text).locator('.turn-st')).toHaveCount(0);
        await even(text);
      }
      await page.screenshot({ path: `test-results/screens/spacing-${size}-bubbles.png` });
    });
  }
}
