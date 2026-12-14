// What the person is looking at, as their agent reads it. The cross-tab
// handoff cases, which hold a request, are in tests/fake/focus.spec.ts.

import { LISBON, sampleInbox } from './support/sample';
import { expect, test } from './support/stack';

test('reports the screen on navigation and reports signed out before the browser session ends', { tag: ['@focus-priority'] }, async ({ browser, page, world }) => {
  await world.signInServerOwner(browser);
  await sampleInbox(world);
  const agent = await world.agent();
  const lastReport = async () => (await agent.lines('focus')).at(-1).clients[0];
  // The reports the browser sends, with whether the Server took each one.
  const reports: { screen: string; ttl_s: number; ok: boolean }[] = [];
  page.on('response', (r) => {
    if (new URL(r.url()).pathname === '/v2/devices/me/focus') {
      const { screen, ttl_s } = r.request().postDataJSON();
      reports.push({ screen, ttl_s, ok: r.ok() });
    }
  });
  await page.setViewportSize({ width: 390, height: 800 });
  const named = { device_name: expect.stringMatching(/^Web, Chrome on /) };

  await world.signIn(page);
  await expect.poll(lastReport).toMatchObject({ screen: 'inbox', ...named });
  await page.getByTestId('row').filter({ hasText: LISBON }).first().click();
  await expect.poll(lastReport).toMatchObject({ screen: 'message', item_id: expect.any(String), ...named });
  const id = (await lastReport()).item_id;
  await page.getByRole('button', { name: /^Chat(?:,|$)/ }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect.poll(lastReport).toMatchObject({ screen: 'chat', item_id: id, ...named });
  await page.getByRole('button', { name: 'Close chat' }).click();
  await expect.poll(lastReport).toMatchObject({ screen: 'message', item_id: id, ...named });
  await page.getByRole('button', { name: 'Back to inbox' }).click();
  await expect.poll(lastReport).toMatchObject({ screen: 'inbox', ...named });
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect.poll(lastReport).toMatchObject({ screen: 'settings', ...named });
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByText('You are signed out.')).toBeVisible();
  // Reported while the session could still carry it; the agent then sees no browser.
  await expect.poll(() => reports.at(-1)).toEqual({ screen: 'signed_out', ttl_s: 120, ok: true });
  expect(reports.filter((r) => r.ttl_s !== 120)).toEqual([]);
  await expect.poll(async () => (await agent.lines('focus')).at(-1).clients).toEqual([]);
});
