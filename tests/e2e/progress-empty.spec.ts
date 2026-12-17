// The Inbox's Progress entry while there are no bars, replaced live by the
// first bar a real agent sends.

import { expect, test } from './support/stack';

for (const width of [390, 1280]) {
  test(`with no bars the entry explains progress bars, and an agent's first bar replaces it at ${width}px`, { tag: ['@fyi-progress', '@inbox'] }, async ({ page, world }) => {
    await page.setViewportSize({ width, height: 850 });
    const agent = await world.agent();
    await agent.send({ type: 'fyi', title: 'Project update' });
    await world.signIn(page);
    const empty = page.getByRole('button', { name: 'Open Progress, no progress bars', exact: true });
    await empty.click();
    await expect(page.getByText('give me a Harklight progress bar for [subject]', { exact: true })).toBeVisible();
    if (width === 390) await page.getByRole('button', { name: 'Back to Inbox' }).click();
    await expect(empty).toBeVisible();
    await agent.send({ type: 'progress', title: 'Build progress', progress: { percent: 30, stage: 'Build' } });
    await expect(page.getByRole('button', { name: /^Open Progress/ }).getByRole('progressbar', { name: 'Build progress' })).toBeVisible();
    await expect(empty).toHaveCount(0);
  });
}
