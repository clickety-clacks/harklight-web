// The first-agent prompt on a Hosted stack: real accounts, the Hosted site's
// own settings and agent page. Run only when stack.json has `hosted`. The
// integrated setup page, failures and eligibility the site does not report
// are in tests/fake/first-agent.spec.ts.

import type { Page } from '@playwright/test';
import { connectAgent, signUp } from './support/hosted';
import { expect, test } from './support/stack';

const prompt = (page: Page) => page.getByRole('dialog', { name: 'Connect your first agent' });
const settingsRead = (page: Page) => page.waitForResponse(r => new URL(r.url()).pathname === '/account/web-settings.json');

/** Load the inbox and wait until the page knows whether to prompt. */
async function openInbox(page: Page) {
  const settings = settingsRead(page);
  await page.goto('/inbox');
  await (await settings).finished();
  await expect(page.getByRole('tab', { name: 'Inbox' })).toBeVisible();
  // Let the page draw what the answer decided, so that "no prompt" means something.
  await page.evaluate(() => new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn))));
}

for (const width of [390, 1280]) {
  test(`fresh account opens agent setup and stays prompted only until the visit at ${width}px`, { tag: ['@hosted-onboarding'] }, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    await signUp(page);
    await openInbox(page);
    await expect(prompt(page)).toBeVisible();
    await prompt(page).getByRole('link', { name: 'Connect an agent' }).click();
    await expect(page).toHaveURL(url => {
      const address = new URL(url);
      return address.pathname === '/account/agents' && address.searchParams.has('account');
    });
    await openInbox(page);
    await expect(prompt(page)).toHaveCount(0);
  });
}

test('Not now keeps the Settings entry, which opens the account agent page in this tab', { tag: ['@hosted-onboarding'] }, async ({ page }) => {
  await signUp(page);
  await openInbox(page);
  await prompt(page).getByRole('button', { name: 'Not now' }).click();
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Back to inbox' }).click();
  await expect(prompt(page)).toHaveCount(0);
  await openInbox(page);
  await expect(prompt(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Settings' }).click();
  const link = page.getByRole('link', { name: 'Connect an agent' });
  await expect.poll(async () => {
    const address = new URL((await link.getAttribute('href'))!, new URL(page.url()).origin);
    return { pathname: address.pathname, account: address.searchParams.has('account') };
  }).toEqual({ pathname: '/account/agents', account: true });
  await expect(link).not.toHaveAttribute('target', /.*/);
  await link.click();
  await expect(page).toHaveURL(url => {
    const address = new URL(url);
    return address.pathname === '/account/agents' && address.searchParams.has('account');
  });
});

test('an account with a connected agent is not prompted', { tag: ['@hosted-onboarding'] }, async ({ page }) => {
  await connectAgent(await signUp(page));
  await openInbox(page);
  await expect(prompt(page)).toHaveCount(0);
});
