import { expect, test, type Page } from '@playwright/test';

const title = 'Resize choice request';
const fake = (page: Page, action: string, data: unknown = {}) => page.request.post(`/__fake/${action}`, { data });
const pick = (page: Page) => page.getByRole('radio', { name: 'Proceed', exact: true });
const send = (page: Page) => page.getByRole('button', { name: 'Send answer', exact: true });

async function setup(page: Page, notes = false) {
  await fake(page, 'reset');
  await fake(page, 'choice-notes', { on: notes });
  await fake(page, 'send', { chat: true, message: {
    sender_id: 'agent:example', message_id: 'resize-choice', message_type: 'request', title,
    answer_ui: { schema: 'attention-client.actions/1', actions: [
      { id: 'proceed', kind: 'value', label: 'Proceed', value: 'proceed' },
      { id: 'reply', kind: 'text', label: 'Reply' },
    ] },
  } });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/inbox#preview');
  await page.getByTestId('row').filter({ hasText: title }).click();
}

async function resize(page: Page, width: number) {
  await page.setViewportSize({ width, height: width < 720 ? 844 : 800 });
  await expect(page.locator('.app')).toHaveClass(width < 720 ? /app--phone/ : /app--medium/);
}

function answerWrites(page: Page) {
  const writes: { path: string; body: unknown; key?: string }[] = [];
  page.on('request', r => {
    const path = new URL(r.url()).pathname;
    if (r.method() === 'POST' && /\/(answer|seen|acknowledge)$/.test(path)) writes.push({ path, body: r.postDataJSON(), key: r.headers()['idempotency-key'] });
  });
  return writes;
}

for (const theme of ['light', 'dark'] as const) {
  test(`unsent ordinary choice survives phone/split resize and sends only explicitly in ${theme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme });
    await setup(page);
    const writes = answerWrites(page);
    await pick(page).click();
    for (const width of [900, 390, 420, 390]) {
      await resize(page, width);
      await expect(pick(page)).toBeChecked();
      await expect(send(page)).toBeEnabled();
      await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
      expect(writes).toEqual([]);
      if (width === 900 || width === 390) await page.screenshot({ path: `test-results/screens/resize-choice-${theme}-${width}.png` });
    }
    await send(page).click();
    await expect(page.getByTestId('answered')).toContainText('Proceed');
    expect(writes).toHaveLength(1);
    expect(writes[0].body).toEqual({ request_revision: 1, choice: 'proceed' });
  });
}

test('choice, note and written reply remain valid across responsive remounts', async ({ page }) => {
  await setup(page, true);
  const writes = answerWrites(page);
  await pick(page).click();
  await page.getByRole('textbox', { name: 'Add a note' }).fill('An unsent explanation');
  await resize(page, 900);
  await expect(pick(page)).toBeChecked();
  await expect(page.getByRole('textbox', { name: 'Add a note' })).toHaveValue('An unsent explanation');
  await page.getByRole('radio', { name: 'Other', exact: true }).click();
  await expect(send(page)).toBeDisabled();
  await resize(page, 390);
  await expect(page.getByRole('radio', { name: 'Other', exact: true })).toBeChecked();
  await expect(send(page)).toBeDisabled();
  await page.getByRole('textbox', { name: 'Other', exact: true }).fill('A separate written reply');
  await resize(page, 900);
  await expect(page.getByRole('textbox', { name: 'Other', exact: true })).toHaveValue('A separate written reply');
  await expect(send(page)).toBeEnabled();
  expect(writes).toEqual([]);
  await send(page).click();
  await expect(page.getByTestId('answered')).toContainText('A separate written reply');
  expect(writes).toHaveLength(1);
  expect(writes[0].body).toEqual({ request_revision: 1, comment: 'A separate written reply' });
});

test('a different item, revision or deliberate Settings visit resets the unsent choice', async ({ page }) => {
  await setup(page);
  const writes = answerWrites(page);
  await pick(page).click();
  await resize(page, 900);
  await expect(pick(page)).toBeChecked();
  await page.getByTestId('row').filter({ hasText: 'Approve the survey questions?' }).click();
  await expect(send(page)).toBeDisabled();
  await page.getByTestId('row').filter({ hasText: title }).click();
  await expect(pick(page)).not.toBeChecked();
  await expect(send(page)).toBeDisabled();
  await pick(page).click();
  await fake(page, 'revise', { title, message: { body: 'Revised request details' } });
  await expect(page.locator('.detail').getByText('Revised request details')).toBeVisible();
  await expect(pick(page)).not.toBeChecked();
  await expect(send(page)).toBeDisabled();
  await pick(page).click();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Back to inbox', exact: true }).click();
  await expect(pick(page)).not.toBeChecked();
  await expect(send(page)).toBeDisabled();
  expect(writes).toEqual([]);
});

test('resizing an in-flight ordinary choice does not send it again', async ({ page }) => {
  await setup(page);
  await fake(page, 'hold-answers');
  const writes = answerWrites(page);
  await pick(page).click();
  await send(page).click();
  await expect(page.locator('.choice--sending')).toContainText('Proceed');
  for (const width of [900, 390]) {
    await resize(page, width);
    await expect(page.locator('.choice--sending')).toContainText('Proceed');
    await expect(send(page)).toBeDisabled();
    expect(writes).toHaveLength(1);
  }
  await fake(page, 'release-answers');
  await expect(page.getByTestId('answered')).toContainText('Proceed');
  expect(writes).toHaveLength(1);
});

test('resizing a failed noted choice preserves its frozen Retry operation', async ({ page }) => {
  await setup(page, true);
  await fake(page, 'fail-answers', { on: true });
  await pick(page).click();
  await page.getByRole('textbox', { name: 'Add a note' }).fill('Frozen explanation');
  const writes = answerWrites(page);
  await send(page).click();
  await expect(page.getByRole('button', { name: 'Retry', exact: true })).toBeVisible();
  const count = writes.length;
  for (const width of [900, 390]) {
    await resize(page, width);
    await expect(page.getByRole('textbox', { name: 'Add a note' })).toHaveValue('Frozen explanation');
    await expect(send(page)).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Retry', exact: true })).toBeVisible();
    expect(writes).toHaveLength(count);
  }
  await fake(page, 'fail-answers', { on: false });
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.getByTestId('answered')).toContainText('Frozen explanation');
  expect(writes.at(-1)).toEqual(writes[0]);
});

test('plain Reply does not reuse the selected value or become sendable while empty after resize', async ({ page }) => {
  await setup(page);
  const writes = answerWrites(page);
  await pick(page).click();
  await page.getByRole('radio', { name: 'Reply', exact: true }).click();
  await resize(page, 900);
  await expect(page.getByRole('radio', { name: 'Reply', exact: true })).toBeChecked();
  await expect(send(page)).toBeDisabled();
  await page.getByRole('textbox', { name: 'Reply', exact: true }).fill('A plain written answer');
  await resize(page, 390);
  await expect(page.getByRole('textbox', { name: 'Reply', exact: true })).toHaveValue('A plain written answer');
  expect(writes).toEqual([]);
  await send(page).click();
  await expect(page.getByTestId('answered')).toContainText('A plain written answer');
  expect(writes).toHaveLength(1);
  expect(writes[0].body).toEqual({ request_revision: 1, comment: 'A plain written answer' });
});
