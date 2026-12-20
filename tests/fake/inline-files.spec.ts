import { expect, test, type Page } from '@playwright/test';

const control = (page: Page, action: string, body: object = {}) => page.request.post(`/__fake/${action}`, { data: body });
const field = (page: Page) => page.getByRole('textbox', { name: 'Write a message' });
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWmLAwAAAABJRU5ErkJggg==';
const files = [
  { name: 'chart.png', fixtureBytesBase64: PNG },
  { name: 'plan.pdf', fixtureBytesBase64: 'cGxhbgo=' },
  { name: 'spare.txt', fixtureBytesBase64: 'c3BhcmUK' },
];
const body = 'Before the chart.\n\n![The chart](attachment:1)\n\nBetween.\n\n[The plan](attachment:2)\n\nNot placed:\n![same line](attachment:2)\n\nSee [inline](attachment:1) too.\n\n![Gone](attachment:9)\n\nAfter.';

async function send(page: Page) {
  await control(page, 'send', {
    message: { sender_id: 'agent:files', message_id: 'placed', title: 'Placed files', message_type: 'request', body },
    files,
  });
}

async function openMessage(page: Page) {
  await page.goto('/inbox');
  await page.getByTestId('row').filter({ hasText: 'Placed files' }).first().click();
  await expect(page.locator('.detail .msg-title')).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await control(page, 'reset');
});

test('on: files stand where the message places them, the rest stay listed', async ({ page }) => {
  await control(page, 'inline-files');
  await send(page);
  await openMessage(page);
  const detail = page.locator('.detail-body');

  const picture = detail.getByRole('img', { name: 'The chart' });
  await expect(picture).toBeVisible();
  expect(await picture.evaluate((el: HTMLImageElement) => el.src.startsWith('blob:') && el.naturalWidth)).toBe(1);
  // In order: text, picture, text, document card, text, fallback, text, the unplaced file.
  await expect(detail).toHaveText(/Before the chart\..*chart\.png.*Between\..*plan\.pdf.*Not placed:.*same line.*See inline too\..*Gone \(attachment not available\).*After\..*spare\.txt/s);
  await expect(detail.locator('.file')).toHaveCount(3);
  await expect(detail.locator('.files .file')).toHaveText(/spare\.txt/);
  await expect(detail.locator('a[href^="attachment:"]')).toHaveCount(0);

  const saved = page.waitForEvent('download');
  await detail.locator('.placed', { hasText: 'plan.pdf' }).getByRole('link', { name: 'Download' }).click();
  expect((await saved).suggestedFilename()).toBe('plan.pdf');
});

for (const [name, state] of [['the flag is off', { flag: false }], ['the Server does not offer it', { server: false }]] as const) {
  test(`off when ${name}: text and file rows are as before`, async ({ page }) => {
    await control(page, 'inline-files', state);
    await send(page);
    await openMessage(page);
    const detail = page.locator('.detail-body');
    await expect(detail.locator('.files .file')).toHaveCount(3);
    await expect(detail.locator('.msg-body')).toContainText('The chart');
    await expect(detail.locator('.placed, .placed-missing')).toHaveCount(0);
    await expect(detail.getByRole('img', { name: 'The chart' })).toHaveCount(0);
  });
}

test('on: a Chat entry places its own files', async ({ page }) => {
  await control(page, 'inline-files');
  await send(page);
  await control(page, 'reply', {
    sender_id: 'agent:files', message_id: 'placed',
    text: 'Newer chart:\n\n![Newer](attachment:1)',
    files: [{ name: 'newer.png', fixtureBytesBase64: PNG }],
  });
  await openMessage(page);
  const turn = page.locator('.turns .turn').filter({ hasText: 'Newer chart' });
  await expect(turn.getByRole('img', { name: 'Newer' })).toBeVisible();
  await expect(turn.locator('.file')).toHaveText(/newer\.png/);
});

test('on: the composer places a file, renumbers on removal, and the sent turn draws it', async ({ page }) => {
  await control(page, 'inline-files');
  await send(page);
  await openMessage(page);
  await field(page).fill('Here it is');
  const png = Buffer.from(PNG, 'base64');
  await page.locator('.composer input[type=file]').setInputFiles([
    { name: 'first.txt', mimeType: 'text/plain', buffer: Buffer.from('1') },
    { name: 'shot [1].png', mimeType: 'image/png', buffer: png },
  ]);
  await field(page).press('End');
  await page.getByRole('button', { name: 'Place shot [1].png in message' }).click();
  await expect(field(page)).toHaveValue('Here it is\n\n![shot \\[1\\].png](attachment:2)');
  // The file before it goes: the reference follows its file.
  await page.locator('.pending-files .file', { hasText: 'first.txt' }).getByRole('button', { name: 'Remove' }).click();
  await expect(field(page)).toHaveValue('Here it is\n\n![shot \\[1\\].png](attachment:1)');
  await page.getByRole('button', { name: 'Send message' }).click();
  const turn = page.locator('.turns .turn--me').filter({ hasText: 'Here it is' });
  await expect(turn.getByRole('img', { name: 'shot [1].png' })).toBeVisible();
  const state = await (await page.request.post('/__fake/state')).json();
  expect(state.lastDiscussion.text).toBe('Here it is\n\n![shot \\[1\\].png](attachment:1)');
});

test('off: the composer offers no placement', async ({ page }) => {
  await send(page);
  await openMessage(page);
  await page.locator('.composer input[type=file]').setInputFiles({ name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('1') });
  await expect(page.locator('.pending-files .file')).toHaveCount(1);
  await expect(page.getByRole('button', { name: /^Place/ })).toHaveCount(0);
});
