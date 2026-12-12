// One ranked page, with each answer independently read by its originating
// Agent. The fixture owns enrollment, addresses and disposable credentials.
import type { Page } from '@playwright/test';
import { expect, test, type Sent } from './support/stack';

const question = (page: Page, title: string) => page.getByRole('region', { name: title, exact: true });
const send = (page: Page) => page.getByRole('button', { name: 'Send', exact: true });

test('ranked questions settle independently for two Agents and retain partial, stale and withdrawn drafts',
  { tag: ['@waiting-questions'] }, async ({ page, world }, info) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route('**/app/config.json', route => route.fulfill({ json: {
      flags: { webClient: true, answerForms: true, waitingQuestions: true },
    } }));
    const alpha = await world.agent('Planning agent');
    const beta = await world.agent('Review agent');
    // Register this browser's capabilities before sending grouped questions.
    await world.signIn(page);
    await expect(page.getByRole('button', { name: 'Answer questions', exact: true })).toBeVisible();
    const reply = await alpha.send({ title: 'A written decision', from: 'Planning', reply: true });
    const choice = await beta.send({ title: 'Choose the rollout', from: 'Review', importance: 'high', choices: [{ id: 'proceed', label: 'Proceed' }] });
    const groups = await alpha.send({ title: 'Plan the review', from: 'Planning', importance: 'now', choiceGroups: [
      { id: 'day', question: 'Which day?', choices: [{ id: 'thu', label: 'Thursday' }] },
      { id: 'place', question: 'Where?', choices: [{ id: 'office', label: 'Office' }] },
    ] });
    await beta.send({ title: 'An unrelated FYI', from: 'Review', type: 'fyi' });
    await page.getByRole('button', { name: 'Answer questions', exact: true }).click();
    await expect(question(page, groups.title)).toBeVisible();
    const items = (await (await page.request.get('/v2/inbox')).json()).items;
    const titles = [reply.title, choice.title, groups.title];
    expect(await page.locator('.questions-card .msg-title').allTextContents()).toEqual(
      items.filter((item: any) => titles.includes(item.message.title)).map((item: any) => item.message.title));
    await expect(page.getByText('An unrelated FYI', { exact: true })).toHaveCount(0);

    const writes: { id: string; key?: string; body: unknown }[] = [];
    page.on('request', request => {
      const match = new URL(request.url()).pathname.match(/^\/v2\/items\/([^/]+)\/answer$/);
      if (match && request.method() === 'POST') writes.push({ id: match[1], key: request.headers()['idempotency-key'], body: request.postDataJSON() });
    });
    await question(page, reply.title).getByRole('radio', { name: 'Reply', exact: true }).click();
    await question(page, reply.title).getByRole('textbox', { name: 'Reply', exact: true }).fill('Keep the original date');
    await question(page, choice.title).getByRole('radio', { name: 'Proceed', exact: true }).click();
    await question(page, choice.title).getByRole('textbox', { name: 'Add a note' }).fill('Use the reviewed plan');
    const group = question(page, groups.title);
    await group.getByRole('radiogroup', { name: 'Which day?' }).getByRole('radio', { name: 'Thursday' }).click();
    await group.getByRole('radiogroup', { name: 'Which day?' }).getByRole('textbox', { name: 'Add a note' }).fill('Morning');
    await group.getByRole('radiogroup', { name: 'Where?' }).getByRole('radio', { name: 'Other' }).click();
    await group.getByRole('radiogroup', { name: 'Where?' }).getByRole('textbox', { name: 'Other' }).fill('The library');
    expect(writes).toEqual([]);
    await page.screenshot({ path: info.outputPath('questions-phone.png') });
    await page.setViewportSize({ width: 1280, height: 844 });
    await page.screenshot({ path: info.outputPath('questions-desktop.png') });

    let fail = true;
    await page.route(`**/v2/items/${reply.itemId}/answer`, async route => {
      if (!fail) return route.continue();
      fail = false;
      await route.fulfill({ status: 400, json: { error: 'invalid_field', retryable: false } });
    });
    await send(page).click();
    await expect(page.getByRole('status').filter({ hasText: '2 answers sent.' })).toBeVisible();
    expect((await reply.by.message(reply)).terminal).toBeFalsy();
    expect((await choice.by.message(choice)).terminal.outcome).toMatchObject({ kind: 'choice', id: 'proceed', note: 'Use the reviewed plan' });
    expect((await groups.by.message(groups)).terminal.answer).toEqual({ day: 'thu', place: 'The library' });
    await page.getByRole('button', { name: 'Back to Inbox' }).click();
    await page.getByRole('button', { name: 'Answer questions', exact: true }).click();
    await expect(question(page, reply.title).getByRole('textbox', { name: 'Reply', exact: true })).toHaveValue('Keep the original date');
    await send(page).click();
    await expect(page.getByRole('status').filter({ hasText: '3 answers sent.' })).toBeVisible();
    expect((await reply.by.message(reply)).terminal.answer).toBe('Keep the original date');
    const retry = writes.filter(write => write.id === reply.itemId);
    expect(retry).toHaveLength(2);
    expect(retry[1]).toEqual(retry[0]);
    expect(writes.filter(write => write.id !== reply.itemId)).toHaveLength(2);

    const ordinary = await alpha.send({ title: 'A held Detail answer', from: 'Planning', reply: true });
    await page.getByRole('button', { name: 'Back to Inbox' }).click();
    await page.getByTestId('row').filter({ hasText: ordinary.title }).click();
    let failDetail = true;
    await page.route(`**/v2/items/${ordinary.itemId}/answer`, async route => {
      if (!failDetail) return route.continue();
      failDetail = false;
      await route.fulfill({ status: 400, json: { error: 'invalid_field', retryable: false } });
    });
    await page.getByRole('radio', { name: 'Reply', exact: true }).click();
    await page.getByRole('textbox', { name: 'Reply', exact: true }).fill('Keep this exact Detail answer');
    await page.getByRole('button', { name: 'Send answer', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Retry', exact: true })).toBeVisible();
    await page.goBack();
    await page.getByRole('button', { name: 'Answer questions', exact: true }).click();
    await expect(question(page, ordinary.title).getByRole('textbox', { name: 'Reply', exact: true })).toHaveValue('Keep this exact Detail answer');
    await send(page).click();
    await expect(page.getByRole('status').filter({ hasText: '4 answers sent.' })).toBeVisible();
    expect((await ordinary.by.message(ordinary)).terminal.answer).toBe('Keep this exact Detail answer');
    const detailRetry = writes.filter(write => write.id === ordinary.itemId);
    expect(detailRetry).toHaveLength(2);
    expect(detailRetry[1]).toEqual(detailRetry[0]);

    const stale = await alpha.send({ title: 'A changing question', from: 'Planning', reply: true });
    const withdrawn = await beta.send({ title: 'A withdrawn question', from: 'Review', reply: true });
    const lost = await beta.send({ title: 'A reply with a lost response', from: 'Review', reply: true });
    for (const item of [stale, withdrawn, lost]) {
      const editor = question(page, item.title);
      await editor.getByRole('radio', { name: 'Reply', exact: true }).click();
      await editor.getByRole('textbox', { name: 'Reply', exact: true }).fill(`Draft for ${item.title}`);
    }
    await page.route(`**/v2/items/${stale.itemId}/answer`, async route => {
      await stale.by.revise(stale, 'The question changed before this answer reached the Server');
      await route.continue();
    });
    await page.route(`**/v2/items/${withdrawn.itemId}/answer`, async route => {
      await withdrawn.by.retract(withdrawn);
      await route.continue();
    });
    let drop = true;
    await page.route(`**/v2/items/${lost.itemId}/answer`, async route => {
      if (!drop) return route.continue();
      drop = false;
      await route.fetch();
      await route.abort('connectionreset');
    });
    await send(page).click();
    await expect(page.getByRole('status').filter({ hasText: '5 answers sent.' })).toBeVisible({ timeout: 15000 });
    const saved = page.locator('.questions-card').filter({ hasText: 'Your earlier draft is kept below' });
    for (const item of [stale, withdrawn]) {
      await expect(saved.filter({ has: question(page, item.title) }).getByRole('textbox', { name: 'Reply', exact: true })).toHaveValue(`Draft for ${item.title}`);
      await expect(saved.filter({ has: question(page, item.title) }).getByRole('textbox', { name: 'Reply', exact: true })).toBeDisabled();
    }
    expect((await stale.by.message(stale)).terminal).toBeFalsy();
    expect((await withdrawn.by.message(withdrawn)).terminal.state).toBe('retracted');
    expect((await lost.by.message(lost)).terminal.answer).toBe(`Draft for ${lost.title}`);
    const replay = writes.filter(write => write.id === lost.itemId);
    expect(replay).toHaveLength(2);
    expect(replay[1]).toEqual(replay[0]);
    expect(writes.filter(write => [reply.itemId, choice.itemId, groups.itemId].includes(write.id))).toHaveLength(4);
    const settled = await Promise.all([reply, choice, groups, ordinary, stale, withdrawn, lost].map(async (item: Sent) => ({
      title: item.title, terminal: (await item.by.message(item)).terminal ?? null,
    })));
    await info.attach('originating-agent-terminals', { body: Buffer.from(JSON.stringify(settled, null, 2)), contentType: 'application/json' });
  });
