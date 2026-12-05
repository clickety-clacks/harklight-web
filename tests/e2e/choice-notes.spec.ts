import { expect, test, type Page } from '@playwright/test';

const control = (page: Page, path: string, data: unknown = {}) => page.request.post(`/__fake/${path}`, { data }).then(r => r.json());
const title = 'Choice notes question';
async function question(page: Page, capable = true, text = true, shared?: 'everyone' | 'first') {
  await control(page, 'reset');
  await control(page, 'choice-notes', { on: capable });
  if (shared) await control(page, 'shared-messages', { on: true, viewer: 'answerer' });
  const person = { kind: 'person', id: 'fixture-dana', display_name: 'Dana' };
  await control(page, 'send', {
    message: { sender_id: 'example:question', message_id: 'notes', title, message_type: 'request',
      answer_ui: { schema: 'attention-client.actions/1', actions: [
        ...(text ? [{ id: 'written', kind: 'text', label: 'Explain why' }] : []),
        { id: 'yes', kind: 'value', label: 'Yes', value: 'yes' },
      ] } },
    ...(shared ? { shared: { shared_id: 'example-notes', chat_writable: true, can_answer: true, answer_policy: { kind: shared }, members: [{ person, seen_revision: null, seen_at_ms: null }], answers: [] } } : {}),
  });
  await page.goto('/inbox');
  await page.getByTestId('row').filter({ hasText: title }).click();
}

for (const width of [390, 1280]) for (const colorScheme of ['light', 'dark'] as const) {
  test(`Other and optional note at ${width} ${colorScheme}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme });
    await question(page);
    const radios = page.getByRole('radiogroup', { name: 'Answer', exact: true }).getByRole('radio');
    await expect(radios).toHaveText(['Yes', 'Other', 'No comment']);
    await page.getByRole('radio', { name: 'Other', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Send answer' })).toBeDisabled();
    await page.getByRole('textbox', { name: 'Other', exact: true }).fill('Another possibility');
    await page.screenshot({ path: info.outputPath(`other-${width}-${colorScheme}.png`), fullPage: true });
    await page.getByRole('button', { name: 'Send answer' }).click();
    await expect(page.getByTestId('answered')).toContainText('Another possibility');
    expect((await control(page, 'state')).answerFrames.at(-1).body).toEqual({ request_revision: 1, comment: 'Another possibility' });
    await question(page);
    await page.getByRole('radio', { name: 'Yes', exact: true }).click();
    await page.getByRole('textbox', { name: 'Add a note', exact: true }).fill('Please keep the original date.');
    await page.screenshot({ path: info.outputPath(`note-${width}-${colorScheme}.png`), fullPage: true });
    await page.getByRole('button', { name: 'Send answer' }).click();
    await expect(page.getByTestId('answered')).toContainText('Please keep the original date.');
    expect((await control(page, 'state')).answerFrames.at(-1).body).toEqual({ request_revision: 1, choice: 'yes', comment: 'Please keep the original date.' });
    await page.reload();
    await page.getByTestId('row').filter({ hasText: title }).click();
    await expect(page.getByTestId('answered')).toContainText('Please keep the original date.');
  });
}

test('older server keeps its text label and adds Reply to choices-only requests without notes', async ({ page }) => {
  await question(page, false);
  await expect(page.getByRole('radio', { name: 'Explain why' })).toBeVisible();
  await page.getByRole('radio', { name: 'Yes', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Add a note' })).toHaveCount(0);
  await question(page, false, false);
  await expect(page.getByRole('radio', { name: 'Reply', exact: true })).toBeVisible();
});

test('stored choices-only request gets Other and whitespace-only note is omitted', async ({ page }) => {
  await question(page, true, false);
  await expect(page.getByRole('radio', { name: 'Other', exact: true })).toBeVisible();
  await page.getByRole('radio', { name: 'Yes', exact: true }).click();
  await page.getByRole('textbox', { name: 'Add a note' }).fill('   ');
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(page.getByTestId('answered')).toContainText('Yes');
  expect((await control(page, 'state')).answerFrames.at(-1).body).toEqual({ request_revision: 1, choice: 'yes' });
});

for (const policy of ['everyone', 'first'] as const) test(`shared ${policy} choice sends and displays note`, async ({ page }) => {
  await question(page, true, true, policy);
  await page.getByRole('radio', { name: 'Yes', exact: true }).click();
  await page.getByRole('textbox', { name: 'Add a note' }).fill('Shared explanation');
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(page.getByTestId('answered').filter({ hasText: 'Shared explanation' })).toBeVisible();
  expect((await control(page, 'state')).answerFrames.at(-1).body).toEqual({ request_revision: 1, choice: 'yes', comment: 'Shared explanation' });
});

test('Retry preserves choice, note and key; Edit creates a new intent', async ({ page }) => {
  await question(page);
  await control(page, 'fail-answers', { on: true });
  await page.getByRole('radio', { name: 'Yes', exact: true }).click();
  const note = page.getByRole('textbox', { name: 'Add a note' });
  await note.fill('First note');
  await page.getByRole('button', { name: 'Send answer' }).click();
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Retry', exact: true })).toBeVisible();
  // The failed note keeps its card: Edit sits inside it, clear of Retry.
  const card = page.locator('.choice-noted');
  await expect(card).toHaveClass(/replycard--failed/);
  const box = (await card.boundingBox())!;
  const edit = (await page.getByRole('button', { name: 'Edit', exact: true }).boundingBox())!;
  const retry = (await page.getByRole('button', { name: 'Retry', exact: true }).boundingBox())!;
  expect(edit.y).toBeGreaterThanOrEqual(box.y);
  expect(edit.y + edit.height).toBeLessThanOrEqual(box.y + box.height);
  expect(edit.y >= retry.y + retry.height || edit.y + edit.height <= retry.y).toBe(true);
  let frames = (await control(page, 'state')).answerFrames;
  expect(frames.at(-1)).toEqual(frames.at(-2));
  const originalKey = frames.at(-1).op_id;
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await note.fill('Revised note');
  await control(page, 'fail-answers', { on: false });
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(page.getByTestId('answered')).toContainText('Revised note');
  frames = (await control(page, 'state')).answerFrames;
  expect(frames.at(-1).op_id).not.toBe(originalKey);
  expect(frames.at(-1).body).toEqual({ request_revision: 1, choice: 'yes', comment: 'Revised note' });
});

for (const policy of ['everyone', 'first'] as const) test(`shared ${policy} answer rows show another person's note`, async ({ page }) => {
  await question(page, true, true, policy);
  const speaker = { kind: 'person', id: 'fixture-lee', display_name: 'Lee' };
  await control(page, 'send', {
    message: { sender_id: 'example:question', message_id: 'others', title: 'Shared answer notes', message_type: 'request',
      answer_ui: { schema: 'attention-client.actions/1', actions: [{ id: 'yes', kind: 'value', label: 'Yes', value: 'yes' }] } },
    shared: { shared_id: 'example-other-notes', can_answer: false, chat_writable: true, answer_policy: { kind: policy }, members: [],
      answers: [{ person_id: speaker.id, terminal: { state: 'answered', answer_id: 'example-other-answer', speaker, at_ms: 1, answer: { kind: 'choice', id: 'yes', label: 'Yes', note: 'Another person’s explanation' } } }] },
  });
  await page.goto('/inbox');
  await page.getByTestId('row').filter({ hasText: 'Shared answer notes' }).click();
  const card = page.getByTestId('answered');
  await expect(card).toContainText('Answered by Lee · Yes');
  await expect(card).toContainText('Another person’s explanation');
});
