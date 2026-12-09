// Upgrade journeys: the version cells C of a release run (contract C2 in clickety-clacks/harklight-e2e,
// "Version cells"). Each runs only in its own cell, where the runner names the build to upgrade to;
// e2e/run leaves them out everywhere else.
//
// Web upgrade: the stack runs the Server's bundled Web. The person signs in and starts a Chat draft; the
// candidate bundle replaces the bundled one (the fixture's upgrade, which restarts the Server). The open page
// keeps the draft across the swap, and a reload in the same browser profile loads the candidate still signed in.
// Chat drafts live in the open page only (src/ui/App.tsx), so "drafts kept" is checked in the page that was open
// during the upgrade.
//
// Server upgrade: the stack runs the Server release below the candidate. Real clients send, answer and chat;
// after the upgrade to the candidate the same messages, the answer given and the chat show in the Web.

import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { promisify } from 'node:util';
import type { Page } from '@playwright/test';
import { expect, readStack, test } from './support/stack';

const exec = promisify(execFile);
const LISBON = 'Which hotel should I book for Lisbon?';

async function upgrade(...args: string[]): Promise<void> {
  const tool = process.env.HARKLIGHT_E2E_STACK_TOOL!;
  await exec(tool, ['upgrade', '--root', readStack().root, '--server', process.env.HARKLIGHT_E2E_SERVER ?? 'main', ...args], { maxBuffer: 1 << 24 });
}

/** The bundle the page loaded, by its script file. */
const bundle = async (page: Page) => basename((await page.locator('script[type="module"][src]').first().getAttribute('src')) ?? '');
/** The candidate's bundle, by the script file its index.html loads. The bundled Web may be the same build, so the
 *  check is that the page loads the candidate's, not that the file changed. */
const candidateBundle = () =>
  basename(/<script[^>]*type="module"[^>]*src="([^"]+)"/.exec(readFileSync(join(process.env.HARKLIGHT_E2E_UPGRADE_WEB_DIST!, 'index.html'), 'utf8'))?.[1] ?? '');

test('Web upgrade: the person stays signed in and keeps a draft across the bundle swap', { tag: ['@upgrade', '@chat'] }, async ({ page, world }) => {
  const agent = await world.agent('Office laptop');
  const lisbon = await agent.send({ from: 'Research agent', title: LISBON, body: 'Two options.', reply: true });
  await page.setViewportSize({ width: 1280, height: 800 });
  await world.signIn(page);
  await page.getByTestId('row').filter({ hasText: LISBON }).first().click();
  await expect(page.locator('.chat-col')).toBeVisible();
  await page.getByRole('textbox', { name: 'Write a message' }).fill('Is breakfast included?');

  await upgrade('--server-package', process.env.HARKLIGHT_E2E_SERVER_PACKAGE!, '--web', process.env.HARKLIGHT_E2E_UPGRADE_WEB_DIST!);

  // The page that was open during the swap reaches the restarted Server (the agent's reply arrives in it) and still
  // holds the draft.
  await agent.reply(lisbon, 'Yes, until 10 AM.');
  await expect(page.getByRole('region', { name: 'Chat' }).getByText('Yes, until 10 AM.')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('textbox', { name: 'Write a message' })).toHaveValue('Is breakfast included?');
  // A reload in the same profile loads the candidate bundle, still signed in.
  await page.goto('/inbox');
  await expect(page).toHaveURL(/\/inbox$/);
  await expect(page.getByTestId('row').filter({ hasText: LISBON })).toBeVisible();
  expect(await bundle(page)).toBe(candidateBundle());
});

test('Server upgrade: messages, answers and chat from the previous Server show in the Web', { tag: ['@upgrade', '@inbox', '@answer', '@chat'] }, async ({ page, world }) => {
  const agent = await world.agent('Office laptop');
  const phone = await world.device();
  const lisbon = await agent.send({ from: 'Research agent', title: LISBON, body: 'Two options.', reply: true });
  const deploy = await agent.send({ from: 'Build agent', title: 'Deploy the release?', choices: [{ id: 'yes', label: 'Deploy' }, { id: 'no', label: 'Hold' }] });
  await agent.send({ from: 'Build agent', type: 'fyi', title: 'Nightly build finished' });
  await phone.answer(deploy, { choice: 'yes' });
  await phone.chat(lisbon, 'Is breakfast included?');
  await agent.reply(lisbon, 'Yes, until 10 AM.');

  // A Web candidate stays laid over the new Server.
  const web = process.env.HARKLIGHT_E2E_WEB_DIST;
  await upgrade('--server-package', process.env.HARKLIGHT_E2E_UPGRADE_SERVER_PACKAGE!, ...(web ? ['--web', web] : []));

  await page.setViewportSize({ width: 1280, height: 800 });
  await world.signIn(page);
  await page.getByTestId('row').filter({ hasText: LISBON }).first().click();
  const chat = page.getByRole('region', { name: 'Chat' });
  await expect(chat.getByText('Is breakfast included?')).toBeVisible();
  await expect(chat.getByText('Yes, until 10 AM.')).toBeVisible();
  // The answer given on the previous Server.
  await page.getByRole('tab', { name: 'Replied', exact: true }).click();
  await page.getByTestId('row').filter({ hasText: 'Deploy the release?' }).first().click();
  await expect(page.getByTestId('answered')).toHaveText('Deploy');
  // The FYI sent on the previous Server.
  await page.goto('/inbox');
  await page.getByRole('button', { name: /Open FYIs/ }).click();
  await expect(page.getByRole('article').filter({ hasText: 'Nightly build finished' })).toBeVisible();
});
