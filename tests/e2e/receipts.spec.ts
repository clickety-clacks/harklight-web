// The caption under a chat message: what is known of it reaching the agent,
// from the handoff reports a real agent makes. Combinations a current agent
// cannot report are in tests/fake/receipts.spec.ts.

import type { Locator, Page } from '@playwright/test';
import { expect, test, type Sent } from './support/stack';

const TITLE = 'Which desk should I book?';
const TEXT = 'Is the desk by a window?';
let sent: Sent;

const caption = (page: Page, text: string) => page.locator('.turn--me', { hasText: text }).locator('.turn-st');
const openIt = (page: Page) => page.getByTestId('row').filter({ hasText: TITLE }).first().click();

/** Write a Chat message; no agent is listening, so it is not delivered yet. */
async function sendChat(page: Page, text: string): Promise<Locator> {
  await page.getByRole('textbox', { name: 'Write a message' }).fill(text);
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(caption(page, text)).toHaveText('Not delivered yet');
  return caption(page, text);
}

test.beforeEach(async ({ page, world }) => {
  sent = await (await world.agent()).send({ title: TITLE, reply: true });
  await page.setViewportSize({ width: 1280, height: 800 });
  await world.signIn(page);
  await openIt(page);
});

test('a message the agent has read but not reported stays Sending however long passes', { tag: ['@chat'] }, async ({ page }) => {
  await page.clock.install();
  await page.goto('/inbox');
  await openIt(page);
  const c = await sendChat(page, TEXT);
  await sent.by.take(sent);
  await expect(c).toHaveText('Sending…');
  await page.clock.runFor(60_000);
  await page.clock.fastForward('26:00:00');
  await expect(c).toHaveText('Sending…');
});

test('not handed, then handed, live', { tag: ['@chat', '@feed'] }, async ({ page }) => {
  const c = await sendChat(page, TEXT);
  await sent.by.take(sent);
  await sent.by.receipt(sent, TEXT, { notHanded: 'The session ended <b>early</b>' });
  await expect(c).toHaveText('Not delivered: The session ended <b>early</b>');
  await sent.by.receipt(sent, TEXT);
  await expect(c).toHaveText('Delivered');
});

test('a handoff reported while the tab was away shows on return', { tag: ['@chat', '@feed'] }, async ({ page }) => {
  const c = await sendChat(page, TEXT);
  await sent.by.take(sent);
  await page.goto('about:blank');
  await sent.by.receipt(sent, TEXT, { notHanded: 'No agent took it' });
  await page.goto('/inbox');
  await openIt(page);
  await expect(c).toHaveText('Not delivered: No agent took it');
});

test('a reply to this message outweighs not handed; a reply to another does not', { tag: ['@chat'] }, async ({ page }) => {
  const c = await sendChat(page, TEXT);
  const other = await sendChat(page, 'And quiet?');
  await sent.by.take(sent);
  await sent.by.receipt(sent, TEXT, { notHanded: 'No agent took it' });
  await sent.by.reply(sent, 'Quiet, yes.', { to: 'And quiet?' });
  await expect(other).toHaveText('Delivered');
  await expect(c).toHaveText('Not delivered: No agent took it');
  await sent.by.reply(sent, 'By the window.', { to: TEXT });
  await expect(c).toHaveText('Delivered');
});

test('handed to another named agent says which', { tag: ['@chat'] }, async ({ page }) => {
  const c = await sendChat(page, TEXT);
  await sent.by.take(sent);
  await sent.by.receipt(sent, TEXT, { reroutedTo: 'Night desk' });
  await expect(c).toHaveText('Delivered to Night desk');
});
