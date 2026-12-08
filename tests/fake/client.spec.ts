import { expect, test, type Page } from '@playwright/test';

// Client cases that need conditions a real Server does not produce on demand
// (held or failed sends, refusals, deployment settings, rewritten reads), so
// they run against the fake Server. The rest run against a real Server in
// tests/e2e/client.spec.ts.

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

test('an answered picture choice with nothing kept says Answered with its closing scene, never the result', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await pickCover(page, /Use cover A/);
  await page.evaluate(() => localStorage.clear());
  await reopenAnsweredCover(page);
  await expect(page.getByTestId('answered')).toHaveText('Answered');
  await expect(page.getByText('Cover chosen')).toBeVisible();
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
