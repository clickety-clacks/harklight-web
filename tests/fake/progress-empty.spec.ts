import { expect, test, type Page } from '@playwright/test';

// The main list's Progress entry while there are no bars, and what it opens.

const fake = (page: Page, what: string, data: unknown = {}) => page.request.post(`/__fake/${what}`, { data });
const PROMPT = 'give me a Harklight progress bar for [subject]';

const empty = (page: Page) => page.getByRole('button', { name: 'Open Progress, no progress bars', exact: true });
const summary = (page: Page) => page.getByRole('button', { name: /^Open Progress/ });
const about = (page: Page) => page.locator('.progress-about');

const sendBar = (page: Page, id: string, title: string) => fake(page, 'send', { chat: true, message: {
  sender_id: 'agent:build', message_id: id, title, message_type: 'fyi',
  progress: { percent: 35, stage: 'Build', updated_at: new Date().toISOString(), segments: [{ stage: 'Build', width: 35 }] },
} });

async function setup(page: Page, width = 1280) {
  await fake(page, 'reset');
  await fake(page, 'progress-seen-flag', { on: true });
  await fake(page, 'progress-dismissal', { on: true });
  await page.setViewportSize({ width, height: 850 });
}

for (const width of [390, 1280]) for (const colorScheme of ['light', 'dark'] as const) {
  test(`with no bars one quiet entry opens what a progress bar is at ${width}px ${colorScheme}`, async ({ page }) => {
    await setup(page, width);
    await page.emulateMedia({ colorScheme });
    await page.goto('/inbox#preview');
    await expect(empty(page)).toHaveCount(1);
    await expect(empty(page)).toHaveText('No progress bars');
    await expect(page.getByTestId('row').first()).toBeVisible();
    await page.screenshot({ path: `test-results/screens/progress-empty-list-${width}-${colorScheme}.png` });
    await empty(page).click();
    await expect(page.getByRole('heading', { name: 'Progress', exact: true })).toBeFocused();
    await expect(about(page)).toContainText('multi-step work');
    await expect(about(page)).toContainText('nudge you if the agent gets blocked');
    await expect(about(page).getByText(PROMPT, { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await page.screenshot({ path: `test-results/screens/progress-empty-about-${width}-${colorScheme}.png` });
    if (width === 390) {
      await page.getByRole('button', { name: 'Back to Inbox' }).click();
      await expect(empty(page)).toBeVisible();
    }
  });
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`the empty Progress page shows a preview and a prompt that Copy puts on the clipboard, ${colorScheme}`, async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await setup(page);
    await page.emulateMedia({ colorScheme });
    await page.goto('/inbox#preview');
    await empty(page).click();
    await expect(about(page).getByRole('heading', { level: 2, name: 'Follow an agent’s work, live' })).toBeVisible();
    await expect(about(page).locator('.progress-about-card')).toBeVisible();
    await expect(about(page).locator('.progress-about-track > span')).toBeVisible();
    const copy = about(page).getByRole('button', { name: 'Copy', exact: true });
    await expect(copy).toBeVisible();
    await copy.click();
    await expect(about(page).getByRole('button', { name: 'Copied', exact: true })).toBeVisible();
    await expect(about(page).getByRole('status')).toHaveText('Prompt copied');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(PROMPT);
    await expect(copy).toHaveText('Copy', { timeout: 5000 });
  });
}

test('a bar arriving on the live feed takes the entry’s place, and clearing it brings the entry back', async ({ page }) => {
  await setup(page);
  await page.goto('/inbox#preview');
  await empty(page).focus();
  await sendBar(page, 'p-live', 'Live build');
  await expect(empty(page)).toHaveCount(0);
  await expect(summary(page)).toHaveCount(1);
  await expect(summary(page)).toBeFocused();
  await expect(summary(page).getByRole('progressbar', { name: 'Live build' })).toHaveAttribute('aria-valuenow', '35');
  await summary(page).click();
  await expect(about(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Clear: Live build' }).click();
  await expect(about(page)).toBeVisible();
  await expect(empty(page)).toHaveCount(1);
});

test('a bar arriving while the description is open takes its place there too', async ({ page }) => {
  await setup(page, 390);
  await page.goto('/inbox#preview');
  await empty(page).click();
  await expect(about(page)).toBeVisible();
  await sendBar(page, 'p-live', 'Live build');
  await expect(page.locator('.pbar-card')).toHaveCount(1);
  await expect(about(page)).toHaveCount(0);
});

test('the entry is in the Inbox only, and an Inbox with nothing else still says so', async ({ page }) => {
  await setup(page);
  await page.route(/\/v2\/inbox(\?|$)/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, items: [], next_page: null } });
  });
  await page.goto('/inbox#preview');
  await expect(empty(page)).toBeVisible();
  await expect(page.getByText('No messages', { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Replied' }).click();
  await expect(summary(page)).toHaveCount(0);
});

test('the entry waits until every page has loaded, since an older one may hold a bar', async ({ page }) => {
  await setup(page);
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route(/\/v2\/inbox(\?|$)/, async (route) => {
    if (new URL(route.request().url()).searchParams.has('page')) {
      await held;
      return route.fulfill({ json: { items: [], next_page: null, rev: 0 } });
    }
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), next_page: 'older' } });
  });
  await page.goto('/inbox#preview');
  await expect(page.getByTestId('row').first()).toBeVisible();
  await expect(summary(page)).toHaveCount(0);
  release();
  await expect(empty(page)).toBeVisible();
});

test('with the flag off there is no Progress entry', async ({ page }) => {
  await setup(page);
  await fake(page, 'progress-seen-flag', { on: false });
  await page.goto('/inbox#preview');
  await expect(page.getByTestId('row').first()).toBeVisible();
  await expect(summary(page)).toHaveCount(0);
});
