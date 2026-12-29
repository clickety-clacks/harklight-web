import { expect, test, type Page } from '@playwright/test';

const control = (page: Page, path: string, data: unknown = {}) => page.request.post(`/__fake/${path}`, { data }).then(r => r.json());
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=', 'base64');
const image = { name: 'note.png', mimeType: 'image/png', buffer: png };
async function open(page: Page) {
  await control(page, 'reset');
  await control(page, 'choice-notes', { on: true });
  await page.goto('/inbox');
  await page.getByTestId('row').filter({ hasText: 'Which hotel should I book for Lisbon?' }).first().click();
}
async function paste(page: Page, label: string) {
  await page.getByRole('textbox', { name: label, exact: true }).evaluate((el, bytes) => {
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([new Uint8Array(bytes)], 'pasted.png', { type: 'image/png' }));
    el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }));
  }, [...png]);
}
async function staged(page: Page) {
  await expect(page.getByText('Uploading files…', { exact: true })).toHaveCount(0);
  await expect.poll(async () => (await control(page, 'state')).v2Uploads?.length ?? 0).toBeGreaterThan(0);
}

test('choice with note stages a file, submits top-level ids and displays the image after reload', async ({ page }) => {
  await open(page);
  await page.getByRole('radio', { name: /^Hotel Avenida/ }).click();
  await page.getByRole('textbox', { name: 'Add a note' }).fill('See photo');
  await page.locator('.answer-files input[type=file]').setInputFiles(image);
  await staged(page);
  await expect(page.locator('.answer-files img')).toBeVisible();
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(page.getByTestId('answered')).toContainText('See photo');
  const body = (await control(page, 'state')).answerFrames.at(-1).body;
  expect(body.choice).toBeTruthy();
  expect(body.comment).toBe('See photo');
  expect(body.file_ids).toHaveLength(1);
  await expect(page.getByTestId('answered').getByRole('img', { name: 'note.png', exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole('tab', { name: 'Replied', exact: true }).click();
  await page.getByTestId('row').filter({ hasText: 'Which hotel should I book for Lisbon?' }).first().click();
  await expect(page.getByTestId('answered')).toContainText('note.png');
  await page.getByTestId('answered').getByRole('button', { name: 'Download' }).click();
});

test('paste into note uploads immediately and removal omits file_ids on submit', async ({ page }) => {
  await open(page);
  await page.getByRole('radio', { name: /^Hotel Avenida/ }).click();
  await paste(page, 'Add a note');
  await staged(page);
  await expect(page.locator('.answer-files img')).toBeVisible();
  await page.locator('.answer-files').getByRole('button', { name: 'Remove' }).click();
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(page.getByTestId('answered')).toBeVisible();
  expect((await control(page, 'state')).answerFrames.at(-1).body).not.toHaveProperty('file_ids');
});

test('written Reply sends comment with files and no choice', async ({ page }) => {
  await open(page);
  await page.getByRole('radio', { name: 'Other', exact: true }).click();
  await page.getByRole('textbox', { name: 'Other', exact: true }).fill('My reply');
  await page.locator('.answer-files input[type=file]').setInputFiles({ name: 'details.txt', mimeType: 'text/plain', buffer: Buffer.from('details') });
  await staged(page);
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(page.getByTestId('answered')).toContainText('details.txt');
  const body = (await control(page, 'state')).answerFrames.at(-1).body;
  expect(body.comment).toBe('My reply');
  expect(body).not.toHaveProperty('choice');
  expect(body.file_ids).toHaveLength(1);
});

for (const mode of ['picker', 'paste']) test(`Chat ${mode} attaches an image and displays it on the submitted reply`, async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await open(page);
  if (mode === 'picker') await page.locator('.composer input[type=file]').setInputFiles(image);
  else { await paste(page, 'Write a message'); await staged(page); }
  await expect(page.locator('.pending-files img')).toBeVisible();
  await page.getByRole('textbox', { name: 'Write a message' }).fill('Here is the image');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.locator('.turn--me').filter({ hasText: 'Here is the image' })).toContainText(mode === 'picker' ? 'note.png' : 'pasted.png');
  await expect(page.locator('.turn--me img')).toBeVisible();
});

test('attachments off prevents note and Chat paste uploads', async ({ page }) => {
  await control(page, 'reset');
  await control(page, 'attachments', { on: false });
  await control(page, 'choice-notes', { on: true });
  await page.goto('/inbox');
  await page.getByTestId('row').filter({ hasText: 'Which hotel should I book for Lisbon?' }).first().click();
  await page.getByRole('radio', { name: /^Hotel Avenida/ }).click();
  await paste(page, 'Add a note');
  await paste(page, 'Write a message');
  await expect(page.locator('.answer-files')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Attach a file', exact: true })).toHaveCount(0);
  expect((await control(page, 'state')).v2Uploads ?? []).toHaveLength(0);
});

test('Retry keeps the uploaded handle and answer key; editing can remove it', async ({ page }) => {
  await open(page);
  await page.getByRole('radio', { name: /^Hotel Avenida/ }).click();
  await page.getByRole('textbox', { name: 'Add a note' }).fill('See photo');
  await paste(page, 'Add a note');
  await staged(page);
  await control(page, 'fail-answers', { on: true });
  await page.getByRole('button', { name: 'Send answer' }).click();
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Retry', exact: true })).toBeVisible();
  const frames = (await control(page, 'state')).answerFrames;
  expect(frames.at(-1)).toEqual(frames.at(-2));
  await control(page, 'fail-answers', { on: false });
  await page.locator('.answer-files').getByRole('button', { name: 'Remove' }).click();
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(page.getByTestId('answered')).toBeVisible();
  const state = await control(page, 'state');
  expect(state.answerFrames.at(-1).body).not.toHaveProperty('file_ids');
  expect(state.answerFrames.at(-1).op_id).not.toBe(frames.at(-1).op_id);
  expect(state.v2Uploads).toHaveLength(1);
});

for (const target of ['answer', 'Chat'] as const) test(`${target} Send stays disabled while a file uploads, and removal discards the late handle`, async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/v2/files', async route => { await gate; await route.continue(); });
  await open(page);
  if (target === 'answer') await page.getByRole('radio', { name: /^Hotel Avenida/ }).click();
  await paste(page, target === 'answer' ? 'Add a note' : 'Write a message');
  const send = page.getByRole('button', { name: target === 'answer' ? 'Send answer' : 'Send message' });
  await expect(send).toBeDisabled();
  const discarded = page.waitForRequest(r => r.method() === 'DELETE' && new URL(r.url()).pathname.startsWith('/v2/files/'));
  await page.locator(target === 'answer' ? '.answer-files' : '.pending-files').getByRole('button', { name: 'Remove' }).click();
  release();
  await discarded;
  await expect(page.locator(target === 'answer' ? '.answer-files img' : '.pending-files img')).toHaveCount(0);
});

test('Chat reopened during paste upload resumes one upload and preserves the current draft', async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let uploads = 0;
  await page.route('**/v2/files', async route => { uploads++; await gate; await route.continue(); });
  await page.setViewportSize({ width: 390, height: 800 });
  await open(page);
  const openChat = () => page.locator('.detail').getByRole('button', { name: /^Chat/ }).first().click();
  await openChat();
  await page.getByRole('textbox', { name: 'Write a message' }).fill('Before closing');
  await paste(page, 'Write a message');
  await expect(page.getByRole('button', { name: 'Send message' })).toBeDisabled();
  await expect.poll(() => uploads).toBe(1);
  await page.getByRole('button', { name: 'Close chat' }).click();
  await openChat();
  await expect(page.getByRole('button', { name: 'Send message' })).toBeDisabled();
  await page.getByRole('textbox', { name: 'Write a message' }).fill('After reopening');
  release();
  await expect(page.getByRole('button', { name: 'Send message' })).toBeEnabled();
  await expect(page.getByRole('textbox', { name: 'Write a message' })).toHaveValue('After reopening');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.locator('.turn--me').filter({ hasText: 'After reopening' })).toContainText('pasted.png');
  expect(uploads).toBe(1);
  expect((await control(page, 'state')).v2Uploads).toHaveLength(1);
  await page.getByRole('button', { name: 'Close chat' }).click();
  await openChat();
  await expect(page.getByRole('textbox', { name: 'Write a message' })).toHaveValue('');
  await expect(page.locator('.pending-files')).toHaveCount(0);
});

test('abandoning an answer draft discards its staged file', async ({ page }) => {
  await open(page);
  await page.getByRole('radio', { name: /^Hotel Avenida/ }).click();
  await paste(page, 'Add a note');
  await staged(page);
  const discarded = page.waitForRequest(r => r.method() === 'DELETE' && new URL(r.url()).pathname.startsWith('/v2/files/'));
  await page.getByTestId('row').filter({ hasText: 'Production deploy failed' }).first().click();
  await discarded;
});

test('pasted Chat image uses the same upload cap as the picker', async ({ page }) => {
  await open(page);
  await page.getByRole('textbox', { name: 'Write a message' }).evaluate(el => {
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([new Uint8Array(2000001)], 'large.png', { type: 'image/png' }));
    el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }));
  });
  await expect(page.getByRole('alert')).toContainText('large.png is larger than');
  expect((await control(page, 'state')).v2Uploads ?? []).toHaveLength(0);
  await expect(page.locator('.pending-files')).toHaveCount(0);
});

test('shared Request answer displays files and downloads shared file handles in its connection scope', async ({ page }) => {
  await control(page, 'reset');
  await control(page, 'shared-messages', { on: true, viewer: 'answerer' });
  const speaker = { kind: 'person', id: 'fixture-lee', display_name: 'Lee' };
  const requests: string[] = [];
  await page.route('**/v2/files/shared-file_photo', async route => {
    requests.push(route.request().headers()['harklight-features']);
    await route.fulfill({ contentType: 'application/octet-stream', body: png });
  });
  await control(page, 'send', {
    message: { sender_id: 'example:files', message_id: 'shared-answer', title: 'Shared answer files', message_type: 'request',
      answer_ui: { schema: 'attention-client.actions/1', actions: [{ id: 'yes', kind: 'value', label: 'Yes', value: 'yes' }] } },
    shared: { shared_id: 'shared-answer-files', can_answer: false, chat_writable: true, answer_policy: { kind: 'everyone' }, members: [],
      answers: [{ person_id: speaker.id, terminal: { state: 'answered', answer_id: 'shared-answer', speaker, at_ms: 1,
        answer: { kind: 'choice', id: 'yes', label: 'Yes', note: 'Shared photo' },
        files: [{ file_id: 'shared-file_photo', name: 'shared.png', size: png.length, sha256: 'a'.repeat(64), content_type: 'image/png' }] } }] },
  });
  await page.goto('/inbox');
  await page.getByTestId('row').filter({ hasText: 'Shared answer files' }).click();
  const card = page.getByTestId('answered');
  await expect(card).toContainText('Answered by Lee');
  await expect(card.getByRole('img', { name: 'shared.png', exact: true })).toBeVisible();
  const downloaded = page.waitForEvent('download');
  await card.getByRole('button', { name: 'Download' }).click();
  expect((await downloaded).suggestedFilename()).toBe('shared.png');
  expect(requests.length).toBeGreaterThanOrEqual(2);
  expect(requests.every(features => features === 'shared_messages')).toBe(true);
});

test('a failed No comment clears discarded files before a later choice', async ({ page }) => {
  await open(page);
  await page.getByRole('radio', { name: /^Hotel Avenida/ }).click();
  await paste(page, 'Add a note');
  await staged(page);
  await control(page, 'fail-answers', { on: true });
  await page.getByRole('radio', { name: 'No comment', exact: true }).click();
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(page.getByRole('button', { name: 'Retry', exact: true })).toBeVisible();
  await page.getByRole('radio', { name: /^Hotel Avenida/ }).click();
  await expect(page.locator('.answer-files .file')).toHaveCount(0);
  await control(page, 'fail-answers', { on: false });
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(page.getByTestId('answered')).toContainText('Hotel Avenida');
  expect((await control(page, 'state')).answerFrames.at(-1).body).not.toHaveProperty('file_ids');
});
