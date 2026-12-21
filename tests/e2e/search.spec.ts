import { API_VERSION } from '../../src/v2/version';
import { expect, leaveOutIf, test } from './support/stack';

test('searches the real Server, follows its continuation and opens settled and threaded hits', { tag: ['@search', '@inbox'] }, async ({ page, world }, info) => {
  const agent = await world.agent('Research desk');
  const device = await world.device();
  await page.setViewportSize({ width: 1280, height: 800 });
  await world.signIn(page);
  const probe = await page.request.get('/v2/search?q=fixture', { headers: { 'Harklight-Api-Version': API_VERSION } });
  leaveOutIf(probe.status() === 404, 'This Server predates browser search');
  expect(probe.status()).toBe(200);

  const query = 'Lantern + ledger';
  const standalone = await agent.send({ title: 'Review the lantern budget', body: `Notes on ${query} for the camp kit.`, reply: true });
  await agent.reply(standalone, 'The budget includes a spare battery.');
  await device.answer(standalone, { comment: 'Budget approved' });
  await agent.send({ title: 'Source the hardware', body: 'A different request from the same thread.', thread: 'Field equipment', reply: true });
  const threaded = await agent.send({ title: 'Confirm the supplier', body: `${query} lists two suppliers for the camp kit.`, thread: 'Field equipment', reply: true });
  await device.answer(threaded, { comment: 'Use the first supplier' });
  for (let i = 1; i <= 19; i++) {
    await agent.send({ title: `${query} · update ${i}`, body: 'Field notes from the equipment review.', type: 'fyi' });
  }
  await agent.send({ title: 'Unrelated request', body: 'No terms in common.', reply: true });

  await page.getByRole('tab', { name: 'Replied' }).click();
  await page.getByRole('button', { name: 'Search messages' }).click();
  const field = page.getByRole('searchbox', { name: 'Search messages' });
  const results = page.getByRole('complementary', { name: 'Message search' });
  const rows = results.getByTestId('row');
  await field.fill(query);
  await expect(rows).toHaveCount(20);
  await expect(rows.first()).toContainText('update 19');
  await expect(rows.filter({ hasText: 'Unrelated request' })).toHaveCount(0);
  const nextResponse = page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.pathname === '/v2/search' && url.searchParams.get('q') === query && url.searchParams.has('page');
  });
  const loadMore = results.getByRole('button', { name: 'Load more' });
  await loadMore.focus();
  await loadMore.press('Enter');
  expect((await nextResponse).status()).toBe(200);
  await expect(rows).toHaveCount(21);
  await expect(rows.nth(20)).toBeFocused();

  await rows.filter({ hasText: standalone.title }).click();
  await expect(page.getByRole('heading', { name: standalone.title })).toBeVisible();
  await expect(page.getByTestId('answered')).toContainText('Budget approved');
  await expect(page.getByText('The budget includes a spare battery.')).toBeVisible();
  await page.getByRole('button', { name: 'Back to search' }).click();
  await expect(field).toHaveValue(query);
  await expect(rows).toHaveCount(21);
  await field.fill('supplier');
  await expect(rows).toHaveCount(1);
  await rows.filter({ hasText: threaded.title }).click();
  await expect(page.getByRole('heading', { name: threaded.title })).toBeVisible();
  await expect(page.getByTestId('answered')).toContainText('Use the first supplier');
  const thread = page.getByRole('complementary', { name: 'Thread' });
  await expect(thread.getByRole('button', { name: /Source the hardware/ })).toBeVisible();
  await thread.getByRole('button', { name: '‹ Search' }).click();
  await expect(field).toHaveValue('supplier');

  await field.fill('camp kit');
  await expect(rows).toHaveCount(2);
  await rows.filter({ hasText: standalone.title }).click();
  await expect(page.getByTestId('answered')).toContainText('Budget approved');
  for (const [width, height] of [[1280, 800], [390, 844]]) {
    await page.setViewportSize({ width, height });
    if (width === 390) await page.getByRole('button', { name: 'Back to search' }).click();
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      await expect(field).toBeVisible();
      await page.screenshot({ path: info.outputPath(`search-${width}-${colorScheme === 'dark' ? 'dusk' : 'light'}.png`), animations: 'disabled' });
    }
  }
  await field.fill('supplier');
  await rows.filter({ hasText: threaded.title }).click();
  await expect(page.getByTestId('answered')).toContainText('Use the first supplier');
  await page.getByRole('button', { name: 'Back to thread' }).click();
  await expect(thread.getByRole('button', { name: /Confirm the supplier/ })).toBeFocused();
  await thread.getByRole('button', { name: '‹ Search' }).click();
  await expect(field).toHaveValue('supplier');
  await page.getByRole('button', { name: 'Back from search' }).click();
  await expect(page.getByRole('tab', { name: 'Replied' })).toHaveAttribute('aria-selected', 'true');
});
