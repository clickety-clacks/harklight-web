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
type Box = { x: number; y: number; width: number; height: number };
const box = async (loc: ReturnType<Page['locator']>): Promise<Box> => (await loc.boundingBox()) as Box;
const overlaps = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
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
  const note = page.getByRole('textbox', { name: 'Add a note' });
  await note.fill('See the photo');
  const field = page.locator('.answer-files').filter({ has: note });
  const clip = field.getByRole('button', { name: 'Attach a file to answer' });
  // No files yet: no attachments row, and an icon-only paperclip floats inside the field's bottom right.
  await expect(field.locator('.answer-files-list')).toHaveCount(0);
  await expect(clip).toHaveText('');
  const emptyField = await box(field);
  const emptyClip = await box(clip);
  expect(emptyClip.x + emptyClip.width).toBeLessThanOrEqual(emptyField.x + emptyField.width);
  expect(emptyField.x + emptyField.width - (emptyClip.x + emptyClip.width)).toBeLessThan(24);
  expect(emptyField.y + emptyField.height - (emptyClip.y + emptyClip.height)).toBeLessThan(24);
  expect(emptyClip.y).toBeGreaterThanOrEqual(emptyField.y);
  const emptyNote = await box(note);
  const paddingRight = await note.evaluate((el) => parseFloat(getComputedStyle(el).paddingRight));
  // Text avoids the paperclip: the text area's content box ends before the button begins.
  expect(emptyNote.x + emptyNote.width - paddingRight).toBeLessThanOrEqual(emptyClip.x);
  await field.locator('input[type=file]').setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: png });
  await expect(field.locator('img')).toBeVisible();
  // The upload status line adds height under the list while the file uploads; measure the settled layout.
  await expect(field.getByText('Uploading files…', { exact: true })).toHaveCount(0);
  await expect(field.locator('[role=alert]')).toHaveCount(0);
  // Attached: the file row is inside the same field, with no border between it and the text, and the paperclip stays bottom right clear of both.
  const list = field.locator('.answer-files-list');
  await expect(list).toHaveCount(1);
  const [fieldBox, clipBox, noteBox, listBox, rowBox] = [await box(field), await box(clip), await box(note), await box(list), await box(field.locator('.file').first())];
  expect(fieldBox.height).toBeGreaterThan(emptyField.height);
  for (const inner of [noteBox, listBox, rowBox]) {
    expect(inner.x).toBeGreaterThanOrEqual(fieldBox.x);
    expect(inner.y + inner.height).toBeLessThanOrEqual(fieldBox.y + fieldBox.height + 1);
  }
  expect(listBox.y).toBeGreaterThanOrEqual(noteBox.y + noteBox.height - 1);
  expect(await note.evaluate((el) => getComputedStyle(el).borderBottomWidth)).toBe('0px');
  expect(await list.evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe('0px');
  expect(clipBox.x + clipBox.width).toBeLessThanOrEqual(fieldBox.x + fieldBox.width);
  expect(fieldBox.x + fieldBox.width - (clipBox.x + clipBox.width)).toBeLessThan(24);
  expect(fieldBox.y + fieldBox.height - (clipBox.y + clipBox.height)).toBeLessThan(24);
  expect(overlaps(clipBox, rowBox)).toBe(false);
  expect(overlaps(clipBox, { ...noteBox, width: noteBox.width - paddingRight })).toBe(false);
  expect(clipBox.x).toBeGreaterThanOrEqual(noteBox.x + noteBox.width - paddingRight);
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
