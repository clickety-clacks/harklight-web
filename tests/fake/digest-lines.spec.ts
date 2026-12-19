import { expect, test, type Page } from '@playwright/test';

// The digest list's switch between whole message bodies and five lines.

const fake = (page: Page, what: string, data: unknown = {}) => page.request.post(`/__fake/${what}`, { data });
const SEEN_ACTION = { schema: 'attention-client.actions/1', actions: [{ id: 'seen', label: 'Seen', kind: 'value', value: 'seen' }] };

const long = (name: string) => Array.from({ length: 12 }, (_, i) => `${name} line ${i + 1} of the report.`).join('\n');
const MARKDOWN = '## Release notes\n\n- **Faster** search\n- A fix for [links](https://example.com/notes)\n- Third item\n- Fourth item\n\n### Known issues\n\n1. First issue\n2. Second issue\n3. Third issue';

async function setup(page: Page, width = 1400, height = 900, few = false) {
  await fake(page, 'reset');
  const send = (id: string, title: string, body: string) =>
    fake(page, 'send', { chat: true, message: { sender_id: 'agent:news', message_id: id, title, message_type: 'fyi', body, answer_ui: SEEN_ACTION } });
  // Sent oldest first; the list shows the newest at the top. The older ones
  // leave room to scroll once every body is cut short.
  for (let i = 8; i > 4 && !few; i--) await send(`l-${i}`, `Older report ${i}`, long('Omega'));
  if (!few) {
    await send('l-4', 'Fourth report', long('Delta'));
    await send('l-3', 'Third report', long('Gamma'));
  }
  await send('l-md', 'Notes', MARKDOWN);
  if (!few) await send('l-2', 'Second report', long('Beta'));
  await send('l-short', 'Short note', 'Lunch is at noon.');
  await send('l-1', 'First report', long('Alpha'));
  await page.setViewportSize({ width, height });
  await page.goto('/inbox#preview');
  await page.getByRole('button', { name: /^Open FYIs/ }).click();
  await expect(body(page, 'First report')).toBeVisible();
}

const list = (page: Page) => page.getByRole('main').filter({ has: page.locator('.fyi-entries') });
const item = (page: Page, title: string) => page.locator('.fyi-item').filter({ has: page.getByRole('button', { name: new RegExp(`^${title}(, Unseen)?$`) }) });
const body = (page: Page, title: string) => item(page, title).locator('.row-body');
const toggle = (page: Page) => page.getByRole('button', { name: /^Compress Messages/ });
const linesShown = (page: Page, title: string) =>
  body(page, title).evaluate((e) => Math.round(e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight)));
/** A click with no pointer: the test driver otherwise nudges the list to "reveal" the pinned button. */
const press = (page: Page) => toggle(page).evaluate((e: HTMLElement) => e.click());
/** How far a message starts below the toolbar. */
const offset = (page: Page, title: string) => item(page, title).evaluate((e) =>
  e.getBoundingClientRect().top - e.closest('.fyi-list')!.querySelector('.fyi-toolbar')!.getBoundingClientRect().bottom);
const settled = (page: Page) => expect.poll(() => page.evaluate(() =>
  document.querySelectorAll('[data-resizing]').length + [...document.querySelectorAll('.row-body')].flatMap((b) => b.getAnimations()).length)).toBe(0);

test('bodies are whole by default; the button cuts them to five lines and the browser remembers', async ({ page }) => {
  await setup(page);
  await expect(toggle(page)).toHaveAccessibleName('Compress Messages, Off');
  await expect(toggle(page)).toHaveAttribute('aria-pressed', 'false');
  await expect(toggle(page).locator('svg')).toHaveAttribute('data-lines', '5');
  expect(await linesShown(page, 'First report')).toBe(12);

  await toggle(page).click();
  await settled(page);
  await expect(toggle(page)).toHaveAccessibleName('Compress Messages, On');
  await expect(toggle(page)).toHaveAttribute('aria-pressed', 'true');
  await expect(toggle(page).locator('svg')).toHaveAttribute('data-lines', '3');
  expect(await linesShown(page, 'First report')).toBe(5);
  expect(await linesShown(page, 'Short note')).toBe(1);
  expect(await linesShown(page, 'Notes')).toBe(5);

  await page.reload();
  await page.getByRole('button', { name: /^Open FYIs/ }).click();
  await expect(toggle(page)).toHaveAttribute('aria-pressed', 'true');
  expect(await linesShown(page, 'First report')).toBe(5);

  await toggle(page).click();
  await settled(page);
  expect(await linesShown(page, 'First report')).toBe(12);
  expect(await linesShown(page, 'Notes')).toBeGreaterThan(5);
  await page.reload();
  await page.getByRole('button', { name: /^Open FYIs/ }).click();
  await expect(toggle(page)).toHaveAttribute('aria-pressed', 'false');
});

test('the Replied side has no button and keeps bodies whole', async ({ page }) => {
  await setup(page);
  await toggle(page).click();
  await settled(page);
  await page.getByRole('button', { name: /^(Mark seen|Acknowledge): First report/ }).click();
  await page.getByRole('button', { name: 'Back to Inbox' }).click();
  await page.getByRole('tab', { name: 'Replied' }).click();
  await page.getByRole('button', { name: /^Open (seen|acknowledged) FYIs/ }).click();
  await expect(body(page, 'First report')).toBeVisible();
  await expect(toggle(page)).toHaveCount(0);
  expect(await linesShown(page, 'First report')).toBe(12);
});

test('the heading being read stays put through both changes, with the height travelling', async ({ page }) => {
  await setup(page);
  await list(page).evaluate((el) => {
    const target = [...el.querySelectorAll('.fyi-item')].find((i) => i.textContent!.includes('Second report'))!;
    el.scrollTop += target.getBoundingClientRect().top - el.querySelector('.fyi-toolbar')!.getBoundingClientRect().bottom - 40;
  });
  const was = await offset(page, 'Second report');

  await press(page);
  expect(await body(page, 'Second report').evaluate((b) => b.getAnimations().length)).toBe(1);
  await settled(page);
  expect(Math.abs(await offset(page, 'Second report') - was)).toBeLessThan(1.5);
  expect(await linesShown(page, 'Second report')).toBe(5);

  await press(page);
  await settled(page);
  expect(Math.abs(await offset(page, 'Second report') - was)).toBeLessThan(1.5);

  // A second tap before the first change ends leaves a settled list.
  await press(page);
  await press(page);
  await settled(page);
  expect(Math.abs(await offset(page, 'Second report') - was)).toBeLessThan(1.5);
  expect(await linesShown(page, 'Second report')).toBe(12);
});

test('part way through a long message, cutting it shows it from its start', async ({ page }) => {
  await setup(page, 390, 400);
  await list(page).evaluate((el) => {
    const target = [...el.querySelectorAll('.fyi-item')].find((i) => i.textContent!.includes('Beta line'))!;
    el.scrollTop += target.getBoundingClientRect().top - el.querySelector('.fyi-toolbar')!.getBoundingClientRect().bottom + 90;
  });
  await press(page);
  await settled(page);
  expect(Math.abs(await offset(page, 'Second report'))).toBeLessThan(1.5);
});

test('with reduced motion the change is immediate', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await setup(page);
  await toggle(page).click();
  expect(await page.evaluate(() => document.querySelectorAll('[data-resizing]').length
    + [...document.querySelectorAll('.row-body')].flatMap((b) => b.getAnimations()).length)).toBe(0);
  expect(await linesShown(page, 'First report')).toBe(5);
});

for (const [name, width, height] of [['desktop', 1400, 1100], ['phone', 390, 1200]] as const) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`screens: ${name} ${scheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await setup(page, width, height, true);
      const shot = (state: string) => page.screenshot({ path: `test-results/screens/digest-lines-${name}-${scheme}-${state}.png`, animations: 'disabled' });
      await shot('full');
      await toggle(page).click();
      await settled(page);
      await shot('five-lines');
    });
  }
}

test('code and aligned text keep their indentation, cut or whole, on both sides', async ({ page }) => {
  await fake(page, 'reset');
  const text = 'steps:\n    - name:    build\n        run: make';
  await fake(page, 'send', { chat: true, message: { sender_id: 'agent:news', message_id: 'l-code', title: 'Config', message_type: 'fyi',
    body: '```yaml\n' + text + '\n```', answer_ui: SEEN_ACTION } });
  await page.goto('/inbox#preview');
  await page.getByRole('button', { name: /^Open FYIs/ }).click();
  // innerText is what is drawn: collapsed spaces would be missing from it.
  const shown = () => body(page, 'Config').evaluate((e: HTMLElement) => e.innerText.trimEnd());
  await expect.poll(shown).toBe(text);
  await press(page);
  await settled(page);
  expect(await shown()).toBe(text);

  await page.getByRole('button', { name: /^(Mark seen|Acknowledge): Config/ }).click();
  await page.getByRole('button', { name: 'Back to Inbox' }).click();
  await page.getByRole('tab', { name: 'Replied' }).click();
  await page.getByRole('button', { name: /^Open (seen|acknowledged) FYIs/ }).click();
  await expect.poll(shown).toBe(text);
});
