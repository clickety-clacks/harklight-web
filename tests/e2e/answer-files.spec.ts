// Files and pasted images on answers, from the person's browser to the answer
// the real agent reads back. The Server accepts file_ids on an answer only from
// a recent release; Servers before it still get the cases that need no files.

import type { Page } from '@playwright/test';
import { expect, requireServerRelease, test, type Sent, type World } from './support/stack';

/** First Server patch release (0.2.N) that accepts file_ids on an answer: the one after 0.2.102. Older Servers refuse the field. */
const ANSWER_FILES_RELEASE = 103;
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=', 'base64');

const title = 'Answer files question';
const question = async (world: World): Promise<Sent> =>
  (await world.agent()).send({ title, choices: [{ id: 'yes', label: 'Yes' }] });
const open = (page: Page) => page.getByTestId('row').filter({ hasText: title }).first().click();
const terminal = async (sent: Sent) => (await sent.by.message(sent)).terminal;
const paste = (page: Page, label: string) =>
  page.getByRole('textbox', { name: label, exact: true }).evaluate((el, bytes) => {
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([new Uint8Array(bytes)], 'pasted.png', { type: 'image/png' }));
    el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }));
  }, [...png]);

test('a choice answered without files sends no file_ids', { tag: ['@answer', '@files'] }, async ({ page, world }) => {
  const sent = await question(world);
  await world.signIn(page);
  await open(page);
  await page.getByRole('radio', { name: 'Yes', exact: true }).click();
  await page.getByRole('textbox', { name: 'Add a note' }).fill('No attachment here');
  const answer = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/answer'));
  await page.getByRole('button', { name: 'Send answer' }).click();
  expect(JSON.stringify((await answer).postDataJSON())).not.toContain('file_ids');
  await expect(page.getByTestId('answered')).toContainText('No attachment here');
  await expect.poll(async () => (await terminal(sent))?.outcome).toMatchObject({ kind: 'choice', id: 'yes', note: 'No attachment here' });
  expect((await terminal(sent)).files ?? []).toEqual([]);
});

test('a choice with a note and a picked image reaches the agent and shows after reload', { tag: ['@answer', '@files'] }, async ({ page, world }) => {
  requireServerRelease(ANSWER_FILES_RELEASE, 'files on answers');
  const sent = await question(world);
  await world.signIn(page);
  await open(page);
  await page.getByRole('radio', { name: 'Yes', exact: true }).click();
  await page.getByRole('textbox', { name: 'Add a note' }).fill('See the photo');
  await page.locator('.answer-files input[type=file]').setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: png });
  await expect(page.locator('.answer-files img')).toBeVisible();
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(page.getByTestId('answered')).toContainText('See the photo');
  await expect(page.getByTestId('answered').getByRole('img', { name: 'photo.png', exact: true })).toBeVisible();
  await expect.poll(async () => (await terminal(sent))?.outcome).toMatchObject({ kind: 'choice', id: 'yes', note: 'See the photo' });
  const files = (await terminal(sent)).files;
  expect(files).toHaveLength(1);
  expect(files[0]).toMatchObject({ name: 'photo.png', size: png.length });
  // After a reload the answered message is under Replied, still showing the image.
  await page.reload();
  await page.getByRole('tab', { name: 'Replied', exact: true }).click();
  await open(page);
  await expect(page.getByTestId('answered').getByRole('img', { name: 'photo.png', exact: true })).toBeVisible();
});

test('a written Other reply with a pasted image reaches the agent', { tag: ['@answer', '@files'] }, async ({ page, world }) => {
  requireServerRelease(ANSWER_FILES_RELEASE, 'files on answers');
  const sent = await question(world);
  await world.signIn(page);
  await open(page);
  await page.getByRole('radio', { name: 'Other', exact: true }).click();
  await page.getByRole('textbox', { name: 'Other', exact: true }).fill('Something else');
  await paste(page, 'Other');
  await expect(page.locator('.answer-files img')).toBeVisible();
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(page.getByTestId('answered')).toContainText('Something else');
  await expect.poll(async () => (await terminal(sent))?.answer).toBe('Something else');
  const files = (await terminal(sent)).files;
  expect(files).toHaveLength(1);
  expect(files[0].name).toBe('pasted.png');
});
