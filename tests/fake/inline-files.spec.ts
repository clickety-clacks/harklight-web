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
  await field(page).fill('Here it is\n\n![shot \\[1\\].png](attachment:2 "Screenshot")');
  // The file before it goes: the reference follows its file and keeps its title.
  await page.locator('.pending-files .file', { hasText: 'first.txt' }).getByRole('button', { name: 'Remove' }).click();
  await expect(field(page)).toHaveValue('Here it is\n\n![shot \\[1\\].png](attachment:1 "Screenshot")');
  await page.getByRole('button', { name: 'Send message' }).click();
  const turn = page.locator('.turns .turn--me').filter({ hasText: 'Here it is' });
  await expect(turn.getByRole('img', { name: 'shot [1].png' })).toBeVisible();
  const state = await (await page.request.post('/__fake/state')).json();
  expect(state.lastDiscussion.text).toBe('Here it is\n\n![shot \\[1\\].png](attachment:1 "Screenshot")');
});

test('off: the composer offers no placement', async ({ page }) => {
  await send(page);
  await openMessage(page);
  await page.locator('.composer input[type=file]').setInputFiles({ name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('1') });
  await expect(page.locator('.pending-files .file')).toHaveCount(1);
  await expect(page.getByRole('button', { name: /^Place/ })).toHaveCount(0);
});


test('on: an inherited file stays listed and cannot satisfy a revision marker', async ({ page }) => {
  await control(page, 'inline-files');
  await control(page, 'send', {
    message: { sender_id: 'agent:files', message_id: 'placed', title: 'Placed files',
      message_type: 'request', body: '[Current](attachment:1)\n\n[Earlier](attachment:2)' },
    files: [files[1], files[2]],
  });
  // Item.files has the current prefix followed by an inherited form file.
  await page.route('**/v2/items/*/revisions/1', async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    json.revision.files = json.revision.files.slice(0, 1);
    await route.fulfill({ response, json });
  });
  await openMessage(page);
  const detail = page.locator('.detail-body');
  await expect(detail.locator('.placed')).toHaveText(/plan\.pdf/);
  await expect(detail.locator('.placed-missing')).toHaveText('Earlier (attachment not available)');
  await expect(detail.locator('.files .file')).toHaveText(/spare\.txt/);
});

for (const payer of [true, false]) {
  test(`a quota refusal keeps the Chat draft and allows retry (${payer ? 'upload, payer' : 'commit, member'})`, async ({ page }) => {
    await control(page, 'inline-files');
    await send(page);
    const url = payer ? '**/v2/files' : '**/v2/items/*/replies';
    const billingUrl = '/account/billing?account=fixture';
    const quota = {
      error: 'storage_quota_exceeded',
      message: payer ? 'Attachment storage is full.' : 'Attachment storage is full. Contact your team admin.',
      allowance_bytes: 10, used_bytes: 10, reserved_bytes: 0, retryable: true,
      ...(payer ? { billing_url: billingUrl } : {}),
    };
    const attempts: { key: string; body: Buffer | null }[] = [];
    let full = true;
    await page.route(url, async (route) => {
      attempts.push({ key: route.request().headers()['idempotency-key'], body: route.request().postDataBuffer() });
      if (full) await route.fulfill({ status: 409, json: quota });
      else await route.continue();
    });

    await openMessage(page);
    await field(page).fill('Keep this draft');
    await page.locator('.composer input[type=file]').setInputFiles({ name: 'draft.txt', mimeType: 'text/plain', buffer: Buffer.from('draft') });
    await page.getByRole('button', { name: 'Place draft.txt in message' }).click();
    await page.getByRole('button', { name: 'Send message' }).click();
    const turn = page.locator('.turn--me').filter({ hasText: 'Keep this draft' });
    await expect(turn.getByText(quota.message, { exact: false })).toBeVisible();
    await expect(turn.locator('.file')).toHaveText(/draft\.txt/);
    const billing = turn.getByRole('link', { name: 'Plan and billing' });
    if (payer) await expect(billing).toHaveAttribute('href', billingUrl);
    else await expect(billing).toHaveCount(0);
    expect(attempts).toHaveLength(1);

    full = false;
    await turn.getByRole('button', { name: 'Retry' }).click();
    await expect(turn.locator('.placed .file')).toHaveText(/draft\.txt/);
    await expect.poll(async () => {
      const state = await (await page.request.post('/__fake/state')).json();
      return state.lastDiscussion?.text;
    }).toBe('Keep this draft\n\n![draft.txt](attachment:1)');
    await expect(turn.getByRole('button', { name: 'Retry' })).toHaveCount(0);
    expect(attempts).toHaveLength(2);
    expect(attempts[1]).toEqual(attempts[0]);
    expect(attempts[0].key).toBeTruthy();
    const state = await (await page.request.post('/__fake/state')).json();
    expect(state.v2Uploads).toHaveLength(1);
  });
}
