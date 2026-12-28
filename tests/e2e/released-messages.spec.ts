import { writeFileSync } from 'node:fs';
import { API_VERSION } from '../../src/v2/version';
import { expect, requireServerRelease, test } from './support/stack';

test('a later Progress step can be checked off while earlier steps remain open', { tag: ['@fyi-progress'] }, async ({ page, world }) => {
  requireServerRelease(75, 'explicit Progress plan checkmarks');
  const agent = await world.agent();
  await world.signIn(page);
  const sent = await agent.send({ type: 'progress', title: 'Release preparation', progress: { percent: 30, stage: 'Assemble' } });
  const update = (plan: object) => agent.lines('progress', '--session', sent.session, '--request', sent.messageId,
    '--progress-plan-json', JSON.stringify(plan));

  await update({ steps: ['Draft', 'Assemble', 'Publish'], current_step: 'Assemble', done_steps: ['Publish'] });
  await page.getByRole('button', { name: /^Open Progress/ }).click();
  await page.getByRole('main', { name: 'Progress' }).getByRole('button', { name: /^Release preparation(, Unseen)?$/ }).click();
  await expect(page.locator('.pw-titleline')).toContainText('Release preparation');
  await expect(page.locator('.pw-dot, .pw-drop, .pw-stem')).toHaveCount(0);
  await expect(page.locator('.pw-foot')).toContainText(sent.itemId);
  // Each step is a button in the Plan group, named with its state.
  const plan = page.getByRole('group', { name: 'Plan' });
  const steps = plan.getByRole('button');
  const states = async () => (await steps.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''))).map((l) => l.split(', ').slice(0, 2).join(', '));
  await expect.poll(states).toEqual(['Draft, Upcoming', 'Assemble, In progress', 'Publish, Done']);
  await expect(steps.nth(1)).toHaveAttribute('aria-current', 'step');
  await expect(plan.locator('[data-mark="done"]')).toHaveCount(1);
  // current_step alone still puts the spinner on exactly that one step.
  await expect(plan.locator('.pw-spin')).toHaveCount(1);

  await update({ done_steps: ['Publish', 'Draft'] });
  await expect.poll(states).toEqual(['Draft, Done', 'Assemble, In progress', 'Publish, Done']);
  await expect(plan.locator('[data-mark="done"]')).toHaveCount(2);

  // Without done_steps, the steps before the current one are done.
  await update({ done_steps: null });
  await expect.poll(states).toEqual(['Draft, Done', 'Assemble, In progress', 'Publish, Upcoming']);
  await expect(steps.nth(1)).toHaveAttribute('aria-current', 'step');
  await expect(plan.locator('[data-mark="done"]')).toHaveCount(1);
});

test('every step in current_steps shows the spinner at once', { tag: ['@fyi-progress'] }, async ({ page, world }) => {
  requireServerRelease(102, 'concurrent Progress plan steps (current_steps)');
  const agent = await world.agent();
  await world.signIn(page);
  const sent = await agent.send({ type: 'progress', title: 'Parallel release work', progress: { percent: 30, stage: 'Build' } });
  const update = (plan: object) => agent.lines('progress', '--session', sent.session, '--request', sent.messageId,
    '--progress-plan-json', JSON.stringify(plan));

  await update({ steps: ['Plan', 'Build', 'Test', 'Ship'], current_step: 'Build', current_steps: ['Build', 'Test'], done_steps: ['Plan'] });
  await page.getByRole('button', { name: /^Open Progress/ }).click();
  await page.getByRole('main', { name: 'Progress' }).getByRole('button', { name: /^Parallel release work(, Unseen)?$/ }).click();
  const plan = page.getByRole('group', { name: 'Plan' });
  const steps = plan.getByRole('button');
  const states = async () => (await steps.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''))).map((l) => l.split(', ').slice(0, 2).join(', '));
  await expect.poll(states).toEqual(['Plan, Done', 'Build, In progress', 'Test, In progress', 'Ship, Upcoming']);
  await expect(plan.locator('.pw-spin')).toHaveCount(2);

  // One finishes: the other keeps spinning.
  await update({ current_steps: ['Test'], done_steps: ['Plan', 'Build'] });
  await expect.poll(states).toEqual(['Plan, Done', 'Build, Done', 'Test, In progress', 'Ship, Upcoming']);
  await expect(plan.locator('.pw-spin')).toHaveCount(1);
});

test('http and https addresses in a request and both sides of Chat are links', { tag: ['@inbox', '@chat'] }, async ({ page, world }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const http = 'http://example.test/guide';
  const https = 'https://example.test/search?q=meeting#notes';
  const text = `Read ${http}, then see ${https}.`;
  const sent = await (await world.agent()).send({ title: 'Meeting resources', body: text, reply: true });
  await world.signIn(page);
  await page.getByTestId('row').filter({ hasText: sent.title }).click();

  await sent.by.reply(sent, text);
  const personText = `I found ${http} and ${https}.`;
  await page.getByRole('textbox', { name: 'Write a message' }).fill(personText);
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect.poll(async () => (await sent.by.entries(sent)).map(entry => entry.text)).toContain(personText);

  for (const scope of ['.msg-body', '.turn--me .turn-text', '.turn:not(.turn--me) .turn-text']) {
    for (const address of [http, https]) {
      const link = page.locator(scope).getByRole('link', { name: address, exact: true });
      await expect(link).toBeVisible();
      await expect(link).toHaveAttribute('href', address);
    }
  }
});

test('the checkmark on an unfinished group jumps to the remaining question', { tag: ['@answer'] }, async ({ page, world }) => {
  await page.setViewportSize({ width: 900, height: 360 });
  requireServerRelease(52, 'grouped choices');
  const agent = await world.agent();
  await world.signIn(page);
  const sent = await agent.send({
    title: 'Plan the visit',
    body: 'Choose a day and a place so we can confirm the reservation.',
    choiceGroups: [
      { id: 'day', question: 'Which day?', choices: [{ id: 'tue', label: 'Tuesday' }, { id: 'thu', label: 'Thursday' }] },
      { id: 'place', question: 'Where?', choices: [{ id: 'office', label: 'Office' }, { id: 'park', label: 'Park' }] },
    ],
  });
  await page.getByTestId('row').filter({ hasText: sent.title }).click();
  const day = page.getByRole('radiogroup', { name: 'Which day?' }).getByRole('radio', { name: 'Tuesday' });
  const place = page.getByRole('radiogroup', { name: 'Where?' }).getByRole('radio', { name: 'Park' });
  const checkmark = page.getByRole('button', { name: 'Send answer' });

  await expect(place).not.toBeInViewport();
  await checkmark.click();
  await expect(day).toBeInViewport();
  await day.click();
  await expect(place).not.toBeInViewport();
  await checkmark.click();
  await expect(place).toBeInViewport();
  await expect(page.getByTestId('answered')).toHaveCount(0);
  expect((await agent.message(sent)).terminal?.answer).toBeUndefined();

  await place.click();
  await checkmark.click();
  await expect(page.getByTestId('answered')).toContainText('Park');
  await expect.poll(async () => (await agent.message(sent)).terminal?.answer).toEqual({ day: 'tue', place: 'park' });
});

test('a revised message moves threads and keeps its thread on closure and Progress', { tag: ['@send', '@inbox', '@fyi-progress'] }, async ({ page, world }, info) => {
  requireServerRelease(82, 'thread persistence');

  const agent = await world.agent();
  const sent = await agent.send({ title: 'Approve the checklist', reply: true, thread: 'planning' });
  const job = await agent.send({ type: 'progress', title: 'Preparing the checklist', thread: 'planning',
    progress: { percent: 30, stage: 'Draft' } });
  await world.signIn(page);

  const personItem = async (id: string) => {
    const response = await page.request.get(`/v2/items/${id}`, { headers: { 'Harklight-Api-Version': API_VERSION } });
    expect(response.ok()).toBe(true);
    return (await response.json()).item;
  };
  const expectThread = async (id: typeof sent, thread: string) => {
    expect((await agent.message(id)).thread).toBe(thread);
    expect((await personItem(id.itemId)).thread).toBe(thread);
  };

  await expectThread(sent, 'planning');
  await agent.revise(sent, 'An edit without a new thread');
  await expectThread(sent, 'planning');

  const { message, revision } = await agent.message(sent);
  const replacement = info.outputPath('revision.json');
  writeFileSync(replacement, JSON.stringify({ ...message, thread: 'review' }));
  await agent.lines('revise', '--item-id', sent.itemId, '--base-revision', String(revision), '--message-json', replacement);
  await expectThread(sent, 'review');

  await agent.retract(sent);
  expect((await personItem(sent.itemId)).terminal.state).toBe('retracted');
  await expectThread(sent, 'review');

  await expectThread(job, 'planning');
  await agent.progress(job, 60, 'Draft');
  await expectThread(job, 'planning');
});
