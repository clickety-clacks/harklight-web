// Choices, Other and the optional note, from a real agent's question to the
// answer that agent reads.

import type { Page } from '@playwright/test';
import { expect, test, type Sent, type World } from './support/stack';

const title = 'Choice notes question';

async function question(world: World, asked = title): Promise<Sent> {
  return (await world.agent()).send({ title: asked, choices: [{ id: 'yes', label: 'Yes' }] });
}

const open = (page: Page) => page.getByTestId('row').filter({ hasText: title }).first().click();
const outcome = async (sent: Sent) => (await sent.by.message(sent)).terminal;

for (const width of [390, 1280]) for (const colorScheme of ['light', 'dark'] as const) {
  test(`Other and optional note at ${width} ${colorScheme}`, { tag: ['@answer'] }, async ({ page, world }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme });
    const first = await question(world);
    await world.signIn(page);
    await open(page);
    const radios = page.getByRole('radiogroup', { name: 'Answer', exact: true }).getByRole('radio');
    await expect(radios).toHaveText(['Yes', 'Other', 'No comment']);
    await page.getByRole('radio', { name: 'Other', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Send answer' })).toBeDisabled();
    await page.getByRole('textbox', { name: 'Other', exact: true }).fill('Another possibility');
    await page.screenshot({ path: info.outputPath(`other-${width}-${colorScheme}.png`), fullPage: true });
    await page.getByRole('button', { name: 'Send answer' }).click();
    await expect(page.getByTestId('answered')).toContainText('Another possibility');
    await expect.poll(async () => (await outcome(first))?.answer).toBe('Another possibility');

    // Its own title: the first one is still listed, answered.
    const followUp = 'Choice notes follow-up';
    const second = await question(world, followUp);
    await page.goto('/inbox');
    await page.getByTestId('row').filter({ hasText: followUp }).click();
    await page.getByRole('radio', { name: 'Yes', exact: true }).click();
    await page.getByRole('textbox', { name: 'Add a note', exact: true }).fill('Please keep the original date.');
    await page.screenshot({ path: info.outputPath(`note-${width}-${colorScheme}.png`), fullPage: true });
    await page.getByRole('button', { name: 'Send answer' }).click();
    await expect(page.getByTestId('answered')).toContainText('Please keep the original date.');
    await expect.poll(async () => (await outcome(second))?.outcome)
      .toMatchObject({ kind: 'choice', id: 'yes', note: 'Please keep the original date.' });
    // After a reload the answered message is under Replied, with its note.
    await page.reload();
    await page.getByRole('tab', { name: 'Replied', exact: true }).click();
    await page.getByTestId('row').filter({ hasText: followUp }).click();
    await expect(page.getByTestId('answered')).toContainText('Please keep the original date.');
  });
}

test('a choices-only request gets Other and a whitespace-only note is omitted', { tag: ['@answer'] }, async ({ page, world }) => {
  const sent = await question(world);
  await world.signIn(page);
  await open(page);
  await expect(page.getByRole('radio', { name: 'Other', exact: true })).toBeVisible();
  await page.getByRole('radio', { name: 'Yes', exact: true }).click();
  await page.getByRole('textbox', { name: 'Add a note' }).fill('   ');
  const answer = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/answer'));
  await page.getByRole('button', { name: 'Send answer' }).click();
  expect(JSON.stringify((await answer).postDataJSON())).not.toContain('note');
  await expect(page.getByTestId('answered')).toContainText('Yes');
  await expect.poll(async () => (await outcome(sent))?.outcome).toMatchObject({ kind: 'choice', id: 'yes' });
  expect((await outcome(sent)).outcome).not.toHaveProperty('note');
});
