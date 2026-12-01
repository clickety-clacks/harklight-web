import { expect, test, type Page } from '@playwright/test';

async function account(page: Page, eligible: boolean | undefined) {
  await page.request.post('/__fake/reset');
  await page.route('**/account/web-settings.json', (route) =>
    route.fulfill({ json: { admin_url: null, first_agent_prompt: eligible } }));
  await page.context().route('**/components', (route) => {
    eligible = false;
    return route.fulfill({ contentType: 'text/html', body: '<h1>Agent setup</h1>' });
  });
}

for (const width of [390, 1280]) {
  test(`fresh account opens agent setup and stays prompted only until the visit at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    await account(page, true);
    await page.goto('/inbox');
    const prompt = page.getByRole('dialog', { name: 'Connect your first agent' });
    await expect(prompt).toBeVisible();
    await prompt.getByRole('link', { name: 'Connect an agent' }).click();
    await expect(page).toHaveURL(/\/components$/);
    await expect(page.getByRole('heading', { name: 'Agent setup' })).toBeVisible();
    await page.goto('/inbox');
    const settings = page.waitForResponse('**/account/web-settings.json');
    await page.reload();
    await settings;
    await expect(page.getByTestId('row').first()).toBeVisible();
    await expect(prompt).toHaveCount(0);
  });
}

test('dismissal keeps Settings entry usable and a Settings visit suppresses later prompts', async ({ page }) => {
  await account(page, true);
  await page.goto('/inbox');
  const prompt = page.getByRole('dialog', { name: 'Connect your first agent' });
  await prompt.getByRole('button', { name: 'Not now' }).click();
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Back to inbox' }).click();
  await expect(prompt).toHaveCount(0);
  await page.getByRole('button', { name: 'Settings' }).click();
  const popup = page.waitForEvent('popup');
  await page.getByRole('link', { name: 'Connect an agent' }).click();
  await expect(await popup).toHaveURL(/\/components$/);
  await page.goto('/inbox');
  const settings = page.waitForResponse('**/account/web-settings.json');
  await page.reload();
  await settings;
  await expect(page.getByTestId('row').first()).toBeVisible();
  await expect(prompt).toHaveCount(0);
});

for (const eligible of [false, undefined]) {
  test(`suppresses the prompt when eligibility is ${eligible}`, async ({ page }) => {
    await account(page, eligible);
    const settings = page.waitForResponse('**/account/web-settings.json');
    await page.goto('/inbox');
    await settings;
    await expect(page.getByTestId('row').first()).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'Connect your first agent' })).toHaveCount(0);
  });
}
