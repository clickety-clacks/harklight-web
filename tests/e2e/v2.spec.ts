// Client API v2 against a real Server: the transport, who a message came from,
// and the rules that keep the composer and written answers available. Cases
// that need a failing feed, synthetic message shapes or a moved clock are in
// tests/fake/v2.spec.ts.

import type { Page } from '@playwright/test';
import { LISBON, sampleInbox, type Sample } from './support/sample';
import { expect, test } from './support/stack';

const openRow = (page: Page, title: string) => page.getByTestId('row').filter({ hasText: title }).first().click();
const row = (page: Page, title: string) => page.getByTestId('row').filter({ hasText: title });
const composer = (page: Page) => page.getByRole('textbox', { name: 'Write a message' });
const SURVEY = 'Approve the survey questions?';

let sample: Sample;

test.beforeEach(async ({ page, world }) => {
  sample = await sampleInbox(world);
  await page.setViewportSize({ width: 1280, height: 800 });
});

async function write(page: Page, text: string) {
  await composer(page).fill(text);
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.locator('.turn--me', { hasText: text })).toBeVisible();
}

test('uses /v2 for messaging with one EventSource and no WebSocket', { tag: ['@feed'] }, async ({ page, world }) => {
  await world.signIn(page);
  // Watch one whole load, from a blank page.
  await page.goto('about:blank');
  const sockets: string[] = [];
  const paths: string[] = [];
  const feeds: string[] = [];
  page.on('request', (r) => { if (new URL(r.url()).pathname === '/v2/changes') feeds.push(r.url()); });
  page.on('websocket', (ws) => sockets.push(ws.url()));
  page.on('request', (r) => {
    const p = new URL(r.url()).pathname;
    if (!p.startsWith('/app/') && p !== '/inbox') paths.push(`${r.method()} ${p.replace(/items\/[^/]+/, 'items/{id}')}`);
  });
  await page.goto('/inbox');
  // The most urgent open message comes first.
  await expect(page.getByTestId('row').first()).toContainText('Production deploy failed');
  await openRow(page, LISBON);
  await expect(page.locator('.chat-col').getByText('I can hold either room until 6 PM today.')).toBeVisible();
  // Opening a message is viewing it: one Seen write, never an Acknowledge.
  await expect.poll(() => paths.filter((p) => p === 'POST /v2/items/{id}/seen')).toHaveLength(1);
  expect(paths).not.toContain('POST /v2/items/{id}/acknowledge');
  expect(sockets).toEqual([]);
  expect(paths.filter((p) => p === 'GET /v2/changes')).toHaveLength(1);
  // The feed starts where the inbox read ended.
  expect(Number(new URL(feeds[0]).searchParams.get('after'))).toBeGreaterThan(0);
  // The only other read is the account's profile.
  expect(paths.filter((p) => !p.includes('/v2/') && p !== 'GET /api/profile')).toEqual([]);
});

test('shows the connection a message and its agent replies came through beside the sender label', { tag: ['@inbox', '@chat'] }, async ({ page, world }) => {
  await world.signIn(page);
  await page.getByRole('button', { name: /^Open FYIs/ }).click();
  await expect(page.getByRole('article').filter({ hasText: 'The hosting card expires next month' }))
    .toContainText('Finance agent · via Build server');
  // An agent that named itself after its connection shows the name once.
  await expect(row(page, 'Production deploy failed').locator('.sender')).toHaveText('Deploy agent');
  await openRow(page, LISBON);
  await expect(page.locator('.msg-head')).toContainText('Research agent · via Office laptop');
  const who = page.locator('.chat-col .who');
  await expect(who.filter({ hasText: 'Research agent' }).first()).toContainText('Research agent · via Office laptop');
  await expect(who.filter({ hasText: 'You' }).first()).not.toContainText('via');
});

test('the chat composer stays usable when answered, when the agent is not listening, and when retracted', { tag: ['@chat'] }, async ({ page, world }) => {
  await world.signIn(page);
  await openRow(page, LISBON);
  await page.getByRole('radio', { name: 'Lisboa Plaza' }).click();
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(page.getByTestId('answered')).toContainText('Lisboa Plaza');
  await write(page, 'Answered, still writing');
  // A turn that was not sent also draws as mine, so ask the agent what arrived.
  await expect.poll(async () => (await sample.lisbon.by.entries(sample.lisbon)).map((e) => e.text))
    .toContain('Answered, still writing');

  // No agent is waiting for these messages.
  await openRow(page, 'Production deploy failed');
  await expect(page.getByTestId('chat-away')).toContainText("isn't listening right now");
  await write(page, 'For when you are back');

  await sample.deploy.by.retract(sample.deploy);
  // A retracted message stays listed, folded under the collapsed Retracted group.
  await expect(page.locator('summary', { hasText: 'Retracted' }).locator('.retracted-count')).toHaveText('1');
  await expect(row(page, 'Production deploy failed')).toHaveCount(1);
  await expect(page.getByText('The sender retracted this message.')).toBeVisible();
  await write(page, 'After the retraction');
  await expect(page.getByText('This chat is closed')).toHaveCount(0);
  await expect.poll(async () => (await sample.deploy.by.entries(sample.deploy)).map((e) => e.text))
    .toEqual(expect.arrayContaining(['For when you are back', 'After the retraction']));
});

test('a message with only choices also takes a written answer', { tag: ['@answer'] }, async ({ page, world }) => {
  await world.signIn(page);
  await openRow(page, SURVEY);
  await page.getByRole('radio', { name: 'Other' }).click();
  await page.getByRole('textbox', { name: 'Other' }).fill('Cut question 9');
  const answer = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/answer'));
  await page.getByRole('button', { name: 'Send answer' }).click();
  expect((await answer).postDataJSON()).toEqual({ request_revision: 1, comment: 'Cut question 9' });
  await expect(page.getByTestId('answered')).toContainText('Cut question 9');
  await expect.poll(async () => (await sample.survey.by.message(sample.survey)).terminal?.answer).toBe('Cut question 9');
});

test('a sender with a process-like display name still has normal Chat', { tag: ['@chat'] }, async ({ page, world }) => {
  const title = 'Route-enabled message';
  const sent = await (await world.agent()).send({ from: 'Service monitor', title, reply: true });
  await world.signIn(page);
  await expect(row(page, title)).not.toContainText('Automated notice');
  await openRow(page, title);
  await write(page, 'Reply on the existing route');
  await expect.poll(async () => (await sent.by.entries(sent)).map((e) => e.text)).toContain('Reply on the existing route');
});

test('signing out in another tab signs this tab out too', { tag: ['@feed'] }, async ({ browser, page, context, world }) => {
  await world.signInServerOwner(browser);
  await world.signIn(page);
  await expect(row(page, SURVEY)).toBeVisible();
  const other = await context.newPage();
  await other.goto('/settings');
  await other.getByRole('button', { name: 'Sign out' }).click();
  await other.getByRole('dialog').getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByText('You are signed out.')).toBeVisible({ timeout: 30_000 });
});

test('a chat file goes up under its own name and downloads again', { tag: ['@files', '@chat'] }, async ({ page, world }) => {
  await world.signIn(page);
  await openRow(page, LISBON);
  await page.locator('input[type=file]').setInputFiles([{ name: 'floor plan (v2).pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(5_000, 'c') }]);
  const uploads: number[] = [];
  page.on('response', (r) => {
    if (r.request().method() === 'POST' && new URL(r.url()).pathname === '/v2/files') uploads.push(r.status());
  });
  await write(page, 'The plan');
  await expect.poll(() => uploads.length).toBe(1);
  expect(uploads[0]).toBeLessThan(300);
  const turn = page.locator('.turn--me', { hasText: 'The plan' });
  await expect(turn.locator('.file')).toContainText('floor plan (v2).pdf');
  await expect(turn.getByRole('link', { name: 'Download' })).toHaveAttribute('href', /^\/v2\/files\//);
  expect(uploads).toHaveLength(1);
  await expect.poll(async () => (await sample.lisbon.by.entries(sample.lisbon)).find((e) => e.text === 'The plan')?.files?.[0]?.name)
    .toBe('floor plan (v2).pdf');
});

test('adjacent messages of one sender’s thread draw as one group', { tag: ['@inbox'] }, async ({ page, world }) => {
  await world.signIn(page);
  const agent = await world.agent();
  for (const step of ['one', 'two']) {
    await agent.send({ from: 'Ops agent', title: `Approve step ${step}`, thread: 'rollout-7', choices: [{ id: 'ok', label: 'OK' }] });
  }
  await expect(page.getByText('2 messages from Ops agent · via Office laptop', { exact: true })).toBeVisible();
  // The same sender's next message, outside the thread, keeps its own row.
  await agent.send({ from: 'Ops agent', title: 'Unrelated question', choices: [{ id: 'ok', label: 'OK' }] });
  await expect(row(page, 'Unrelated question')).toBeVisible();
  await expect(page.getByText('2 messages from Ops agent · via Office laptop', { exact: true })).toBeVisible();
  // An agent named after its connection shows the name once.
  const deploy = await world.agent('deploy agent ');
  for (const step of ['three', 'four']) {
    await deploy.send({ from: 'Deploy agent', title: `Approve step ${step}`, thread: 'rollout-8', choices: [{ id: 'ok', label: 'OK' }] });
  }
  await expect(page.getByText('2 messages from Deploy agent', { exact: true })).toBeVisible();
  // Messages outside a thread stay on their own rows.
  await expect(page.getByText(/^\d+ messages from /)).toHaveCount(2);
  await expect(row(page, SURVEY)).toBeVisible();
});

test('an urgent item is marked, and another device\'s choice shows its label', { tag: ['@inbox', '@answer'] }, async ({ page, world }) => {
  await world.signIn(page);
  await expect(row(page, 'Production deploy failed').first()).toHaveClass(/row--urgent/);
  await expect(row(page, SURVEY).first()).not.toHaveClass(/row--urgent|row--high/);
  await (await world.device()).answer(sample.survey, { choice: 'approve' });
  await page.getByRole('tab', { name: 'Replied' }).click();
  await openRow(page, SURVEY);
  await expect(page.getByTestId('answered')).toContainText('Approve');
});

test('an answer written on another device shows on the open message', { tag: ['@answer', '@feed'] }, async ({ page, world }) => {
  await world.signIn(page);
  await openRow(page, 'Production deploy failed');
  await (await world.device()).answer(sample.deploy, { comment: 'From the phone' });
  await expect(page.getByTestId('answered')).toContainText('From the phone');
});

test('a message that has not closed keeps its Chat open', { tag: ['@chat'] }, async ({ page, world }) => {
  await world.signIn(page);
  await openRow(page, LISBON);
  await expect(composer(page)).toBeVisible();
  await expect(page.getByText('This chat is closed')).toHaveCount(0);
});
