// The web client against a real Harklight Server: the messages come from a real
// agent, and what the person does is checked from the agent's side. Cases that
// need injected failures are in tests/fake/client.spec.ts.

import type { Page } from '@playwright/test';
import { API_VERSION } from '../../src/v2/version';
import { sampleInbox, type Sample } from './support/sample';
import { expect, test, type World } from './support/stack';

let sample: Sample;

test.beforeEach(async ({ page, world }) => {
  sample = await sampleInbox(world);
  await world.signIn(page);
});

/** The Server's record of a sample message, as its sender reads it. */
const record = (key: keyof Sample) => sample[key].by.message(sample[key]);

/** The person's own Server item for a sample message, as their inbox reads it. */
const personItem = async (page: Page, key: keyof Sample) =>
  (await (await page.request.get('/v2/inbox', { headers: { 'Harklight-Api-Version': API_VERSION } })).json())
    .items.find((i: any) => i.item_id === sample[key].itemId);

const chatTexts = async (key: keyof Sample) => (await sample[key].by.entries(sample[key])).map((e) => e.text);

/** Open a message from its own row (not a chat reply row about it). */
const openRow = (page: Page, title: string) => page.getByTestId('row').filter({ hasText: title }).first().click();

/** The chat: a column beside the message on wide screens (open unless
 * closed), a modal over the message at medium and phone widths. */
async function openChat(page: Page) {
  if ((page.viewportSize()?.width ?? 0) >= 1100) {
    await expect(page.locator('.chat-col')).toBeVisible();
    return;
  }
  await page.locator('.detail, .fab').getByRole('button', { name: /^Chat/ }).first().click();
  await expect(page.getByRole('dialog', { name: /^Chat with/ })).toBeVisible();
}

/** Many open requests, newer than the sample, to push older ones to later pages. */
async function bulk(world: World, count: number) {
  const agent = await world.agent();
  const sent = [];
  for (let i = 0; i < count; i++) sent.push(await agent.send({ from: 'Bulk agent', title: `Bulk request ${i}`, choices: [{ id: 'ok', label: 'OK' }] }));
  return sent;
}

async function openInbox(page: Page) {
  await page.goto('/inbox');
  await expect(page.getByTestId('row').first()).toBeVisible();
}

test('lists the inbox, and opening a message marks it Seen without acknowledging it', { tag: ['@inbox', '@answer'] }, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  // The five open requests have rows; the two FYIs are grouped in their digest.
  await expect(page.getByTestId('row')).toHaveCount(5);
  await expect(page.getByRole('button', { name: 'Open FYIs, 2 unseen' })).toBeVisible();
  await openRow(page, 'Which hotel should I book for Lisbon?');
  await expect(page.getByRole('heading', { name: 'Which hotel should I book for Lisbon?' })).toBeVisible();
  // Three columns at wide width: the chat is beside the message, not a modal.
  await expect(page.locator('.chat-col').getByText('I can hold either room until 6 PM today.')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // Opening is viewing: Seen for the person, never an Acknowledge the agent hears.
  await expect.poll(async () => (await personItem(page, 'lisbon')).seen).toBe(true);
  expect((await personItem(page, 'lisbon')).acknowledged).toBe(false);
  expect((await record('lisbon')).acknowledged).toBe(false);
});

test('copies the Server item ID from the message byline using the keyboard', { tag: ['@inbox'] }, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await openInbox(page);
  const copy = page.getByRole('button', { name: 'Copy message ID', exact: true });
  await expect(copy).toHaveCount(0);
  await openRow(page, 'Which hotel should I book for Lisbon?');
  const { itemId } = sample.lisbon;
  await expect(page.locator('.detail-body > .msg-title + .msg-head').getByRole('button')).toHaveText(itemId);
  await copy.focus();
  await copy.press('Enter');
  await expect(copy).toHaveText('Copied');
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(itemId);
  await expect(copy).toHaveText(itemId);
});

/** The body of the next answer the browser sends. */
const nextAnswer = (page: Page) =>
  page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/answer')).then((r) => r.postDataJSON());

test('answers with a choice and shows the answered card', { tag: ['@answer'] }, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await openRow(page, 'Approve the survey questions?');
  const send = page.getByRole('button', { name: 'Send answer' });
  await expect(send).toBeDisabled();
  await page.getByRole('radio', { name: 'Approve' }).click();
  const answer = nextAnswer(page);
  await send.click();
  expect(await answer).toEqual({ request_revision: 1, choice: 'approve' });
  // Confirmed carries no 'Answered' label: the check and the answer say it.
  await expect(page.getByTestId('answered')).toHaveText('Approve');
  // Screen readers hear that it was answered, not just the answer text.
  await expect(page.getByTestId('answered').getByRole('img', { name: 'Answered' })).toBeVisible();
  await expect.poll(async () => (await record('survey')).terminal?.outcome).toMatchObject({ kind: 'choice', id: 'approve' });
  // It moved to Replied.
  await page.getByRole('tab', { name: 'Replied' }).click();
  await expect(page.getByText('Approve the survey questions?').first()).toBeVisible();
});

test('writes a reply in the one-card reply field', { tag: ['@answer'] }, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await openRow(page, 'Production deploy failed');
  await page.getByRole('radio', { name: 'Other' }).click();
  await page.getByRole('textbox', { name: 'Other' }).fill('Hold it, I will look after lunch');
  const answer = nextAnswer(page);
  await page.getByRole('button', { name: 'Send answer' }).click();
  expect(await answer).toEqual({ request_revision: 1, comment: 'Hold it, I will look after lunch' });
  await expect(page.getByTestId('answered')).toContainText('Hold it, I will look after lunch');
  await expect.poll(async () => (await record('deploy')).terminal?.answer).toBe('Hold it, I will look after lunch');
});

test('acknowledges an information message with its Acknowledge choice', { tag: ['@answer', '@inbox'] }, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await page.getByRole('button', { name: /^Open FYIs/ }).click();
  await page.getByText('Quarterly report is ready').click();
  const answer = nextAnswer(page);
  await page.locator('.seen-under').click();
  expect(await answer).toEqual({ request_revision: 1, choice: 'seen' });
  await expect(page.locator('.detail').getByRole('button', { name: 'Acknowledge' })).toHaveCount(0);
  await expect(page.getByTestId('seen-done')).toHaveText('Acknowledged');
  // The agent hears it as an answer whose outcome is Acknowledged.
  await expect.poll(async () => (await record('quarterly')).terminal?.outcome?.kind).toBe('acknowledged');
});

test('chats with the agent and sees the reply live', { tag: ['@chat', '@feed'] }, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await openRow(page, 'Which hotel should I book for Lisbon?');
  await openChat(page);
  await page.getByRole('textbox', { name: 'Write a message' }).fill('Is breakfast included?');
  await page.keyboard.press('Enter');
  await expect(page.locator('.turn--me', { hasText: 'Is breakfast included?' })).toBeVisible();
  await expect.poll(() => chatTexts('lisbon')).toContain('Is breakfast included?');
  const agent = sample.lisbon.by;
  await agent.take(sample.lisbon);
  await agent.receipt(sample.lisbon, 'Is breakfast included?');
  await agent.reply(sample.lisbon, 'Yes, until 10 AM.');
  await expect(page.getByRole('region', { name: 'Chat' }).getByText('Yes, until 10 AM.')).toBeVisible();
  await expect(page.locator('.turn--me', { hasText: 'Is breakfast included?' })).toContainText('Delivered');
  // Each Chat message names its sender and a friendly time on one line.
  const mine = page.locator('.turn--me', { hasText: 'Is breakfast included?' }).locator('.who');
  await expect(mine).toHaveText(/^You · Today, \d{1,2}:\d{2}/);
  expect((await mine.boundingBox())!.height).toBeLessThan(30);
  // An agent's line also names the connection it came through, so it may wrap in the narrow column.
  const theirs = page.locator('.turn:not(.turn--me)', { hasText: 'Yes, until 10 AM.' }).locator('.who');
  await expect(theirs).toHaveText(/^Research agent · via Office laptop · Today, \d{1,2}:\d{2}/);
});

test('uploads both small and large files for a chat message', { tag: ['@chat', '@files'] }, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await openRow(page, 'Which hotel should I book for Lisbon?');
  await openChat(page);
  const small = { name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.alloc(20_000, 'a') };
  const big = { name: 'plan.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(600_000, 'b') };
  await page.locator('input[type=file]').setInputFiles([small, big]);
  await expect(page.locator('.pending-files .file')).toHaveCount(2);
  await page.getByRole('textbox', { name: 'Write a message' }).fill('Two files');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.locator('.turn--me', { hasText: 'Two files' }).locator('.file')).toHaveCount(2);
  // The agent reads both files on the person's message, under their names.
  const turn = async () => (await sample.lisbon.by.entries(sample.lisbon)).find((e) => e.text === 'Two files');
  await expect.poll(async () => (await turn())?.files?.map((f: { name: string }) => f.name)).toEqual(['note.txt', 'plan.pdf']);
  expect((await turn())!.files).toMatchObject([{ size: 20_000, content_type: 'text/plain' }, { size: 600_000, content_type: 'application/pdf' }]);
  // What the person downloads from their own turn is the file they chose.
  const links = page.locator('.turn--me', { hasText: 'Two files' }).getByRole('link', { name: 'Download' });
  await expect(links).toHaveCount(2);
  for (const [i, file] of [small, big].entries()) {
    const got = await page.request.get((await links.nth(i).getAttribute('href'))!);
    expect(got.headers()['content-disposition']).toContain(file.name);
    expect((await got.body()).equals(file.buffer)).toBe(true);
  }
});

test('sends a chat turn with a file and no text', { tag: ['@chat', '@files'] }, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await openRow(page, 'Which hotel should I book for Lisbon?');
  await openChat(page);
  const send = page.getByRole('button', { name: 'Send message' });
  await expect(send).toBeDisabled();
  await page.locator('input[type=file]').setInputFiles({ name: 'plan.txt', mimeType: 'text/plain', buffer: Buffer.from('plan') });
  await expect(send).toBeEnabled();
  await send.click();
  await expect
    .poll(async () => (await sample.lisbon.by.entries(sample.lisbon)).filter((e) => e.files?.length).map((e) => e.files[0].name))
    .toEqual(['plan.txt']);
  await expect(page.locator('.turn--me .file', { hasText: 'plan.txt' })).toBeVisible();
});

test('keeps the chat open after the message is answered: the person can keep writing', { tag: ['@chat', '@answer'] }, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await openRow(page, 'Which hotel should I book for Lisbon?');
  await page.getByRole('radio', { name: 'Lisboa Plaza' }).click();
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(page.getByTestId('answered')).toBeVisible();
  await openChat(page);
  await expect(page.getByText('This chat is closed')).toHaveCount(0);
  await expect(page.getByText('I can hold either room until 6 PM today.')).toBeVisible();
  await page.getByRole('textbox', { name: 'Write a message' }).fill('Thanks, one more question');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect.poll(() => chatTexts('lisbon')).toContain('Thanks, one more question');
  await expect(page.locator('.turn--me', { hasText: 'Thanks, one more question' })).toBeVisible();
  // The answer controls stay gone: a second answer is still refused.
  await expect(page.getByRole('button', { name: 'Send answer' })).toHaveCount(0);
});

test('at wide width the chat stays a column beside the message: close hides it, Chat brings it back', { tag: ['@chat', '@inbox'] }, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await openRow(page, 'Which hotel should I book for Lisbon?');
  await expect(page.locator('.chat-col')).toBeVisible();
  await page.getByRole('button', { name: 'Close chat' }).click();
  await expect(page.locator('.chat-col')).toHaveCount(0);
  await page.locator('.detail').getByRole('button', { name: /^Chat/ }).click();
  await expect(page.locator('.chat-col')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('a chat closed by narrowing stays closed when a later chat is closed with Escape', { tag: ['@chat', '@inbox'] }, async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 800 });
  await openInbox(page);
  await openRow(page, 'Which hotel should I book for Lisbon?');
  const chatButton = page.locator('.detail').getByRole('button', { name: /^Chat/ });
  await chatButton.click();
  await expect(page.getByRole('dialog', { name: 'Chat with Research agent' })).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.locator('.chat-col')).toBeVisible();
  await page.setViewportSize({ width: 900, height: 800 });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await chatButton.click();
  await expect(page.getByRole('dialog', { name: 'Chat with Research agent' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Which hotel should I book for Lisbon?' })).toBeVisible();
});

test('the chat closes when the window narrows and comes back as the side panel, draft intact', { tag: ['@chat', '@inbox'] }, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await openRow(page, 'Which hotel should I book for Lisbon?');
  await expect(page.locator('.chat-col')).toBeVisible();
  await page.getByRole('textbox', { name: 'Write a message' }).fill('Still writing');
  // No room beside the message: the chat closes; it never opens over it by itself.
  await page.setViewportSize({ width: 900, height: 800 });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.chat-col')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Which hotel should I book for Lisbon?' })).toBeVisible();
  // Room again: the side panel, draft intact.
  await page.setViewportSize({ width: 1200, height: 800 });
  await expect(page.locator('.chat-col')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Write a message' })).toHaveValue('Still writing');
  // Opened by the person when narrow, it shows over the message and closes back to it.
  await page.setViewportSize({ width: 900, height: 800 });
  await page.locator('.detail').getByRole('button', { name: /^Chat/ }).click();
  await expect(page.getByRole('dialog', { name: 'Chat with Research agent' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Write a message' })).toHaveValue('Still writing');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Which hotel should I book for Lisbon?' })).toBeVisible();
});

test('narrowing past the untouched default panel shows just the message, with the Chat button', { tag: ['@chat', '@inbox'] }, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await openRow(page, 'Which hotel should I book for Lisbon?');
  await expect(page.locator('.chat-col')).toBeVisible();
  // The modal never mounts, not even for a frame.
  await page.evaluate(() => {
    (window as unknown as { dialogsAdded: number }).dialogsAdded = 0;
    new MutationObserver((ms) => {
      for (const m of ms) for (const n of m.addedNodes) if ((n as Element).tagName === 'DIALOG') (window as unknown as { dialogsAdded: number }).dialogsAdded++;
    }).observe(document.documentElement, { childList: true, subtree: true });
  });
  await page.setViewportSize({ width: 900, height: 800 });
  await expect(page.getByRole('heading', { name: 'Which hotel should I book for Lisbon?' })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.chat-col')).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { dialogsAdded: number }).dialogsAdded)).toBe(0);
  await expect(page.locator('.detail').getByRole('button', { name: /^Chat/ })).toBeVisible();
  // Room again: the always-open panel comes back.
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.locator('.chat-col')).toBeVisible();
});

test('narrowing closes a chat the person opened themselves; it opens again only when asked', { tag: ['@chat', '@inbox'] }, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await openRow(page, 'Which hotel should I book for Lisbon?');
  await page.getByRole('button', { name: 'Close chat' }).click();
  await page.locator('.detail').getByRole('button', { name: /^Chat/ }).click();
  await expect(page.locator('.chat-col')).toBeVisible();
  await page.setViewportSize({ width: 900, height: 800 });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.locator('.detail').getByRole('button', { name: /^Chat/ }).click();
  await expect(page.getByRole('dialog', { name: 'Chat with Research agent' })).toBeVisible();
});

test('narrowing closes the panel even after sending in it, and keeps a draft', { tag: ['@chat', '@inbox'] }, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await openRow(page, 'Which hotel should I book for Lisbon?');
  await page.getByRole('textbox', { name: 'Write a message' }).fill('Is parking included?');
  await page.keyboard.press('Enter');
  await expect(page.locator('.turn--me', { hasText: 'Is parking included?' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Write a message' }).fill('And breakfast?');
  await page.setViewportSize({ width: 900, height: 800 });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.locator('.detail').getByRole('button', { name: /^Chat/ }).click();
  await expect(page.getByRole('textbox', { name: 'Write a message' })).toHaveValue('And breakfast?');
});

test('use counts only for this visit: a cleared draft or an earlier send does not carry the chat over', { tag: ['@chat'] }, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  // Typed, then cleared, then left and came back.
  await openRow(page, 'Which hotel should I book for Lisbon?');
  await page.getByRole('textbox', { name: 'Write a message' }).fill('x');
  await page.getByRole('textbox', { name: 'Write a message' }).fill('');
  await openRow(page, 'Production deploy failed');
  await openRow(page, 'Which hotel should I book for Lisbon?');
  await page.setViewportSize({ width: 900, height: 800 });
  await expect(page.getByRole('heading', { name: 'Which hotel should I book for Lisbon?' })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // Sent in an earlier visit: not in use now.
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.locator('.chat-col')).toBeVisible();
  await page.getByRole('textbox', { name: 'Write a message' }).fill('Is there a gym?');
  await page.keyboard.press('Enter');
  await expect(page.locator('.turn--me', { hasText: 'Is there a gym?' })).toBeVisible();
  await openRow(page, 'Production deploy failed');
  await openRow(page, 'Which hotel should I book for Lisbon?');
  await page.setViewportSize({ width: 900, height: 800 });
  await expect(page.getByRole('heading', { name: 'Which hotel should I book for Lisbon?' })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('widening while the chat modal is open moves focus into the side panel, not the page body', { tag: ['@chat'] }, async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 800 });
  await openInbox(page);
  await openRow(page, 'Which hotel should I book for Lisbon?');
  await openChat(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.locator('.chat-col')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('.chat-col'))).toBe(true);
});

test('a narrower laptop window with room for it keeps the side panel', { tag: ['@inbox'] }, async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 760 });
  await openInbox(page);
  await openRow(page, 'Which hotel should I book for Lisbon?');
  await expect(page.locator('.chat-col')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: /Back/ }).first().click();
  await expect(page.locator('.chat-col')).toBeVisible();
});

test('closing the chat modal keeps the unsent text and files, and reopening brings them back', { tag: ['@chat', '@files'] }, async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 800 });
  await openInbox(page);
  await openRow(page, 'Which hotel should I book for Lisbon?');
  await openChat(page);
  await page.getByRole('textbox', { name: 'Write a message' }).fill('Half-written question');
  await page.locator('input[type=file]').setInputFiles({ name: 'plan.txt', mimeType: 'text/plain', buffer: Buffer.from('plan') });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await openChat(page);
  await expect(page.getByRole('textbox', { name: 'Write a message' })).toHaveValue('Half-written question');
  await expect(page.locator('.pending-files .file')).toHaveCount(1);
  // A click outside the panel closes it too, and the draft still comes back.
  await page.mouse.click(40, 400);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await openChat(page);
  await expect(page.getByRole('textbox', { name: 'Write a message' })).toHaveValue('Half-written question');
  // Sending clears it.
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.locator('.turn--me', { hasText: 'Half-written question' })).toBeVisible();
  await page.keyboard.press('Escape');
  await openChat(page);
  await expect(page.getByRole('textbox', { name: 'Write a message' })).toHaveValue('');
});

for (const [w, h, size] of [
  [900, 800, 'medium'],
  [390, 844, 'phone'],
] as const) {
  test(`at ${size} width the chat is a modal over the message: Escape and close return to it, with focus back`, { tag: ['@chat'] }, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await openInbox(page);
    await openRow(page, 'Which hotel should I book for Lisbon?');
    const heading = page.getByRole('heading', { name: 'Which hotel should I book for Lisbon?' });
    await expect(heading).toBeVisible();
    await openChat(page);
    const dialog = page.getByRole('dialog', { name: 'Chat with Research agent' });
    // A layer on top: the message stays rendered underneath, and focus is in the dialog.
    await expect(heading).toBeAttached();
    expect(await dialog.evaluate((d) => (d as HTMLDialogElement).open && d.matches(':modal'))).toBe(true);
    expect(await page.evaluate(() => !!document.activeElement?.closest('dialog'))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(heading).toBeVisible();
    expect(await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? '')).toMatch(/^Chat/);
    await openChat(page);
    await page.getByRole('button', { name: 'Close chat' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(heading).toBeVisible();
  });
}

test('a chat reply row opens the chat over its message, and closing it returns to that message', { tag: ['@chat', '@inbox'] }, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openInbox(page);
  await page.getByTestId('reply-row').filter({ hasText: 'Which hotel should I book for Lisbon?' }).click();
  await expect(page.getByRole('dialog', { name: 'Chat with Research agent' })).toBeVisible();
  await page.getByRole('button', { name: 'Close chat' }).click();
  await expect(page.getByRole('heading', { name: 'Which hotel should I book for Lisbon?' })).toBeVisible();
  // The inbox stays mounted, hidden, behind the message at phone width.
  await expect(page.getByTestId('row').filter({ visible: true })).toHaveCount(0);
});

test('shows a new message live', { tag: ['@feed'] }, async ({ page, world }) => {
  await openInbox(page);
  await (await world.agent()).send({ from: 'New agent', title: 'Fresh news', reply: true });
  await expect(page.getByTestId('row').filter({ hasText: 'Fresh news' })).toBeVisible();
  // A reply that arrives on an open inbox gets its own row.
  await sample.survey.by.reply(sample.survey, 'One question was added.');
  await expect(page.getByTestId('reply-row').filter({ hasText: 'One question was added.' })).toBeVisible();
});

test('phone width shows one column at a time', { tag: ['@inbox'] }, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openInbox(page);
  await expect(page.getByRole('tab', { name: 'Inbox' })).toBeVisible();
  await openRow(page, 'Which hotel should I book for Lisbon?');
  await expect(page.getByTestId('row').filter({ visible: true })).toHaveCount(0);
  await openChat(page);
  await expect(page.getByRole('dialog').getByText('Yes. Every room has a desk and wired internet.')).toBeVisible();
  await page.getByRole('button', { name: 'Close chat' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Which hotel should I book for Lisbon?' })).toBeVisible();
  await page.getByRole('button', { name: 'Back to inbox' }).click();
  await expect(page.getByTestId('row').first()).toBeVisible();
});

test('settings show the connection and sign out asks first, then ends the session', { tag: ['@enroll'] }, async ({ browser, page, world }) => {
  await world.signInServerOwner(browser);
  await openInbox(page);
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByTestId('connection-status')).toHaveText('Connected');
  await expect(page.getByRole('link', { name: 'Connect an agent' })).toHaveAttribute('href', '/components');
  // A self-hosted Server has no hosted account or billing.
  await expect(page.getByRole('link', { name: 'Plan and billing' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign out of Harklight?' })).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByText('You are signed out.')).toBeVisible();
});

test('a sign-in that ends sends the tab to sign-in', { tag: ['@enroll'] }, async ({ browser, page, world }) => {
  await world.signInServerOwner(browser);
  await openInbox(page);
  // The same browser signs out in another tab.
  const other = await page.context().newPage();
  await other.goto('/settings');
  await other.getByRole('button', { name: 'Sign out' }).click();
  await other.getByRole('dialog').getByRole('button', { name: 'Sign out' }).click();
  await expect(other.getByText('You are signed out.')).toBeVisible();
  await expect(page).toHaveURL(/\/sign-in/, { timeout: 30_000 });
});

test('answers a custom form: marks a point on the floor plan and adds a note', { tag: ['@answer'] }, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openInbox(page);
  await openRow(page, 'Where should the repair crew start?');
  const send = page.getByRole('button', { name: 'Send', exact: true });
  await send.click();
  await expect(page.getByRole('alert')).toHaveText('Complete the response before sending your answer.');
  const plan = page.getByRole('img', { name: /Floor plan/ });
  const box = (await plan.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.25, box.y + box.height * 0.5);
  await expect(page.getByText(/Horizontal 25\d, vertical 500/)).toBeVisible();
  await page.getByPlaceholder('Note').fill('Start by the door');
  await send.click();
  await expect(page.getByTestId('answered')).toContainText('Start by the door');
  await expect.poll(async () => (await record('repair')).terminal?.state).toBe('answered');
  const answer = (await record('repair')).terminal.answer;
  expect(answer.note).toBe('Start by the door');
  expect(answer.drawingRevision).toBe(7);
  expect(answer.point.y).toBe(500);
  // The form's closing scene shows under the Answered card.
  await expect(page.getByText('Location request closed')).toBeVisible();
});

test('a custom form answered with No comment shows its closing scene under the card', { tag: ['@answer'] }, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openInbox(page);
  await openRow(page, 'Which cover for the November issue?');
  await page.getByRole('radio', { name: 'No comment' }).click();
  const answer = nextAnswer(page);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  expect(await answer).toEqual({ request_revision: 1 });
  await expect(page.getByTestId('answered')).toContainText('No comment');
  await expect(page.getByText('Cover chosen')).toBeVisible();
  await expect.poll(async () => (await record('cover')).terminal).toMatchObject({ state: 'answered', outcome: { kind: 'no_comment' } });
});

test('answers a custom form with pictures: picks a cover', { tag: ['@answer'] }, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openInbox(page);
  await openRow(page, 'Which cover for the November issue?');
  await expect(page.locator('svg image')).toHaveCount(1);
  await page.getByRole('radio', { name: /Use cover B/ }).click();
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByTestId('answered')).toContainText('Use cover B');
  await expect.poll(async () => (await record('cover')).terminal?.answer).toEqual({ cover: 'B' });
});

/** Answer the cover question with a cover, as the person does. */
async function pickCover(page: Page, cover: RegExp) {
  await openInbox(page);
  await openRow(page, 'Which cover for the November issue?');
  await page.getByRole('radio', { name: cover }).click();
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByTestId('answered')).toBeVisible();
}

/** Reload, then open the answered cover question from Replied. */
async function reopenAnsweredCover(page: Page) {
  await page.reload();
  await page.getByRole('tab', { name: 'Replied' }).click();
  await openRow(page, 'Which cover for the November issue?');
}

test('after answering a picture choice and reloading, the answered card shows the picked label and picture', { tag: ['@answer'] }, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await pickCover(page, /Use cover A/);
  await reopenAnsweredCover(page);
  const card = page.getByTestId('answered');
  await expect(card).toContainText('Use cover A');
  await expect(card).not.toContainText('{');
  await expect(card.getByRole('img', { name: 'Cover A, blue stripes' })).toBeVisible();
  await expect(card.locator('svg image')).toHaveCount(1);
  await expect(page.getByText('Cover chosen')).toBeVisible();
});

test('a Server that takes selections gets them, and its served selections show the pick without a kept record', { tag: ['@answer'] }, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const answer = nextAnswer(page);
  await pickCover(page, /Use cover B/);
  expect(await answer).toMatchObject({ result: { cover: 'B' }, selections: [{ input: 'cover', action: 'b' }] });
  await expect.poll(async () => (await record('cover')).terminal?.answer).toEqual({ cover: 'B' });
  await page.evaluate(() => localStorage.clear());
  await reopenAnsweredCover(page);
  const card = page.getByTestId('answered');
  await expect(card).toContainText('Use cover B');
  await expect(card.getByRole('img', { name: 'Cover B, plain amber' })).toBeVisible();
});

for (const width of [390, 1280]) test(`a picture pick takes an optional note, sent with its selection and shown after reload, at ${width}`, { tag: ['@answer'] }, async ({ page }, info) => {
  await page.setViewportSize({ width, height: 900 });
  await openInbox(page);
  await openRow(page, 'Which cover for the November issue?');
  await expect(page.getByRole('textbox', { name: 'Add a note' })).toHaveCount(0);
  await page.getByRole('radio', { name: /Use cover B/ }).click();
  // The same frame and field as a regular choice's note.
  const card = page.locator('.choice-noted');
  await expect(card).toHaveClass('replycard replycard--on choice-noted');
  await expect(card.getByRole('radio', { name: /Use cover B/ })).toBeVisible();
  const note = card.getByRole('textbox', { name: 'Add a note', exact: true });
  await expect(note).toHaveClass('rc-pane');
  await expect(note).toHaveAttribute('placeholder', 'Add a note (optional)');
  await note.fill('  The amber reads better on the newsstand.  ');
  await card.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath(`picture-note-${width}.png`), fullPage: true });
  const answer = nextAnswer(page);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const body = await answer;
  expect(body.result).toEqual({ cover: 'B' });
  expect(body.selections).toEqual([{ input: 'cover', action: 'b', note: 'The amber reads better on the newsstand.' }]);
  const answered = page.getByTestId('answered');
  await expect(answered.locator('.an-note')).toHaveText('The amber reads better on the newsstand.');
  await expect.poll(async () => (await record('cover')).terminal?.answer).toEqual({ cover: 'B' });
  await reopenAnsweredCover(page);
  await expect(answered).toContainText('Use cover B');
  await expect(answered.getByRole('img', { name: 'Cover B, plain amber' })).toBeVisible();
  await expect(answered.locator('.an-note')).toHaveText('The amber reads better on the newsstand.');
  await page.screenshot({ path: info.outputPath(`picture-note-answered-${width}.png`), fullPage: true });
  // The Server's served selections carry the note without this browser's record.
  await page.evaluate(() => localStorage.clear());
  await reopenAnsweredCover(page);
  await expect(answered.locator('.an-note')).toHaveText('The amber reads better on the newsstand.');
});

test('picking a picture card with Space keeps focus on it when notes are offered', { tag: ['@answer'] }, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openInbox(page);
  await openRow(page, 'Which cover for the November issue?');
  const cover = page.getByRole('radio', { name: /Use cover B/ });
  await cover.focus();
  await page.keyboard.press('Space');
  await expect(cover).toHaveAttribute('aria-checked', 'true');
  await expect(cover).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('textbox', { name: 'Add a note', exact: true })).toBeFocused();
});

test('a blank note on a picture pick sends no note', { tag: ['@answer'] }, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openInbox(page);
  await openRow(page, 'Which cover for the November issue?');
  await page.getByRole('radio', { name: /Use cover A/ }).click();
  await page.getByRole('textbox', { name: 'Add a note' }).fill('   ');
  const answer = nextAnswer(page);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  expect((await answer).selections).toEqual([{ input: 'cover', action: 'a' }]);
  await expect(page.getByTestId('answered')).toContainText('Use cover A');
  await expect(page.getByTestId('answered').locator('.an-note')).toHaveCount(0);
});

test('draws the Server view: a chat reply row opens the chat without reporting an open, and finished messages sit under History', { tag: ['@chat', '@inbox'] }, async ({ page, world }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const conversationReads: string[] = [];
  page.on('request', (r) => { if (new URL(r.url()).pathname === `/v2/items/${sample.lisbon.itemId}/entries`) conversationReads.push(r.url()); });
  await openInbox(page);
  await (await world.device()).answer(sample.survey, { choice: 'approve' });
  const reply = page.getByTestId('reply-row').filter({ hasText: 'Which hotel should I book for Lisbon?' });
  await expect(reply).toContainText('Yes. Every room has a desk and wired internet.');
  await expect(reply).toContainText('2 new');
  await expect(page.getByText('History', { exact: true })).toBeVisible();
  // The reply row sits just before its message; the finished message is below History.
  const top = async (l: ReturnType<Page['locator']>) => (await l.boundingBox())!.y;
  const titles = () => page.locator('[data-testid="row"], [data-testid="reply-row"]').evaluateAll((els) => els.map((e) => `${e.getAttribute('data-testid')}|${e.textContent}`));
  await expect.poll(async () => {
    const all = await titles();
    const at = all.findIndex((t) => t.startsWith('reply-row|'));
    return all[at + 1]?.startsWith('row|') && all[at + 1].includes('Which hotel should I book for Lisbon?');
  }).toBe(true);
  const history = await top(page.getByText('History', { exact: true }));
  expect(await top(reply)).toBeLessThan(history);
  expect(await top(page.getByTestId('row').filter({ hasText: 'Approve the survey questions?' }))).toBeGreaterThan(history);
  const seenWrites: string[] = [];
  page.on('request', (r) => {
    // Per item (/items/{id}/seen) or several at once (/items/seen, /items/acknowledge).
    const m = r.method() === 'POST' && new URL(r.url()).pathname.match(/\/items\/(?:([^/]+)\/)?(seen|acknowledge)$/);
    if (m) seenWrites.push(m[1] ? `${m[1]} ${m[2]}` : `bulk ${m[2]}`);
  });
  // The row needs only the newest page, read once even as other changes arrive.
  expect(conversationReads).toHaveLength(1);
  await reply.click();
  await expect(page.getByRole('region', { name: 'Chat' })).toBeVisible();
  // Opening the message reads the conversation whole.
  await expect.poll(() => conversationReads.length).toBe(2);
  // Reading the chat moves its read position, so nothing is unread; opening the message is viewing it.
  await expect.poll(async () => (await (await page.request.get('/v2/inbox')).json()).items
    .find((i: any) => i.item_id === sample.lisbon.itemId).chat.unread_replies).toBe(0);
  await page.getByRole('button', { name: 'Close chat' }).click();
  await page.getByRole('button', { name: 'Back to inbox' }).click();
  await expect(reply).toHaveCount(0);
  // One Seen for the message, and no Acknowledge the agent hears.
  expect(seenWrites).toEqual([`${sample.lisbon.itemId} seen`]);
  expect((await record('lisbon')).acknowledged).toBe(false);
});

test('Replied loads older pages even when its first page is on a later read and it cannot scroll', { tag: ['@inbox'] }, async ({ page, world }) => {
  // Newer than the sample, so the answered message belongs to a later page.
  await (await world.device()).answer(sample.survey, { choice: 'approve' });
  await bulk(world, 25);
  await page.goto('/inbox');
  await page.getByRole('tab', { name: 'Replied' }).click();
  await expect(page.getByTestId('row').first()).toBeVisible();
});

test('a reload connects again', { tag: ['@feed'] }, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await page.reload();
  await expect(page.getByTestId('row').first()).toBeVisible();
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByText('Connected')).toBeVisible();
  await page.reload();
  await expect(page.getByText('Connected')).toBeVisible();
});
