import { expect, test, type Page } from '@playwright/test';

// Spacing: a sent bubble has the same room under it whatever ends it, and the
// answer controls stand a step further from the message than its blocks do
// from each other.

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

for (const [size, width] of [['desktop', 1400], ['phone', 390]] as const) {
  for (const [control, answer_ui, name] of [['Seen button', SEEN, 'seen-under'], ['choices', OK, 'choices']] as const) {
    test(`${size}: the ${control} stands a step below the message`, async ({ page }) => {
      await open(page, width, answer_ui);
      await expect(page.locator(`.detail-body > .${name}`)).toBeVisible();
      for (const b of await gaps(page)) expect(b.gap, b.name).toBe(b.name.includes(name) ? 16 : 12);
      await page.screenshot({ path: `test-results/screens/spacing-${size}-${name}.png` });
    });
  }

  test(`${size}: a sent bubble has the same space below whatever ends it`, async ({ page }) => {
    await open(page, width, OK);
    if (!(await page.locator('.compose-field').isVisible())) await page.getByRole('button', { name: /Chat/ }).first().click();
    const field = page.locator('.compose-field');
    const bubble = (text: string) => page.locator('.turn--me[data-turn]').filter({ hasText: text });
    const send = async (text: string) => {
      await field.fill(text);
      await field.press('Enter');
      await expect(bubble(text.split('\n')[0])).toBeVisible();
    };
    await send('Plain words');
    // A code block that ends in an empty line adds no empty line to the bubble.
    await send('Tidy\n\n```\nrun\n```');
    await send('Loose\n\n```\nrun\n\n```');
    await field.fill('Attached');
    await page.locator('input[type=file]').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hi') });
    await field.press('Enter');
    await expect(bubble('Attached')).toBeVisible();

    // Border to the last thing in the bubble.
    const below = (text: string) => bubble(text).evaluate((el) => Math.round(el.getBoundingClientRect().bottom - el.lastElementChild!.getBoundingClientRect().bottom));
    const height = async (text: string) => (await bubble(text).boundingBox())!.height;
    expect(await height('Loose')).toBe(await height('Tidy'));
    // A status line ends it.
    for (const text of ['Plain words', 'Attached']) await expect.poll(() => below(text)).toBe(11);

    // No receipt expected, so no status line: words or a file end it.
    for (const text of ['Plain words', 'Attached']) await fake(page, 'delivery', { text, delivery: { receipt_expected: false } });
    await page.goto('/inbox');
    await page.getByTestId('row').filter({ hasText: 'Rota' }).first().click();
    if (!(await page.locator('.compose-field').isVisible())) await page.getByRole('button', { name: /Chat/ }).first().click();
    for (const text of ['Plain words', 'Attached']) await expect(bubble(text).locator('.turn-st')).toHaveCount(0);
    // Words bring their own line spacing; a file has none.
    expect(await below('Plain words')).toBe(9);
    expect(await below('Attached')).toBe(15);
    await page.screenshot({ path: `test-results/screens/spacing-${size}-bubbles.png` });
  });
}
