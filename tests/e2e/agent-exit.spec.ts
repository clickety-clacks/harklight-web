import { randomUUID } from 'node:crypto';
import { expect, test } from './support/stack';

const refusal = "The asking agent exited, so this conversation can't receive new replies.";
const retracted = 'Retracted — asking agent exited.';

for (const write of ['answer', 'replies'] as const) {
  test(`agent-exit retraction keeps history and a refused ${write === 'answer' ? 'answer' : 'Chat'} draft`, { tag: ['@answer', '@chat', '@feed'] }, async ({ page, world }) => {
    const agent = await world.agent();
    const session = randomUUID();
    const runId = randomUUID();
    const exitPath = `sessions/${session}/exit`;
    const title = 'A question with history';
    const history = 'Context from the asking agent';
    const draft = 'My unsent draft';
    const probe = await agent.postAgent(exitPath, { run_id: randomUUID() });
    test.skip(probe.status === 404 && !process.env.HARKLIGHT_E2E_REQUIRE_AGENT_EXIT, 'Server predates agent-exit reporting');
    expect(probe).toEqual({ status: 200, body: { retracted_item_ids: [] } });

    const sent = await agent.postAgent('messages', {
      sender: 'app:e2e/exit-test',
      session,
      origin_route: { kind: 'plain', run_id: runId },
      message: {
        title,
        created_at: Date.now(),
        message_type: 'request',
        answer_ui: {
          schema: 'attention-client.actions/1',
          actions: [{ id: 'reply', label: 'Reply', kind: 'text' }],
        },
      },
    });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    const item = sent.body.message.item_id;
    const seed = await agent.postAgent(`messages/${item}/replies`, { text: history });
    expect(seed.status, JSON.stringify(seed.body)).toBe(200);

    await page.setViewportSize({ width: 1280, height: 800 });
    await world.signIn(page);
    const row = page.getByTestId('row').filter({ hasText: title }).first();
    await row.click();
    await expect(page.locator('.chat-col').getByText(history)).toBeVisible();

    const pathname = `/v2/items/${item}/${write}`;
    // Commit the exit while the browser write is in flight. The response and
    // the item change both come from the real Server.
    await page.route(`**${pathname}`, async (route) => {
      const exit = await agent.postAgent(exitPath, { run_id: runId });
      expect(exit).toEqual({ status: 200, body: { retracted_item_ids: [item] } });
      await route.continue();
    }, { times: 1 });
    const response = page.waitForResponse((r) => new URL(r.url()).pathname === pathname && r.request().method() === 'POST');
    if (write === 'answer') {
      await page.getByRole('radio', { name: 'Reply' }).click();
      await page.getByRole('textbox', { name: 'Reply' }).fill(draft);
      await page.getByRole('button', { name: 'Send answer' }).click();
    } else {
      await page.getByRole('textbox', { name: 'Write a message' }).fill(draft);
      await page.getByRole('button', { name: 'Send message' }).click();
    }
    const rejected = await response;
    expect(rejected.status()).toBe(409);
    expect(await rejected.json()).toMatchObject({ error: 'already_retracted', reason: 'asking_agent_exited', message: refusal, retryable: false });
    await expect(page.getByText(refusal, { exact: true })).toBeVisible();
    await expect(page.getByText(retracted, { exact: true }).last()).toBeVisible();
    await expect(page.getByRole('region', { name: 'Conversation history' }).getByText(history)).toBeVisible();
    await expect(page.getByText(draft, { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /^(Send answer|Send message|Chat|Retry)/ })).toHaveCount(0);
    await expect(page.getByRole('textbox', { name: 'Write a message' })).toHaveCount(0);
    await expect(page.getByTestId('answered')).toHaveCount(0);
  });
}
