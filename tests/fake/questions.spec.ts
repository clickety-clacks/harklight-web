import { expect, test, type Page } from '@playwright/test';

const fake = (page: Page, action: string, data: unknown = {}) => page.request.post(`/__fake/${action}`, { data });
const names = { reply: 'A written decision', choice: 'Choose the rollout', groups: 'Plan the review' };
const question = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const card = (page: Page, name: string) => page.locator('.questions-card').filter({ has: question(page, name) });
const send = (page: Page) => page.getByRole('button', { name: 'Send', exact: true });

async function setup(page: Page, enabled = true, notes = true) {
  await fake(page, 'reset');
  await fake(page, 'choice-notes', { on: notes });
  await page.route('**/app/config.json', route => route.fulfill({ json: { flags: { webClient: true, waitingQuestions: enabled, answerForms: true } } }));
  await fake(page, 'send', { message: { sender_id: 'agent:beta', message_id: 'batch-reply', title: names.reply, message_type: 'request',
    created_at: Date.now(), answer_ui: { schema: 'attention-client.actions/1', actions: [{ id: 'reply', label: 'Reply', kind: 'text' }] } } });
  await fake(page, 'send', { message: { sender_id: 'agent:alpha', message_id: 'batch-choice', title: names.choice, message_type: 'request',
    urgency: 'high', created_at: Date.now() - 10000,
    answer_ui: { schema: 'attention-client.actions/1', actions: [{ id: 'proceed', label: 'Proceed', kind: 'value', value: 'proceed' }] } } });
  await fake(page, 'send', { message: { sender_id: 'agent:gamma', message_id: 'batch-groups', title: names.groups, message_type: 'request',
    urgency: 'now', created_at: Date.now() - 20000,
    answer_ui: { schema: 'attention-client.choice-groups/1', groups: [
      { id: 'day', question: 'Which day?', actions: [{ id: 'thu', label: 'Thursday', kind: 'value', value: 'thu' }, { id: 'other', label: 'Other', kind: 'text' }] },
      { id: 'place', question: 'Where?', actions: [{ id: 'office', label: 'Office', kind: 'value', value: 'office' }, { id: 'other', label: 'Other', kind: 'text' }] },
    ] } } });
  await page.goto('/inbox');
  if (enabled) await page.getByRole('button', { name: 'Answer questions', exact: true }).click();
}

function writes(page: Page) {
  const out: { id: string; body: unknown; key?: string }[] = [];
  page.on('request', r => {
    const match = new URL(r.url()).pathname.match(/^\/v2\/items\/([^/]+)\/answer$/);
    if (match && r.method() === 'POST') out.push({ id: match[1], body: r.postDataJSON(), key: r.headers()['idempotency-key'] });
  });
  return out;
}

async function fill(page: Page, groups = true) {
  const reply = question(page, names.reply);
  await reply.getByRole('radio', { name: 'Reply', exact: true }).click();
  await reply.getByRole('textbox', { name: 'Reply', exact: true }).fill('The beta decision');
  const choice = question(page, names.choice);
  await choice.getByRole('radio', { name: 'Proceed', exact: true }).click();
  await choice.getByRole('textbox', { name: 'Add a note' }).fill('The alpha explanation');
  if (groups) {
    const group = question(page, names.groups);
    await group.getByRole('radiogroup', { name: 'Which day?', exact: true }).getByRole('radio', { name: 'Thursday' }).click();
    await group.getByRole('radiogroup', { name: 'Which day?', exact: true }).getByRole('textbox', { name: 'Add a note' }).fill('Morning');
    await group.getByRole('radiogroup', { name: 'Where?', exact: true }).getByRole('radio', { name: 'Other' }).click();
    await group.getByRole('radiogroup', { name: 'Where?', exact: true }).getByRole('textbox', { name: 'Other' }).fill('The library');
  }
}

for (const width of [390, 1280]) for (const theme of ['light', 'dark'] as const) {
  test(`ranked mixed-agent questions use one explicit Send at ${width}px ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ colorScheme: theme });
    await setup(page);
    const sent = writes(page);
    await expect(page.getByRole('heading', { name: 'Questions', exact: true })).toBeFocused();
    await expect(page.getByRole('button', { name: 'Send answer', exact: true })).toHaveCount(0);
    await expect(page.getByText('Quarterly report is ready', { exact: true })).toHaveCount(0);
    const inbox = await (await page.request.get('/v2/inbox')).json();
    const ranked = inbox.items.filter((item: { message: { title: string } }) => Object.values(names).includes(item.message.title));
    const shown = (await page.locator('.questions-card .msg-title').allTextContents()).filter(t => Object.values(names).includes(t));
    expect(shown).toEqual(ranked.map((item: { message: { title: string } }) => item.message.title));
    await fill(page);
    expect(sent).toEqual([]);
    await page.screenshot({ path: `test-results/screens/questions-${width}-${theme}.png` });
    await send(page).click();
    await expect(page.getByRole('status').filter({ hasText: '3 answers sent.' })).toBeVisible();
    expect(sent).toHaveLength(3);
    for (const item of ranked) {
      const write = sent.find(w => w.id === item.item_id)!;
      expect(write).toBeTruthy();
      if (item.message.title === names.reply) expect(write.body).toEqual({ request_revision: 1, comment: 'The beta decision' });
      if (item.message.title === names.choice) expect(write.body).toEqual({ request_revision: 1, choice: 'proceed', comment: 'The alpha explanation' });
      if (item.message.title === names.groups) expect(write.body).toEqual({ request_revision: 1, groups: [{ id: 'day', choice: 'thu', comment: 'Morning' }, { id: 'place', comment: 'The library' }] });
    }
    const after = await (await page.request.get('/v2/inbox')).json();
    for (const name of Object.values(names)) expect(after.items.find((item: { message: { title: string } }) => item.message.title === name).terminal.state).toBe('answered');
    await expect(question(page, names.reply)).toHaveCount(0);
    await expect(question(page, names.choice)).toHaveCount(0);
    await expect(question(page, names.groups)).toHaveCount(0);
  });
}

test('partial group validation preserves all drafts and writes nothing until corrected', async ({ page }) => {
  await setup(page);
  const sent = writes(page);
  await fill(page, false);
  const group = question(page, names.groups);
  await group.getByRole('radiogroup', { name: 'Which day?' }).getByRole('radio', { name: 'Thursday' }).click();
  await send(page).click();
  await expect(card(page, names.groups).getByRole('alert')).toHaveText('Complete this answer before sending.');
  expect(sent).toEqual([]);
  await expect(question(page, names.reply).getByRole('textbox', { name: 'Reply' })).toHaveValue('The beta decision');
  await group.getByRole('radiogroup', { name: 'Where?' }).getByRole('radio', { name: 'Office' }).click();
  await send(page).click();
  await expect(page.getByRole('status').filter({ hasText: '3 answers sent.' })).toBeVisible();
  expect(sent).toHaveLength(3);
});

test('page close, changed and retracted questions keep their unsent revision-specific drafts', async ({ page }) => {
  await setup(page);
  const sent = writes(page);
  await fill(page);
  await page.getByRole('button', { name: 'Back to Inbox', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Answer questions', exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Answer questions', exact: true }).click();
  await expect(question(page, names.reply).getByRole('textbox', { name: 'Reply' })).toHaveValue('The beta decision');
  await expect(question(page, names.choice).getByRole('textbox', { name: 'Add a note' })).toHaveValue('The alpha explanation');
  await fake(page, 'revise', { title: names.choice, message: { title: 'Rollout revised', body: 'Review the new revision' } });
  await fake(page, 'retract', { title: names.groups });
  await expect(question(page, 'Rollout revised')).toBeVisible();
  await expect(question(page, 'Rollout revised').getByRole('radio', { name: 'Proceed' })).not.toBeChecked();
  await expect(question(page, names.choice).getByRole('textbox', { name: 'Add a note' })).toHaveValue('The alpha explanation');
  await expect(question(page, names.choice).getByRole('textbox', { name: 'Add a note' })).toBeDisabled();
  await expect(question(page, names.groups).getByRole('textbox', { name: 'Other' })).toHaveValue('The library');
  await expect(question(page, names.groups).getByRole('textbox', { name: 'Other' })).toBeDisabled();
  expect(sent).toEqual([]);
  await send(page).click();
  await expect(page.getByRole('status').filter({ hasText: '1 answer sent.' })).toBeVisible();
  expect(sent).toHaveLength(1);
  expect(sent[0].body).toEqual({ request_revision: 1, comment: 'The beta decision' });
});

test('the default-off feature exposes no questions page action', async ({ page }) => {
  await setup(page, false);
  await expect(page.getByTestId('row').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Answer questions', exact: true })).toHaveCount(0);
  await expect(page.locator('.questions-page')).toHaveCount(0);
});

test('partial failure retries only its original item and frozen operation', async ({ page }) => {
  await setup(page);
  const sent = writes(page);
  const inbox = await (await page.request.get('/v2/inbox')).json();
  const choiceId = inbox.items.find((item: { message: { title: string } }) => item.message.title === names.choice).item_id;
  let first = true;
  await page.route(`**/v2/items/${choiceId}/answer`, async route => {
    if (!first) return route.continue();
    first = false;
    await route.fulfill({ status: 400, json: { error: 'invalid_field', retryable: false } });
  });
  await fill(page, false);
  await send(page).click();
  await expect(page.getByRole('status').filter({ hasText: '1 answer sent.' })).toBeVisible();
  await expect(card(page, names.choice).getByRole('status').filter({ hasText: 'Could not send' })).toBeVisible();
  await expect(question(page, names.reply)).toHaveCount(0);
  const before = sent.slice();
  expect(before).toHaveLength(2);
  await send(page).click();
  await expect(page.getByRole('status').filter({ hasText: '2 answers sent.' })).toBeVisible();
  expect(sent).toHaveLength(3);
  const attempts = sent.filter(w => w.id === choiceId);
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toEqual(attempts[0]);
});

test('a lost committed response is replayed under the same key without resending its sibling', async ({ page }) => {
  await setup(page);
  const sent = writes(page);
  const inbox = await (await page.request.get('/v2/inbox')).json();
  const choiceId = inbox.items.find((item: { message: { title: string } }) => item.message.title === names.choice).item_id;
  let first = true;
  await page.route(`**/v2/items/${choiceId}/answer`, async route => {
    if (!first) return route.continue();
    first = false;
    await route.fetch();
    await route.abort('connectionreset');
  });
  await fill(page, false);
  await send(page).click();
  await expect(page.getByRole('status').filter({ hasText: '2 answers sent.' })).toBeVisible({ timeout: 15000 });
  const attempts = sent.filter(w => w.id === choiceId);
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toEqual(attempts[0]);
  expect(sent.filter(w => w.id !== choiceId)).toHaveLength(1);
});

test('stale and retracted write responses keep old drafts and settle the other question', async ({ page }) => {
  await setup(page);
  const sent = writes(page);
  const inbox = await (await page.request.get('/v2/inbox')).json();
  const choiceId = inbox.items.find((item: { message: { title: string } }) => item.message.title === names.choice).item_id;
  const groupId = inbox.items.find((item: { message: { title: string } }) => item.message.title === names.groups).item_id;
  const changed = new Set<string>();
  await page.route('**/v2/items/*/answer', async route => {
    const id = new URL(route.request().url()).pathname.split('/').at(-2)!;
    if (!changed.has(id)) {
      changed.add(id);
      if (id === choiceId) await fake(page, 'revise', { title: names.choice, message: { title: 'Changed before send', body: 'A new revision' } });
      if (id === groupId) await fake(page, 'retract', { title: names.groups });
    }
    await route.continue();
  });
  await fill(page);
  await send(page).click();
  await expect(page.getByRole('status').filter({ hasText: '1 answer sent.' })).toBeVisible();
  await expect(question(page, 'Changed before send')).toBeVisible();
  await expect(question(page, names.choice).getByRole('textbox', { name: 'Add a note' })).toHaveValue('The alpha explanation');
  await expect(question(page, names.choice).getByRole('textbox', { name: 'Add a note' })).toBeDisabled();
  await expect(question(page, names.groups).getByRole('textbox', { name: 'Other' })).toHaveValue('The library');
  await expect(question(page, names.groups).getByRole('textbox', { name: 'Other' })).toBeDisabled();
  expect(sent).toHaveLength(3);
  await expect(send(page)).toBeDisabled();
});

test('closing and reopening during Send cannot start another batch', async ({ page }) => {
  await setup(page);
  const sent = writes(page);
  await fake(page, 'hold-answers');
  await fill(page, false);
  await send(page).click();
  await expect(page.getByRole('button', { name: 'Sending…', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Back to Inbox', exact: true }).click();
  await page.getByRole('button', { name: 'Answer questions', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Sending…', exact: true })).toBeDisabled();
  await expect(question(page, names.reply).getByRole('textbox', { name: 'Reply' })).toHaveValue('The beta decision');
  expect(sent).toHaveLength(1);
  await fake(page, 'release-answers');
  await expect(page.getByRole('status').filter({ hasText: '2 answers sent.' })).toBeVisible();
  expect(sent).toHaveLength(2);
  expect(new Set(sent.map(w => w.id)).size).toBe(2);
});

test('existing custom form preparation and draft restoration use the same page Send', async ({ page }) => {
  await setup(page);
  const sent = writes(page);
  const name = 'Which cover for the November issue?';
  const form = question(page, name);
  await form.getByRole('radio', { name: /Something else/ }).click();
  await send(page).click();
  await expect(card(page, name).getByRole('alert').filter({ hasText: 'Complete the response' })).toBeVisible();
  expect(sent).toEqual([]);
  await form.getByRole('radio', { name: /Use cover B/ }).click();
  await page.getByRole('button', { name: 'Back to Inbox', exact: true }).click();
  await page.getByRole('button', { name: 'Answer questions', exact: true }).click();
  await expect(form.getByRole('radio', { name: /Use cover B/ })).toBeChecked();
  await send(page).click();
  await expect(page.getByRole('status').filter({ hasText: '1 answer sent.' })).toBeVisible();
  expect(sent).toHaveLength(1);
  expect(sent[0].body).toEqual({ request_revision: 1, result: { cover: 'B' } });
});

test('an actionable process request keeps its existing answer route without adding Chat', async ({ page }) => {
  await setup(page);
  await fake(page, 'send', { message: { sender_id: 'process:checks', message_id: 'approval', sender_kind: 'process',
    title: 'Approve the automated check?', message_type: 'request',
    answer_ui: { schema: 'attention-client.actions/1', actions: [{ id: 'approve', label: 'Approve check', kind: 'value', value: true }] } } });
  const form = question(page, 'Approve the automated check?');
  await expect(form).toBeVisible();
  await expect(form.getByRole('button', { name: /^Chat/ })).toHaveCount(0);
  const sent = writes(page);
  await form.getByRole('radio', { name: 'Approve check' }).click();
  await send(page).click();
  await expect(page.getByRole('status').filter({ hasText: '1 answer sent.' })).toBeVisible();
  expect(sent).toHaveLength(1);
  expect(sent[0].body).toEqual({ request_revision: 1, choice: 'approve' });
});

test('editing a failed simple choice creates a new intent rather than retrying the old answer', async ({ page }) => {
  await setup(page, true, false);
  const sent = writes(page);
  let first = true;
  await page.route('**/v2/items/*/answer', async route => {
    if (!first) return route.continue();
    first = false;
    await route.fulfill({ status: 400, json: { error: 'invalid_field', retryable: false } });
  });
  await question(page, names.choice).getByRole('radio', { name: 'Proceed' }).click();
  await send(page).click();
  await expect(card(page, names.choice).getByRole('status').filter({ hasText: 'Could not send' })).toBeVisible();
  await question(page, names.choice).getByRole('radio', { name: 'No comment' }).click();
  await send(page).click();
  await expect(page.getByRole('status').filter({ hasText: '1 answer sent.' })).toBeVisible();
  expect(sent).toHaveLength(2);
  expect(sent[1].key).not.toBe(sent[0].key);
  expect(sent[1].body).toEqual({ request_revision: 1 });
});

for (const width of [390, 1280]) test(`Questions keeps an ordinary Detail failure and retries its frozen reply at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 });
  await setup(page);
  await question(page, names.reply).getByRole('radio', { name: 'Reply', exact: true }).click();
  await question(page, names.reply).getByRole('textbox', { name: 'Reply', exact: true }).fill('An earlier page draft');
  await page.getByRole('button', { name: 'Back to Inbox' }).click();
  await page.getByTestId('row').filter({ hasText: names.reply }).click();
  const sent = writes(page);
  let disconnected = true;
  await page.route('**/v2/items/*/answer', route => disconnected ? route.abort('connectionreset') : route.continue());
  await page.getByRole('radio', { name: 'Reply', exact: true }).click();
  await page.getByRole('textbox', { name: 'Reply', exact: true }).fill('The frozen Detail answer');
  await page.getByRole('button', { name: 'Send answer', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Retry', exact: true })).toBeVisible();
  await page.goBack();
  await page.getByRole('button', { name: 'Answer questions', exact: true }).click();
  await expect(question(page, names.reply).getByRole('textbox', { name: 'Reply', exact: true })).toHaveValue('The frozen Detail answer');
  await expect(card(page, names.reply).getByRole('status').filter({ hasText: 'Could not send' })).toBeVisible();
  const original = sent[0];
  disconnected = false;
  await send(page).click();
  await expect(page.getByRole('status').filter({ hasText: '1 answer sent.' })).toBeVisible();
  expect(sent.length).toBeGreaterThan(1);
  for (const write of sent) expect(write).toEqual(original);
  expect(original.body).toEqual({ request_revision: 1, comment: 'The frozen Detail answer' });
});

test('an ordinary Detail send remains in flight on Questions without creating another write', async ({ page }) => {
  await setup(page);
  await page.getByRole('button', { name: 'Back to Inbox' }).click();
  await page.getByTestId('row').filter({ hasText: names.reply }).click();
  const sent = writes(page);
  await fake(page, 'hold-answers');
  await page.getByRole('radio', { name: 'Reply', exact: true }).click();
  await page.getByRole('textbox', { name: 'Reply', exact: true }).fill('Still sending from Detail');
  await page.getByRole('button', { name: 'Send answer', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Sending', exact: true })).toBeVisible();
  await page.goBack();
  await page.getByRole('button', { name: 'Answer questions', exact: true }).click();
  await expect(question(page, names.reply).getByRole('textbox', { name: 'Reply', exact: true })).toHaveValue('Still sending from Detail');
  await expect(send(page)).toBeDisabled();
  expect(sent).toHaveLength(1);
  await fake(page, 'release-answers');
  await expect(page.getByRole('status').filter({ hasText: '1 answer sent.' })).toBeVisible();
  expect(sent).toHaveLength(1);
});

test('an older Detail failure is not applied to a replacement request revision', async ({ page }) => {
  await setup(page);
  await page.getByRole('button', { name: 'Back to Inbox' }).click();
  await page.getByTestId('row').filter({ hasText: names.reply }).click();
  const sent = writes(page);
  await fake(page, 'fail-answers', { on: true });
  await page.getByRole('radio', { name: 'Reply', exact: true }).click();
  await page.getByRole('textbox', { name: 'Reply', exact: true }).fill('Old revision answer');
  await page.getByRole('button', { name: 'Send answer', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Retry', exact: true })).toBeVisible();
  await fake(page, 'revise', { title: names.reply, message: { body: 'A replacement revision' } });
  await expect(question(page, names.reply).getByText('A replacement revision', { exact: true })).toBeVisible();
  await page.goBack();
  await page.getByRole('button', { name: 'Answer questions', exact: true }).click();
  const editor = question(page, names.reply).filter({ hasText: 'A replacement revision' });
  await editor.getByRole('radio', { name: 'Reply', exact: true }).click();
  await expect(editor.getByRole('textbox', { name: 'Reply', exact: true })).toHaveValue('');
  const earlier = question(page, names.reply).filter({ hasNotText: 'A replacement revision' });
  await expect(earlier.getByRole('textbox', { name: 'Reply', exact: true })).toHaveValue('Old revision answer');
  await expect(earlier.getByRole('textbox', { name: 'Reply', exact: true })).toBeDisabled();
  await expect(earlier.getByRole('button', { name: 'Edit', exact: true })).toBeDisabled();
  await editor.getByRole('textbox', { name: 'Reply', exact: true }).fill('Answer to the replacement');
  await fake(page, 'fail-answers', { on: false });
  await send(page).click();
  await expect(page.getByRole('status').filter({ hasText: '1 answer sent.' })).toBeVisible();
  const replacement = sent.filter(write => (write.body as { request_revision: number }).request_revision === 2);
  expect(replacement).toHaveLength(1);
  expect(replacement[0].key).not.toBe(sent[0].key);
  expect(replacement[0].body).toEqual({ request_revision: 2, comment: 'Answer to the replacement' });
  for (const earlier of sent.filter(write => !replacement.includes(write))) expect(earlier).toEqual(sent[0]);
});
