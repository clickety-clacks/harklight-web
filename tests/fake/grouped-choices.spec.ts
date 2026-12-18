import { expect, test, type Page } from '@playwright/test';

// Grouped choices (Server docs/grouped-choices.md): one request asks several
// questions; each has its own choices and its own Other, and every one is
// answered before the checkmark sends them together.

const control = (page: Page, path: string, data: unknown = {}) => page.request.post(`/__fake/${path}`, { data }).then((r) => r.json());

const title = 'Plan the offsite';

async function grouped(page: Page, notes = true) {
  await control(page, 'reset');
  await control(page, 'choice-notes', { on: notes });
  await control(page, 'send', {
    message: {
      sender_id: 'example:planner', message_id: 'offsite', title, message_type: 'request',
      answer_ui: {
        schema: 'attention-client.choice-groups/1',
        groups: [
          { id: 'day', question: 'Which day?', actions: [
            { id: 'tue', label: 'Tuesday', kind: 'value', value: 'tue' },
            { id: 'thu', label: 'Thursday', kind: 'value', value: 'thu' },
            { id: 'harklight:other', label: 'Other', kind: 'text' },
          ] },
          { id: 'place', question: 'Where?', actions: [
            { id: 'office', label: 'Office', kind: 'value', value: { site: 'office' } },
            { id: 'park', label: 'Park', kind: 'value', value: { site: 'park' } },
            { id: 'harklight:other', label: 'Other', kind: 'text' },
          ] },
        ],
      },
    },
  });
  await page.goto('/inbox');
  await page.getByTestId('row').filter({ hasText: title }).click();
}

const group = (page: Page, question: string) => page.getByRole('radiogroup', { name: question });
const send = (page: Page) => page.getByRole('button', { name: 'Send answer' });

test('each question shows its own choices and Other; the checkmark waits for every answer', async ({ page }) => {
  await grouped(page);
  await expect(page.getByText('Which day?', { exact: true })).toBeVisible();
  await expect(page.getByText('Where?', { exact: true })).toBeVisible();
  for (const q of ['Which day?', 'Where?']) await expect(group(page, q).getByRole('radio', { name: 'Other' })).toBeVisible();
  await expect(send(page)).toHaveClass(/tool--incomplete/);

  await group(page, 'Which day?').getByRole('radio', { name: 'Tuesday' }).click();
  await expect(send(page)).toHaveClass(/tool--incomplete/);
  // Other counts once it has text.
  await group(page, 'Where?').getByRole('radio', { name: 'Other' }).click();
  await expect(send(page)).toHaveClass(/tool--incomplete/);
  await group(page, 'Where?').getByRole('textbox', { name: 'Other' }).fill('The library meeting room');
  await expect(send(page)).not.toHaveClass(/tool--incomplete/);
  // Picking in one group leaves the other's answer alone.
  await group(page, 'Which day?').getByRole('radio', { name: 'Thursday' }).click();
  await expect(group(page, 'Where?').getByRole('textbox', { name: 'Other' })).toHaveValue('The library meeting room');
  await group(page, 'Which day?').getByRole('textbox', { name: 'Add a note' }).fill('Morning if possible');

  await send(page).click();
  const answered = page.getByTestId('answered');
  await expect(answered).toContainText('Which day?');
  await expect(answered).toContainText('Thursday');
  await expect(answered).toContainText('Morning if possible');
  await expect(answered).toContainText('Where?');
  await expect(answered).toContainText('The library meeting room');
  expect((await control(page, 'state')).answerFrames.at(-1).body).toEqual({
    request_revision: 1,
    groups: [
      { id: 'day', choice: 'thu', comment: 'Morning if possible' },
      { id: 'place', comment: 'The library meeting room' },
    ],
  });

  // The answered item keeps each question's answer after a reload.
  await page.reload();
  await page.getByTestId('row').filter({ hasText: title }).click();
  await expect(page.getByTestId('answered')).toContainText('Thursday');
  await expect(page.getByTestId('answered')).toContainText('The library meeting room');
});

test('without choice notes no note field is offered and no note is sent', async ({ page }) => {
  await grouped(page, false);
  await group(page, 'Which day?').getByRole('radio', { name: 'Tuesday' }).click();
  await expect(page.getByRole('textbox', { name: 'Add a note' })).toHaveCount(0);
  await group(page, 'Where?').getByRole('radio', { name: 'Park' }).click();
  await send(page).click();
  await expect(page.getByTestId('answered')).toContainText('Park');
  expect((await control(page, 'state')).answerFrames.at(-1).body).toEqual({
    request_revision: 1,
    groups: [{ id: 'day', choice: 'tue' }, { id: 'place', choice: 'park' }],
  });
});

test('No comment answers the whole request', async ({ page }) => {
  await grouped(page);
  await group(page, 'Which day?').getByRole('radio', { name: 'Tuesday' }).click();
  await page.getByRole('radio', { name: 'No comment' }).click();
  await expect(group(page, 'Which day?').getByRole('radio', { name: 'Tuesday' })).toHaveAttribute('aria-checked', 'false');
  await send(page).click();
  await expect(page.getByTestId('answered')).toContainText('No comment');
  expect((await control(page, 'state')).answerFrames.at(-1).body).toEqual({ request_revision: 1 });
});

test('a failed send keeps every answer for Retry with the same key; Edit makes a new send', async ({ page }) => {
  await grouped(page);
  await control(page, 'fail-answers', { on: true });
  await group(page, 'Which day?').getByRole('radio', { name: 'Tuesday' }).click();
  await group(page, 'Where?').getByRole('radio', { name: 'Office' }).click();
  await send(page).click();
  const retry = page.getByTestId('form-failed');
  await expect(retry).toBeVisible();
  await retry.click();
  await expect(retry).toBeVisible();
  let frames = (await control(page, 'state')).answerFrames;
  expect(frames.at(-1)).toEqual(frames.at(-2));
  const key = frames.at(-1).op_id;
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await control(page, 'fail-answers', { on: false });
  await expect(group(page, 'Which day?').getByRole('radio', { name: 'Tuesday' })).toHaveAttribute('aria-checked', 'true');
  await group(page, 'Where?').getByRole('radio', { name: 'Park' }).click();
  await send(page).click();
  await expect(page.getByTestId('answered')).toContainText('Park');
  frames = (await control(page, 'state')).answerFrames;
  expect(frames.at(-1).op_id).not.toBe(key);
  expect(frames.at(-1).body.groups).toEqual([{ id: 'day', choice: 'tue' }, { id: 'place', choice: 'park' }]);
});

test('typing stays in the field clicked when several Other fields are open', async ({ page }) => {
  await grouped(page);
  await group(page, 'Which day?').getByRole('radio', { name: 'Other' }).click();
  await group(page, 'Where?').getByRole('radio', { name: 'Other' }).click();
  await group(page, 'Where?').getByRole('textbox', { name: 'Other' }).click();
  await page.keyboard.type('library');
  await expect(group(page, 'Where?').getByRole('textbox', { name: 'Other' })).toHaveValue('library');
  await expect(group(page, 'Which day?').getByRole('textbox', { name: 'Other' })).toHaveValue('');
  // A note typed in another question stays a note, with an Other still empty.
  await group(page, 'Which day?').getByRole('radio', { name: 'Tuesday' }).click();
  await group(page, 'Where?').getByRole('radio', { name: 'Other' }).click();
  await group(page, 'Where?').getByRole('textbox', { name: 'Other' }).fill('');
  await group(page, 'Which day?').getByRole('textbox', { name: 'Add a note' }).click();
  await page.keyboard.type('Early');
  await expect(group(page, 'Which day?').getByRole('textbox', { name: 'Add a note' })).toHaveValue('Early');
  await expect(group(page, 'Where?').getByRole('textbox', { name: 'Other' })).toHaveValue('');
});

test('a grouped request answered elsewhere with a written reply, or with no outcome, reads as any item', async ({ page }) => {
  await grouped(page);
  await control(page, 'answer-elsewhere', { title, text: 'Let us talk on Monday' });
  await expect(page.getByTestId('answered')).toContainText('Let us talk on Monday');
  await grouped(page);
  await control(page, 'answer-elsewhere', { title, text: null });
  await expect(page.getByTestId('answered')).toContainText('Answered');
});

test('an Other field picked with text, then cleared, does not take focus later', async ({ page }) => {
  await grouped(page);
  const dayOther = group(page, 'Which day?').getByRole('textbox', { name: 'Other' });
  await group(page, 'Where?').getByRole('radio', { name: 'Park' }).click();
  await group(page, 'Which day?').getByRole('radio', { name: 'Other' }).click();
  await dayOther.fill('abc');
  await group(page, 'Which day?').getByRole('radio', { name: 'Tuesday' }).click();
  await group(page, 'Which day?').getByRole('radio', { name: 'Other' }).click();
  await dayOther.fill('');
  await group(page, 'Where?').getByRole('textbox', { name: 'Add a note' }).click();
  await page.keyboard.type('near the pond');
  await expect(group(page, 'Where?').getByRole('textbox', { name: 'Add a note' })).toHaveValue('near the pond');
  await expect(dayOther).toHaveValue('');
});

test('the checkmark with unanswered questions scrolls to the next one and sends nothing', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 360 });
  await grouped(page);
  const sent = async () => (await control(page, 'state')).answerFrames.length;
  const before = await sent();
  const where = group(page, 'Where?').getByRole('radio', { name: 'Park' });
  await expect(where).not.toBeInViewport();

  // Nothing answered: the first unanswered question is the next one.
  await send(page).click();
  await expect(group(page, 'Which day?').getByRole('radio', { name: 'Tuesday' })).toBeInViewport();
  // Pressing again moves on to the next unanswered question.
  await send(page).click();
  await expect(where).toBeInViewport();
  // After the last one it wraps to the first still unanswered.
  await send(page).click();
  await expect(group(page, 'Which day?').getByRole('radio', { name: 'Tuesday' })).toBeInViewport();
  expect(await sent()).toBe(before);
  await expect(page.getByTestId('answered')).toHaveCount(0);

  // Answer one; the checkmark now goes to the one left.
  await group(page, 'Which day?').getByRole('radio', { name: 'Tuesday' }).click();
  await send(page).click();
  await expect(where).toBeInViewport();
  expect(await sent()).toBe(before);

  // All answered: the checkmark sends the answer as before.
  await where.click();
  await send(page).click();
  await expect(page.getByTestId('answered')).toContainText('Park');
  expect(await sent()).toBe(before + 1);
});
