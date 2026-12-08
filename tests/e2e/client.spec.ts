import { expect, test, type Page } from '@playwright/test';

const control = (page: Page, what: string, body: unknown = {}) =>
  page.request.post(`/__fake/${what}`, { data: body }).then((r) => r.json());

test.beforeEach(async ({ page }) => {
  await control(page, 'reset');
});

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

async function openInbox(page: Page) {
  await page.goto('/inbox');
  await expect(page.getByTestId('row').first()).toBeVisible();
}

test('lists the inbox and opens a message without marking it Seen', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await expect(page.getByTestId('row')).toHaveCount(8);
  await openRow(page, 'Which hotel should I book for Lisbon?');
  await expect(page.getByRole('heading', { name: 'Which hotel should I book for Lisbon?' })).toBeVisible();
  // Three columns at wide width: the chat is beside the message, not a modal.
  await expect(page.locator('.chat-col').getByText('I can hold either room until 6 PM today.')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await control(page, 'state')).opens).toBe(0);
});

test('copies the Server item ID from the message byline using the keyboard', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await openInbox(page);
  const copy = page.getByRole('button', { name: 'Copy message ID', exact: true });
  await expect(copy).toHaveCount(0);
  await openRow(page, 'Which hotel should I book for Lisbon?');
  const itemId = 'it_YWdlbnQ6cmVzZWFyY2gAbGlzYm9u';
  await expect(page.locator('.detail-body > .msg-title + .msg-head').getByRole('button')).toHaveText(itemId);
  await copy.focus();
  await copy.press('Enter');
  await expect(copy).toHaveText('Copied');
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(itemId);
  await expect(copy).toHaveText(itemId);
});

test('answers with a choice and shows the answered card', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await openRow(page, 'Approve the survey questions?');
  const send = page.getByRole('button', { name: 'Send answer' });
  await expect(send).toBeDisabled();
  await page.getByRole('radio', { name: 'Approve' }).click();
  await send.click();
  // Confirmed carries no 'Answered' label: the check and the answer say it.
  await expect(page.getByTestId('answered')).toHaveText('Approve');
  // Screen readers hear that it was answered, not just the answer text.
  await expect(page.getByTestId('answered').getByRole('img', { name: 'Answered' })).toBeVisible();
  expect((await control(page, 'state')).lastAnswer.answer).toBe('approve');
  // It moved to Replied.
  await page.getByRole('tab', { name: 'Replied' }).click();
  await expect(page.getByText('Approve the survey questions?').first()).toBeVisible();
});

test('writes a reply in the one-card reply field', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await openRow(page, 'Production deploy failed');
  await page.getByRole('radio', { name: 'Reply' }).click();
  await page.getByRole('textbox', { name: 'Reply' }).fill('Hold it, I will look after lunch');
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(page.getByTestId('answered')).toContainText('Hold it, I will look after lunch');
  expect((await control(page, 'state')).lastAnswer.answer).toBe('Hold it, I will look after lunch');
});

test('marks an information message Seen with the Seen choice', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await openRow(page, 'Quarterly report is ready');
  await page.locator('.seen-under').click();
  await expect(page.getByTestId('seen-done')).toBeVisible();
  expect((await control(page, 'state')).answerFrames.at(-1).body.choice).toBe('seen');
});

test('chats with the agent and sees the reply live', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await openRow(page, 'Which hotel should I book for Lisbon?');
  await openChat(page);
  await page.getByRole('textbox', { name: 'Write a message' }).fill('Is breakfast included?');
  await page.keyboard.press('Enter');
  await expect(page.locator('.turn--me', { hasText: 'Is breakfast included?' })).toBeVisible();
  await expect.poll(async () => (await control(page, 'state')).lastDiscussion?.text).toBe('Is breakfast included?');
  await control(page, 'reply', { sender_id: 'agent:research', message_id: 'lisbon', text: 'Yes, until 10 AM.' });
  await expect(page.getByRole('region', { name: 'Chat' }).getByText('Yes, until 10 AM.')).toBeVisible();
  await expect(page.locator('.turn--me', { hasText: 'Is breakfast included?' })).toContainText('Delivered');
  // Each Chat message names its sender and a friendly time on one line.
  const mine = page.locator('.turn--me', { hasText: 'Is breakfast included?' }).locator('.who');
  await expect(mine).toHaveText(/^You · Today, \d{1,2}:\d{2}/);
  expect((await mine.boundingBox())!.height).toBeLessThan(30);
  // An agent's line also names the connection it came through, so it may wrap in the narrow column.
  const agent = page.locator('.turn:not(.turn--me)', { hasText: 'Yes, until 10 AM.' }).locator('.who');
  await expect(agent).toHaveText(/^Research agent · via Office laptop · Today, \d{1,2}:\d{2}/);
});

test('uploads both small and large files for a chat message', async ({ page }) => {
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
  await expect.poll(async () => (await control(page, 'state')).lastDiscussion?.text).toBe('Two files');
  await expect(page.locator('.turn--me', { hasText: 'Two files' }).locator('.file')).toHaveCount(2);
  const files = (await control(page, 'state')).lastDiscussion.files;
  // Every file goes up with POST /v2/files, under its name.
  expect(files.map((f: { name: string }) => f.name)).toEqual(['note.txt', 'plan.pdf']);
  expect((await control(page, 'state')).v2Uploads).toHaveLength(2);
});

test('sends a chat turn with a file and no text', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await openRow(page, 'Which hotel should I book for Lisbon?');
  await openChat(page);
  const send = page.getByRole('button', { name: 'Send message' });
  await expect(send).toBeDisabled();
  await page.locator('input[type=file]').setInputFiles({ name: 'plan.txt', mimeType: 'text/plain', buffer: Buffer.from('plan') });
  await expect(send).toBeEnabled();
  await send.click();
  await expect.poll(async () => (await control(page, 'state')).lastDiscussion?.files?.length).toBe(1);
  await expect(page.locator('.turn--me .file', { hasText: 'plan.txt' })).toBeVisible();
});

test('refuses a file over the Server limit and sends nothing', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await openRow(page, 'Which hotel should I book for Lisbon?');
  await openChat(page);
  // Learn the limit, as the client does before it shows one.
  await page.getByRole('textbox', { name: 'Write a message' }).fill('first');
  await page.keyboard.press('Enter');
  await expect(page.locator('.turn--me', { hasText: 'first' })).toBeVisible();
  const huge = { name: 'video.mov', mimeType: 'video/quicktime', buffer: Buffer.alloc(2_100_000, 'c') };
  await page.locator('input[type=file]').setInputFiles([huge]);
  await expect(page.getByRole('alert')).toContainText('video.mov is larger than the 2 MB limit. Nothing was sent.');
  await expect(page.locator('.pending-files .file')).toHaveCount(0);
});

test('keeps the chat open after the message is answered: the person can keep writing', async ({ page }) => {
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
  await expect.poll(async () => (await control(page, 'state')).lastDiscussion?.text).toBe('Thanks, one more question');
  await expect(page.locator('.turn--me', { hasText: 'Thanks, one more question' })).toBeVisible();
  // The answer controls stay gone: a second answer is still refused.
  await expect(page.getByRole('button', { name: 'Send answer' })).toHaveCount(0);
});

test('at wide width the chat stays a column beside the message: close hides it, Chat brings it back', async ({ page }) => {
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

test('a chat closed by narrowing stays closed when a later chat is closed with Escape', async ({ page }) => {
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

test('the chat closes when the window narrows and comes back as the side panel, draft intact', async ({ page }) => {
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

test('narrowing past the untouched default panel shows just the message, with the Chat button', async ({ page }) => {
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

test('narrowing closes a chat the person opened themselves; it opens again only when asked', async ({ page }) => {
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

test('narrowing closes the panel even after sending in it, and keeps a draft', async ({ page }) => {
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

test('use counts only for this visit: a cleared draft or an earlier send does not carry the chat over', async ({ page }) => {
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

test('widening while the chat modal is open moves focus into the side panel, not the page body', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 800 });
  await openInbox(page);
  await openRow(page, 'Which hotel should I book for Lisbon?');
  await openChat(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.locator('.chat-col')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('.chat-col'))).toBe(true);
});

test('a narrower laptop window with room for it keeps the side panel', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 760 });
  await openInbox(page);
  await openRow(page, 'Which hotel should I book for Lisbon?');
  await expect(page.locator('.chat-col')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: /Back/ }).first().click();
  await expect(page.locator('.chat-col')).toBeVisible();
});

test('closing the chat modal keeps the unsent text and files, and reopening brings them back', async ({ page }) => {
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
  test(`at ${size} width the chat is a modal over the message: Escape and close return to it, with focus back`, async ({ page }) => {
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

test('a chat reply row opens the chat over its message, and closing it returns to that message', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openInbox(page);
  await page.getByTestId('reply-row').filter({ hasText: 'Which hotel should I book for Lisbon?' }).click();
  await expect(page.getByRole('dialog', { name: 'Chat with Research agent' })).toBeVisible();
  await page.getByRole('button', { name: 'Close chat' }).click();
  await expect(page.getByRole('heading', { name: 'Which hotel should I book for Lisbon?' })).toBeVisible();
  await expect(page.getByTestId('row')).toHaveCount(0);
});

test('shows a new message live', async ({ page }) => {
  await openInbox(page);
  await control(page, 'send', { message: { sender_id: 'agent:new', message_id: 'n1', display_name: 'New agent', title: 'Fresh news' } });
  await expect(page.getByTestId('row').filter({ hasText: 'Fresh news' })).toBeVisible();
});

test('phone width shows one column at a time', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openInbox(page);
  await expect(page.getByRole('tab', { name: 'Inbox' })).toBeVisible();
  await openRow(page, 'Which hotel should I book for Lisbon?');
  await expect(page.getByTestId('row')).toHaveCount(0);
  await openChat(page);
  await expect(page.getByText('Yes. Every room has a desk and wired internet.')).toBeVisible();
  await page.getByRole('button', { name: 'Close chat' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Which hotel should I book for Lisbon?' })).toBeVisible();
  await page.getByRole('button', { name: 'Back to inbox' }).click();
  await expect(page.getByTestId('row').first()).toBeVisible();
});

test('settings show the account and sign out asks first, then ends the session', async ({ page }) => {
  await openInbox(page);
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByText('Dana Reyes')).toBeVisible();
  await expect(page.getByTestId('connection-status')).toHaveText('Connected');
  await expect(page.getByRole('link', { name: 'Plan and billing' })).toHaveAttribute('href', '/account/billing');
  await expect(page.getByRole('link', { name: 'Connect an agent' })).toHaveAttribute('href', '/components');
  await expect(page.getByRole('link', { name: 'Account', exact: false }).first()).toHaveAttribute('href', '/account/');
  await expect(page.getByRole('heading', { name: 'Account', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign out of Harklight?' })).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/account\/sign-out$/);
});

test('a sign-in that ends sends the tab to sign-in', async ({ page }) => {
  await openInbox(page);
  await control(page, 'end-session');
  await expect(page).toHaveURL(/\/devices$/);
});

test('an account that cannot use messaging says so and links to the account page', async ({ page }) => {
  await openInbox(page);
  await control(page, 'inactive');
  await expect(page.getByRole('link', { name: 'Open your account' })).toHaveAttribute('href', '/account/');
  await expect(page.getByText('Messages are paused for this account')).toBeVisible();
  // What the tab already holds stays readable; only sending stops.
  await openRow(page, 'Which hotel should I book for Lisbon?');
  await expect(page.getByRole('heading', { name: 'Which hotel should I book for Lisbon?' })).toBeVisible();
});

test('a dropped connection shows reconnecting and recovers', async ({ page }) => {
  await openInbox(page);
  await control(page, 'drop');
  await control(page, 'send', { message: { sender_id: 'agent:new', message_id: 'away', title: 'Sent while away' } });
  await expect(page.getByText('Sent while away')).toBeVisible();
});

test('with the web client off for customers, the page opens no connection; #preview turns it on in this browser', async ({ page }) => {
  await control(page, 'web-client', { on: false });
  let reads = 0;
  page.on('request', (r) => new URL(r.url()).pathname.startsWith('/v2/') && reads++);
  await page.goto('/inbox');
  await expect(page.getByRole('heading', { name: 'Web messaging is coming soon' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Go to your connections' })).toHaveAttribute('href', '/connections');
  await page.waitForTimeout(300);
  expect(reads).toBe(0);
  expect((await control(page, 'state')).feeds).toBe(0);

  await page.goto('/inbox#preview');
  await expect(page.getByTestId('row').first()).toBeVisible();
  await expect(page).toHaveURL(/\/inbox$/);
  await page.goto('/inbox#preview-off');
  await expect(page.getByRole('heading', { name: 'Web messaging is coming soon' })).toBeVisible();
});

test('answers a custom form: marks a point on the floor plan and adds a note', async ({ page }) => {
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
  const answer = (await control(page, 'state')).lastAnswer.answer;
  expect(answer.note).toBe('Start by the door');
  expect(answer.drawingRevision).toBe(7);
  expect(answer.point.y).toBe(500);
  // The form's closing scene shows under the Answered card.
  await expect(page.getByText('Location request closed')).toBeVisible();
});

test('a custom form answered with No comment shows its closing scene under the card', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openInbox(page);
  await openRow(page, 'Which cover for the November issue?');
  await page.getByRole('radio', { name: 'No comment' }).click();
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByTestId('answered')).toContainText('No comment');
  await expect(page.getByText('Cover chosen')).toBeVisible();
});

test('answers a custom form with pictures: picks a cover', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openInbox(page);
  await openRow(page, 'Which cover for the November issue?');
  await expect(page.locator('svg image')).toHaveCount(1);
  await page.getByRole('radio', { name: /Use cover B/ }).click();
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByTestId('answered')).toContainText('Use cover B');
  expect((await control(page, 'state')).lastAnswer.answer).toEqual({ cover: 'B' });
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

test('after answering a picture choice and reloading, the answered card shows the picked label and picture', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await pickCover(page, /Use cover A/);
  // Today's Server takes no selections, so none are sent.
  expect((await control(page, 'state')).answerFrames.at(-1).body).not.toHaveProperty('selections');
  await reopenAnsweredCover(page);
  const card = page.getByTestId('answered');
  await expect(card).toContainText('Use cover A');
  await expect(card).not.toContainText('{');
  await expect(card.getByRole('img', { name: 'Cover A, blue stripes' })).toBeVisible();
  await expect(card.locator('svg image')).toHaveCount(1);
  await expect(page.getByText('Cover chosen')).toBeVisible();
});

test('an answered picture choice with nothing kept says Answered with its closing scene, never the result', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await pickCover(page, /Use cover A/);
  await page.evaluate(() => localStorage.clear());
  await reopenAnsweredCover(page);
  await expect(page.getByTestId('answered')).toHaveText('Answered');
  await expect(page.getByText('Cover chosen')).toBeVisible();
});

test('a Server that takes selections gets them, and its served selections show the pick without a kept record', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await control(page, 'ui1-selections', { on: true });
  await pickCover(page, /Use cover B/);
  const body = (await control(page, 'state')).answerFrames.at(-1).body;
  expect(body.result).toEqual({ cover: 'B' });
  expect(body.selections).toEqual([{ input: 'cover', action: 'b' }]);
  await page.evaluate(() => localStorage.clear());
  await reopenAnsweredCover(page);
  const card = page.getByTestId('answered');
  await expect(card).toContainText('Use cover B');
  await expect(card.getByRole('img', { name: 'Cover B, plain amber' })).toBeVisible();
});

test('a picture pick offers no note when the Server takes no selections', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openInbox(page);
  await openRow(page, 'Which cover for the November issue?');
  await page.getByRole('radio', { name: /Use cover B/ }).click();
  await expect(page.getByRole('textbox', { name: 'Add a note' })).toHaveCount(0);
  await expect(page.locator('.choice-noted')).toHaveCount(0);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByTestId('answered')).toContainText('Use cover B');
  expect((await control(page, 'state')).answerFrames.at(-1).body).toEqual({ request_revision: 1, result: { cover: 'B' } });
});

for (const width of [390, 1280]) test(`a picture pick takes an optional note, sent with its selection and shown after reload, at ${width}`, async ({ page }, info) => {
  await page.setViewportSize({ width, height: 900 });
  await control(page, 'ui1-selections', { on: true });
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
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const answered = page.getByTestId('answered');
  await expect(answered.locator('.an-note')).toHaveText('The amber reads better on the newsstand.');
  const body = (await control(page, 'state')).answerFrames.at(-1).body;
  expect(body.result).toEqual({ cover: 'B' });
  expect(body.selections).toEqual([{ input: 'cover', action: 'b', note: 'The amber reads better on the newsstand.' }]);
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

test('picking a picture card with Space keeps focus on it when notes are offered', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await control(page, 'ui1-selections', { on: true });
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

test('a blank note on a picture pick sends no note', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await control(page, 'ui1-selections', { on: true });
  await openInbox(page);
  await openRow(page, 'Which cover for the November issue?');
  await page.getByRole('radio', { name: /Use cover A/ }).click();
  await page.getByRole('textbox', { name: 'Add a note' }).fill('   ');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByTestId('answered')).toContainText('Use cover A');
  await expect(page.getByTestId('answered').locator('.an-note')).toHaveCount(0);
  expect((await control(page, 'state')).answerFrames.at(-1).body.selections).toEqual([{ input: 'cover', action: 'a' }]);
});

test('draws the Server view: a chat reply row opens the chat without reporting an open, and finished messages sit under History', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openInbox(page);
  const reply = page.getByTestId('reply-row').filter({ hasText: 'Which hotel should I book for Lisbon?' });
  await expect(reply).toContainText('Yes. Every room has a desk and wired internet.');
  await expect(page.getByText('History', { exact: true })).toBeVisible();
  await reply.click();
  await expect(page.getByRole('region', { name: 'Chat' })).toBeVisible();
  expect((await control(page, 'state')).opens).toBe(0);
});

test('Inbox mixes replies and messages in both orders and folds retractions at the bottom', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await control(page, 'standard-order');
  const fixture = [
    { title: 'Mixed older', rank: '000010', at: 100_000 },
    { title: 'Mixed newer', rank: '000030', at: 300_000 },
    { title: 'Mixed parent', rank: '000090', at: 50_000, chat: true },
    { title: 'Withdrawn older', rank: '000005', at: 100_000, retracted: true },
    { title: 'Withdrawn newer', rank: '000027', at: 300_000, retracted: true },
  ];
  for (const [index, item] of fixture.entries()) {
    await control(page, 'send', {
      chat: item.chat === true,
      message: { sender_id: 'agent:mixed', message_id: `mixed-${index}`, title: item.title, message_type: 'request' },
    });
    if (item.retracted) await control(page, 'retract', { title: item.title });
  }
  const quote = 'This is the mixed chat reply.';
  await control(page, 'reply', { sender_id: 'agent:mixed', message_id: 'mixed-2', text: quote });
  let paginate = false;
  let olderReads = 0;
  await page.route(/\/v2\/inbox(?:\?|$)/, async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    for (const item of json.items) {
      const match = fixture.find(({ title }) => title === item.message.title);
      if (!match) continue;
      item.rank.key = match.rank;
      item.created_at_ms = match.at;
      if (match.chat) item.chat.reply_rank_key = '000020';
    }
    await route.fulfill({ response, json });
  });
  await page.route(/\/v2\/items\/[^/]+\/entries(?:\?|$)/, async (route) => {
    const url = new URL(route.request().url());
    const before = url.searchParams.get('before');
    if (paginate && before === 'later-1') url.searchParams.delete('before');
    const response = await route.fetch({ url: url.href });
    const json = await response.json();
    const reply = json.entries.find((entry: { text?: string }) => entry.text === quote);
    if (reply) {
      reply.at_ms = 200_000;
      // Later person turns put the selected agent reply above the bottom of Chat.
      for (let index = 1; index <= 20; index++) {
        json.entries.push({
          ...reply,
          entry_id: `later-${index}`,
          position: reply.position + index,
          at_ms: reply.at_ms + index,
          author: 'person',
          text: `Later note ${index}`,
        });
      }
      if (paginate) {
        if (before === 'later-1') olderReads++;
        json.entries = before === 'later-1' ? [reply] : json.entries.filter((entry: { position: number }) => entry.position > reply.position);
        json.older = before !== 'later-1';
      }
    }
    await route.fulfill({ response, json });
  });
  await openInbox(page);
  const list = page.getByRole('complementary', { name: 'Inbox' });
  const mixed = list.getByTestId(/^(row|reply-row)$/).filter({ hasText: /Mixed older|Mixed newer|This is the mixed chat reply/ });
  const disclosure = list.locator('details.retracted-group');
  const summary = disclosure.locator('summary');
  const withdrawn = disclosure.getByTestId('row');

  await expect(mixed).toHaveText([/Mixed older/, /This is the mixed chat reply/, /Mixed newer/]);
  await expect(list.locator('.rows > :last-child')).toHaveClass('retracted-group');
  await expect(summary.locator('.retracted-count')).toHaveText('2');
  await expect(withdrawn.first()).toBeHidden();
  await summary.press('Enter');
  await expect(withdrawn).toHaveText([/Withdrawn older/, /Withdrawn newer/]);
  await expect(withdrawn.first()).toBeVisible();

  await list.getByRole('button', { name: 'Sort: Priority' }).click();
  await expect(mixed).toHaveText([/Mixed newer/, /This is the mixed chat reply/, /Mixed older/]);
  await expect(withdrawn).toHaveText([/Withdrawn newer/, /Withdrawn older/]);
  await summary.click();
  await expect(withdrawn.first()).toBeHidden();

  // In a fresh tab the projected reply can be older than the prefetched page.
  paginate = true;
  await openInbox(page);
  const replyRow = list.getByTestId('reply-row').filter({ hasText: 'Mixed parent' });
  await expect(replyRow).not.toContainText(quote);
  expect(olderReads).toBe(0);
  await replyRow.click();
  const chat = page.getByRole('region', { name: 'Chat' });
  await expect(chat.getByText(quote)).toBeInViewport();
  await expect(chat.getByText('Later note 20', { exact: true })).not.toBeInViewport();
  expect(olderReads).toBeGreaterThan(0);
  expect((await control(page, 'state')).opens).toBe(0);
});

test('Replied loads older pages even when it starts empty and cannot scroll', async ({ page }) => {
  await control(page, 'bulk', { count: 25 });
  await control(page, 'answer-oldest');
  await page.goto('/inbox');
  await page.getByRole('tab', { name: 'Replied' }).click();
  await expect(page.getByTestId('row').first()).toBeVisible();
});

test('a chat refused because the account cannot use messaging shows the account notice', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await openRow(page, 'Which hotel should I book for Lisbon?');
  await openChat(page);
  await control(page, 'refuse-inactive');
  await page.getByRole('textbox', { name: 'Write a message' }).fill('Hello?');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('link', { name: 'Open your account' })).toBeVisible();
});

test('#preview turns chat files on in this browser even when the deployment has them off', async ({ page }) => {
  await control(page, 'attachments', { on: false });
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await openRow(page, 'Which hotel should I book for Lisbon?');
  await openChat(page);
  await expect(page.getByRole('button', { name: 'Attach a file' })).toHaveCount(0);
  await page.goto('/inbox#preview');
  await expect(page.getByTestId('row').first()).toBeVisible();
  await openRow(page, 'Which hotel should I book for Lisbon?');
  await openChat(page);
  await expect(page.getByRole('button', { name: 'Attach a file' })).toBeVisible();
  await page.goto('/inbox#preview-off');
});

test('a choice shows its own sending state, then becomes the answered card, and its row keeps in step', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await control(page, 'hold-answers');
  await openRow(page, 'Approve the survey questions?');
  await page.getByRole('radio', { name: 'Approve' }).click();
  await page.getByRole('button', { name: 'Send answer' }).click();
  // Sending: the tapped choice spins, the others step back, the row spins, no status text.
  await expect(page.locator('.choice--sending')).toContainText('Approve');
  await expect(page.locator('.choice--dim').first()).toBeVisible();
  // The checkmark is only disabled: the picked choice carries the spinner.
  await expect(page.getByRole('button', { name: 'Send answer' })).toBeDisabled();
  await expect(page.locator('.tool--commit .spinner')).toHaveCount(0);
  await expect(page.getByTestId('row').filter({ hasText: 'Approve the survey questions?' }).getByRole('img', { name: 'Sending' })).toBeVisible();
  await expect(page.locator('.msg-note--bad')).toHaveCount(0);
  await control(page, 'release-answers');
  await expect(page.getByTestId('answered')).toContainText('Approve');
  await expect(page.getByRole('img', { name: 'Sending' })).toHaveCount(0);
});

test('a failed choice shows the failure mark with Retry, no Not sent, and Retry sends the same answer', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await control(page, 'fail-answers');
  await openRow(page, 'Approve the survey questions?');
  await page.getByRole('radio', { name: 'Approve' }).click();
  await page.getByRole('button', { name: 'Send answer' }).click();
  const failed = page.getByTestId('choice-failed');
  await expect(failed.getByRole('img', { name: "Couldn't send" })).toBeVisible();
  await expect(failed.locator('svg.icon')).toBeVisible();
  await expect(failed).not.toContainText('Not sent');
  await expect(page.getByTestId('row').filter({ hasText: 'Approve the survey questions?' }).getByRole('img', { name: "Couldn't send" })).toBeVisible();
  // The other choices are tappable again.
  await expect(page.getByRole('radio', { name: 'No comment' })).toBeEnabled();
  await control(page, 'fail-answers', { on: false });
  await failed.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByTestId('answered')).toContainText('Approve');
});

test('a written reply spins in the send button while sending', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await control(page, 'hold-answers');
  await openRow(page, 'Production deploy failed');
  await page.getByRole('radio', { name: 'Reply' }).click();
  await page.getByRole('textbox', { name: 'Reply' }).fill('Roll it back');
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(page.getByRole('button', { name: 'Sending', exact: true })).toBeDisabled();
  await expect(page.locator('.tool--commit .spinner')).toHaveCount(1);
  await control(page, 'release-answers');
  await expect(page.getByTestId('answered')).toContainText('Roll it back');
});

test('a failed reply keeps its text and the send control comes back as Retry', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await control(page, 'fail-answers');
  await openRow(page, 'Production deploy failed');
  await page.getByRole('radio', { name: 'Reply' }).click();
  await page.getByRole('textbox', { name: 'Reply' }).fill('Hold until I look at the logs');
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(page.getByTestId('reply-failed').getByRole('img', { name: "Couldn't send" })).toBeVisible();
  await expect(page.getByTestId('reply-failed')).not.toContainText('Not sent');
  await expect(page.getByRole('textbox', { name: 'Reply' })).toHaveValue('Hold until I look at the logs');
  await control(page, 'fail-answers', { on: false });
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.getByTestId('answered')).toContainText('Hold until I look at the logs');
});

test('a failed reply is held as sent: Retry resends it unchanged, Edit makes a new answer', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await control(page, 'fail-answers');
  await openRow(page, 'Production deploy failed');
  await page.getByRole('radio', { name: 'Reply' }).click();
  const box = page.getByRole('textbox', { name: 'Reply' });
  await box.fill('Roll back now');
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(page.getByTestId('reply-failed').getByRole('img', { name: "Couldn't send" })).toBeVisible();
  await expect(page.getByTestId('reply-failed')).not.toContainText('Not sent');
  // The failed card's own control carries the failure for screen readers.
  await expect(page.getByRole('radio', { name: "Reply, couldn't send" })).toBeVisible();
  // The send shortcut does not resend an untouched failed answer: only Retry does.
  await box.press('Control+Enter');
  await box.press('Meta+Enter');
  await expect(page.getByTestId('reply-failed')).toBeVisible();
  expect((await control(page, 'state')).answerFrames).toHaveLength(1);
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.getByTestId('reply-failed')).toBeVisible();
  let frames = (await control(page, 'state')).answerFrames;
  expect(frames).toHaveLength(2);
  expect(frames[1]).toEqual(frames[0]);
  // Edit turns it back into a draft; its send is a new answer.
  await page.getByRole('button', { name: 'Edit' }).click();
  await box.fill('Hold the deploy');
  await control(page, 'fail-answers', { on: false });
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(page.getByTestId('answered')).toContainText('Hold the deploy');
  frames = (await control(page, 'state')).answerFrames;
  expect(frames).toHaveLength(3);
  expect(frames[2].op_id).not.toEqual(frames[0].op_id);
  expect(frames[2].answer).toEqual('Hold the deploy');
});

test('typing into a failed reply acts as Edit: the failure clears and the send is a new answer', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await control(page, 'fail-answers');
  await openRow(page, 'Production deploy failed');
  await page.getByRole('radio', { name: 'Reply' }).click();
  const box = page.getByRole('textbox', { name: 'Reply' });
  await box.fill('Roll back now');
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(page.getByTestId('reply-failed')).toBeVisible();
  await expect(box).not.toHaveAttribute('readonly', '');
  await box.press('End');
  await box.pressSequentially(' please', { delay: 0 });
  await expect(box).toHaveValue('Roll back now please');
  await expect(page.getByTestId('reply-failed')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Retry', exact: true })).toHaveCount(0);
  await control(page, 'fail-answers', { on: false });
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(page.getByTestId('answered')).toContainText('Roll back now please');
  const frames = (await control(page, 'state')).answerFrames;
  expect(frames).toHaveLength(2);
  expect(frames[1].op_id).not.toEqual(frames[0].op_id);
});

test('changing a failed custom form acts as Edit', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openInbox(page);
  await control(page, 'fail-answers');
  await openRow(page, 'Which cover for the November issue?');
  await page.getByRole('radio', { name: /Use cover B/ }).click();
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByTestId('form-failed')).toBeVisible();
  await page.getByRole('radio', { name: /Use cover A/ }).click();
  await expect(page.getByTestId('form-failed')).toHaveCount(0);
  await control(page, 'fail-answers', { on: false });
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByTestId('answered')).toContainText('Use cover A');
  const frames = (await control(page, 'state')).answerFrames;
  expect(frames).toHaveLength(2);
  expect(frames[1].op_id).not.toEqual(frames[0].op_id);
});

test('a failed reply keeps its text and Retry after leaving the message and coming back', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await control(page, 'fail-answers');
  await openRow(page, 'Production deploy failed');
  await page.getByRole('radio', { name: 'Reply' }).click();
  await page.getByRole('textbox', { name: 'Reply' }).fill('Page the database owner');
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(page.getByTestId('reply-failed')).toBeVisible();
  await openRow(page, 'Quarterly report is ready');
  await openRow(page, 'Production deploy failed');
  await expect(page.getByTestId('reply-failed').getByRole('img', { name: "Couldn't send" })).toBeVisible();
  await expect(page.getByTestId('reply-failed')).not.toContainText('Not sent');
  await expect(page.getByRole('textbox', { name: 'Reply' })).toHaveValue('Page the database owner');
  await control(page, 'fail-answers', { on: false });
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.getByTestId('answered')).toContainText('Page the database owner');
  const frames = (await control(page, 'state')).answerFrames;
  expect(frames[1]).toEqual(frames[0]);
});

test('a failed custom form shows Retry with the failure mark, keeps its answer when reopened, and Retry sends the same answer', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openInbox(page);
  await control(page, 'fail-answers');
  await openRow(page, 'Which cover for the November issue?');
  await page.getByRole('radio', { name: /Use cover B/ }).click();
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByTestId('form-failed')).toHaveText('Retry');
  await expect(page.getByTestId('form-failed').getByRole('img', { name: "Couldn't send" })).toBeVisible();
  await expect(page.getByText('Not sent')).toHaveCount(0);
  await expect(page.getByRole('button', { name: "Couldn't send Retry", exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit' })).toBeVisible();
  await expect(page.getByTestId('row').filter({ hasText: 'Which cover for the November issue?' }).getByRole('img', { name: "Couldn't send" })).toBeVisible();
  // Leave and come back: the answer as sent, and its Retry, are still there.
  await openRow(page, 'Quarterly report is ready');
  await openRow(page, 'Which cover for the November issue?');
  await expect(page.getByTestId('form-failed')).toBeVisible();
  await expect(page.getByRole('radio', { name: /Use cover B/ })).toHaveAttribute('aria-checked', 'true');
  await control(page, 'fail-answers', { on: false });
  await page.getByTestId('form-failed').click();
  await expect(page.getByTestId('answered')).toContainText('Use cover B');
  const frames = (await control(page, 'state')).answerFrames;
  expect(frames).toHaveLength(2);
  expect(frames[1]).toEqual(frames[0]);
});

for (const [reason, line] of [
  ['closed', 'This message was closed.'],
  ['retracted', 'This message was retracted.'],
] as const) {
  test(`an answer refused because the message was ${reason}, before that shows, gets a reason line and no Retry`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openInbox(page);
    await control(page, 'refuse-answers', { reason });
    await openRow(page, 'Approve the survey questions?');
    await page.getByRole('radio', { name: 'Approve' }).click();
    await page.getByRole('button', { name: 'Send answer' }).click();
    await expect(page.getByTestId('refused-reason')).toHaveText(line);
    await expect(page.getByRole('button', { name: /Retry/ })).toHaveCount(0);
    await expect(page.getByRole('radio', { name: 'Approve' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Send answer' })).toHaveCount(0);
    await expect(page.getByText('Not sent')).toHaveCount(0);
    await expect(page.getByTestId('row').filter({ hasText: 'Approve the survey questions?' }).getByRole('img', { name: "Couldn't send" })).toHaveCount(0);
    expect((await control(page, 'state')).answerFrames).toHaveLength(1);
  });
}

test('No comment refused because the phone answered first shows the phone answer, never No comment', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await control(page, 'refuse-answers', { reason: 'closed' });
  await openRow(page, 'Approve the survey questions?');
  await page.getByRole('radio', { name: 'No comment' }).click();
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(page.getByTestId('refused-reason')).toHaveText('This message was closed.');
  await control(page, 'answer-elsewhere', { title: 'Approve the survey questions?', text: 'Done' });
  await expect(page.getByTestId('answered')).toHaveText('Done');
  // The message now shows its own closed state, so the line goes.
  await expect(page.getByTestId('refused-reason')).toHaveCount(0);
  await expect(page.getByText('No comment')).toHaveCount(0);
});

test('a refused choice never shows its own label as the answer, even when the other answer has no text', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await control(page, 'refuse-answers', { reason: 'closed' });
  await openRow(page, 'Approve the survey questions?');
  await page.getByRole('radio', { name: 'Approve' }).click();
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(page.getByTestId('refused-reason')).toBeVisible();
  await control(page, 'answer-elsewhere', { title: 'Approve the survey questions?', text: null });
  await expect(page.getByTestId('answered')).toHaveText('Answered');
  await expect(page.getByTestId('answered')).not.toContainText('Approve');
});

test('an answer refused because the message changed shows the controls again with one line, and can be answered again', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await control(page, 'refuse-answers', { reason: 'stale_revision' });
  await openRow(page, 'Approve the survey questions?');
  await page.getByRole('radio', { name: 'Approve' }).click();
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(page.getByTestId('refused-reason')).toHaveText('This message changed. Answer again.');
  await expect(page.getByRole('radio', { name: 'Approve' })).toBeEnabled();
  await expect(page.getByRole('button', { name: /Retry/ })).toHaveCount(0);
  await expect(page.getByRole('img', { name: "Couldn't send" })).toHaveCount(0);
  await control(page, 'refuse-answers', { reason: null });
  await page.getByRole('radio', { name: 'Ask for changes' }).click();
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(page.getByTestId('answered')).toHaveText('Ask for changes');
  await expect(page.getByTestId('refused-reason')).toHaveCount(0);
});

test('a reload connects again', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await page.reload();
  await expect(page.getByTestId('row').first()).toBeVisible();
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByText('Connected')).toBeVisible();
  await page.reload();
  await expect(page.getByText('Connected')).toBeVisible();
});

test('Seen spins while sending, comes back as Retry Seen on failure, and confirms with its check', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await control(page, 'fail-answers');
  await openRow(page, 'Quarterly report is ready');
  await page.locator('.seen-under').click();
  await expect(page.getByRole('button', { name: 'Retry Seen' }).first()).toBeVisible();
  await control(page, 'fail-answers', { on: false });
  await control(page, 'hold-answers');
  await page.getByRole('button', { name: 'Retry Seen' }).first().click();
  await expect(page.locator('.seen-under[aria-busy="true"]')).toBeVisible();
  await control(page, 'release-answers');
  await expect(page.getByTestId('seen-done')).toBeVisible();
});

test('a failure a retry will not fix offers Try again, which reconnects without a reload and keeps the draft', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await openRow(page, 'Production deploy failed');
  await page.getByRole('radio', { name: 'Reply' }).click();
  await page.getByRole('textbox', { name: 'Reply' }).fill('Still drafting');
  // The feed drops and every read is refused (400): not something a retry fixes.
  await control(page, 'refuse-reads');
  await expect(page.getByText('Harklight could not connect.')).toBeVisible();
  await expect(page.getByText(/Reload the page/)).toHaveCount(0);
  await control(page, 'refuse-reads', { on: false });
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('Harklight could not connect.')).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Reply' })).toHaveValue('Still drafting');
});

test('a custom answer screen the web cannot draw falls back to the plain Reply, with No comment, and says so', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInbox(page);
  await control(page, 'send', {
    message: {
      sender_id: 'agent:new',
      message_id: 'odd-screen',
      title: 'Pick a venue',
      message_type: 'request',
      answer_ui: { schema: 'attention-client.ui/9', anything: true },
    },
  });
  await openRow(page, 'Pick a venue');
  await expect(page.getByText('The custom answer screen for this message is not shown here.')).toBeVisible();
  await expect(page.getByText(/Answer it on your iPhone/)).toHaveCount(0);
  await expect(page.getByRole('radio', { name: 'No comment' })).toBeVisible();
  await page.getByRole('radio', { name: 'Reply' }).click();
  await page.getByRole('textbox', { name: 'Reply' }).fill('The harbour room');
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(page.getByTestId('answered')).toContainText('The harbour room');
  expect((await control(page, 'state')).lastAnswer.answer).toBe('The harbour room');
});

/** Load enough rows for several runs, and name the first row and the
 * boundary row of a run followed by another run: removing that boundary row
 * merges the two runs, so the first run's rows are redrawn. */
async function runToRedraw(page: Page) {
  await control(page, 'bulk', { count: 120 });
  await openInbox(page);
  const rows = page.locator('.rows');
  await expect(async () => {
    await rows.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    expect(await page.getByTestId('row').count()).toBeGreaterThan(100);
  }).toPass();
  const names = await page.evaluate(() => {
    const run = [...document.querySelectorAll('.rows > .row-run')].find((r) => r.nextElementSibling?.classList.contains('row-run'))!;
    const titles = [...run.querySelectorAll('[data-testid=row] .t')].map((t) => t.textContent!);
    return { first: titles[0], boundary: titles[titles.length - 1] };
  });
  expect(names.first).not.toBe(names.boundary);
  return names;
}

test('a focused row keeps focus when a nearby row leaves and its run is redrawn', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { first, boundary } = await runToRedraw(page);
  await page.getByTestId('row').filter({ hasText: first }).first().focus();
  await control(page, 'remove', { title: boundary });
  await expect(page.getByTestId('row').filter({ hasText: boundary })).toHaveCount(0);
  await expect(page.getByTestId('row').filter({ hasText: first }).first()).toBeFocused();
});

test('a row the person clicked away from is not refocused when its run is redrawn', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { first, boundary } = await runToRedraw(page);
  await page.getByTestId('row').filter({ hasText: first }).first().click();
  // Clicking a blank part of the message leaves focus on the page itself.
  const detail = page.locator('.detail');
  const box = (await detail.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height - 20);
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
  await control(page, 'remove', { title: boundary });
  await expect(page.getByTestId('row').filter({ hasText: boundary })).toHaveCount(0);
  // Let the redraw and any focus recovery settle before checking nothing moved.
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 50))));
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
});
