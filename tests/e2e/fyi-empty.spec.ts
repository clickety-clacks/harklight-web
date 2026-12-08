import { expect, test } from './support/stack';

test('the grouped FYI card replaces the generic empty message when FYIs are the only messages', { tag: ['@fyi-progress', '@inbox'] }, async ({ page, world }) => {
  await (await world.agent()).send({ type: 'fyi', title: 'Project update' });
  await world.signIn(page);
  await expect(page.getByRole('button', { name: 'Open FYIs, 1 unseen' })).toBeVisible();
  await expect(page.getByText('No messages', { exact: true })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Replied' }).click();
  await expect(page.getByText('Nothing replied yet', { exact: true })).toBeVisible();
});
