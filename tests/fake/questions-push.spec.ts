import { expect, test, type Page } from '@playwright/test';

const own = 'A saved planning answer';
const other = 'A notification question';
const q = (page: Page, title = own) => page.getByRole('region', { name: title, exact: true });
const fake = (page: Page, action: string, data: unknown = {}) => page.request.post(`/__fake/${action}`, { data });

async function setup(page: Page, width: number) {
  await page.setViewportSize({ width, height: 844 });
  await fake(page, 'reset');
  await page.route('**/app/config.json', route => route.fulfill({ json: {
    flags: { webClient: true, answerForms: true, waitingQuestions: true, browserPush: true },
  } }));
  for (const [id, title] of [['saved', own], ['notification', other]]) await fake(page, 'send', { message: {
    sender_id: 'agent:planning', message_id: id, message_type: 'request', title,
    answer_ui: { schema: 'attention-client.actions/1', actions: [{ id: 'reply', kind: 'text', label: 'Reply' }] },
  } });
  const inbox = await (await page.request.get('/v2/inbox')).json();
  const id = (title: string) => inbox.items.find((item: any) => item.message.title === title).item_id as string;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const writes: { key?: string; body: unknown }[] = [];
  page.on('request', request => {
    if (request.method() === 'POST' && /\/(answer|seen|acknowledge|viewed)$/.test(new URL(request.url()).pathname))
      writes.push({ key: request.headers()['idempotency-key'], body: request.postDataJSON() });
  });
  return { id, gate, release: () => release(), writes };
}

async function enter(page: Page) {
  await page.getByRole('button', { name: 'Answer questions', exact: true }).click();
  await q(page).getByRole('radio', { name: 'Reply', exact: true }).click();
  await q(page).getByRole('textbox', { name: 'Reply', exact: true }).fill('Keep this planning draft');
}

for (const width of [390, 1280]) {
  for (const failure of ['unavailable', 'wrong-account', 'sign-in', 'failed'] as const) {
    test(`Questions shows ${failure} notification feedback at ${width}px`, async ({ page }) => {
      const s = await setup(page, width);
      let itemReads = 0;
      await page.route(`**/v2/items/${s.id(other)}`, route => { itemReads++; return route.fulfill({ status: 404, json: {} }); });
      await page.route('**/v2/browser-push/intents/combined', async route => {
        await s.gate;
        const status = failure === 'unavailable' ? 200 : failure === 'wrong-account' ? 404 : failure === 'sign-in' ? 401 : 503;
        await route.fulfill({ status, json: status === 200 ? { item_id: s.id(other) } : {} });
      });
      await page.goto('/inbox?notification=combined');
      await enter(page);
      s.release();
      const text = failure === 'sign-in' ? 'Sign in to open this question.' : failure === 'failed'
        ? 'Could not open the notification. Try opening it again.' : 'This question is unavailable in this account.';
      await expect(page.getByRole('status').filter({ hasText: text })).toBeVisible();
      await expect(q(page).getByRole('textbox', { name: 'Reply', exact: true })).toHaveValue('Keep this planning draft');
      if (failure === 'sign-in') await expect(page.getByRole('link', { name: 'Sign in', exact: true })).toBeVisible();
      if (failure === 'wrong-account') {
        expect(itemReads).toBe(0);
        await expect(page.getByRole('link', { name: 'Account', exact: true })).toBeVisible();
      }
      if (failure === 'wrong-account') await page.screenshot({ path: `test-results/screens/questions-push-notice-${width}.png` });
      expect(s.writes).toEqual([]);
    });
  }

  test(`notification tap and Back keep the held Detail Retry at ${width}px`, async ({ page }) => {
    const s = await setup(page, width);
    await page.route('**/v2/browser-push/intents/combined', async route => {
      await s.gate;
      await route.fulfill({ json: { item_id: s.id(other) } });
    });
    let fail = true;
    await page.route(`**/v2/items/${s.id(own)}/answer`, route => fail
      ? route.fulfill({ status: 400, json: { error: 'invalid_field', retryable: false } }) : route.continue());
    await page.goto('/inbox?notification=combined');
    await page.getByTestId('row').filter({ hasText: own }).click();
    await q(page).getByRole('radio', { name: 'Reply', exact: true }).click();
    await q(page).getByRole('textbox', { name: 'Reply', exact: true }).fill('The held planning answer');
    await page.getByRole('button', { name: 'Send answer', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Retry', exact: true })).toBeVisible();
    await page.goBack();
    await page.getByRole('button', { name: 'Answer questions', exact: true }).click();
    await expect(q(page).getByRole('textbox', { name: 'Reply', exact: true })).toHaveValue('The held planning answer');
    s.release();
    await expect(page.getByRole('heading', { name: other, exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Questions', exact: true })).toHaveCount(0);
    expect(s.writes).toHaveLength(1);
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Questions', exact: true })).toBeVisible();
    await expect(q(page).getByRole('textbox', { name: 'Reply', exact: true })).toHaveValue('The held planning answer');
    await page.screenshot({ path: `test-results/screens/questions-push-retry-${width}.png` });
    fail = false;
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: '1 answer sent.' })).toBeVisible();
    expect(s.writes).toHaveLength(2);
    expect(s.writes[1]).toEqual(s.writes[0]);
  });

  for (const change of ['revision', 'terminal'] as const) test(`notification fresh ${change} keeps prior Questions draft at ${width}px`, async ({ page }) => {
    const s = await setup(page, width);
    await page.route('**/v2/browser-push/intents/combined', async route => {
      await s.gate;
      await route.fulfill({ json: { item_id: s.id(own) } });
    });
    await page.goto('/inbox?notification=combined');
    await enter(page);
    if (change === 'revision') await fake(page, 'revise', { title: own, message: { body: 'The replacement planning question' } });
    else await fake(page, 'retract', { title: own });
    s.release();
    if (change === 'revision') {
      await expect(page.getByRole('heading', { name: 'Questions', exact: true })).toHaveCount(0);
      await expect(q(page).getByText('The replacement planning question', { exact: true })).toBeVisible();
      await expect(q(page).getByRole('radio', { name: 'Reply', exact: true })).not.toBeChecked();
      await page.goBack();
    } else await expect(page.getByRole('status').filter({ hasText: 'This question is unavailable in this account.' })).toBeVisible();
    const saved = q(page).filter({ hasNotText: 'The replacement planning question' });
    await expect(saved.getByRole('textbox', { name: 'Reply', exact: true })).toHaveValue('Keep this planning draft');
    await expect(saved.getByRole('textbox', { name: 'Reply', exact: true })).toBeDisabled();
    expect(s.writes).toEqual([]);
  });
}
