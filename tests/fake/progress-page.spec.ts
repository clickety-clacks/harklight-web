import { expect, test, type Locator, type Page } from '@playwright/test';

// The Progress page and its main-list entry (feature flag progressSeen).

const fake = (page: Page, what: string, data: unknown = {}) => page.request.post(`/__fake/${what}`, { data });

const SEEN_ACTION = { schema: 'attention-client.actions/1', actions: [{ id: 'seen', label: 'Seen', kind: 'value', value: 'seen' }] };

type Seg = [string, number];
const progress = (percent: number, segments: Seg[], at: string, note?: string) => ({
  percent,
  stage: segments[segments.length - 1]?.[0] ?? 'Start',
  ...(note ? { note } : {}),
  updated_at: at,
  segments: segments.map(([stage, width]) => ({ stage, width })),
});

const send = (page: Page, id: string, title: string, p: ReturnType<typeof progress>, extra: Record<string, unknown> = {}) =>
  fake(page, 'send', { chat: true, message: { sender_id: 'agent:build', message_id: id, title, message_type: 'fyi', progress: p, answer_ui: SEEN_ACTION, ...extra } });

async function setup(page: Page, width = 1400) {
  await fake(page, 'reset');
  await fake(page, 'progress-seen-flag', { on: true });
  await fake(page, 'progress-dismissal', { on: true });
  await send(page, 'p-build', 'Build release', progress(45, [['Fetch', 20], ['Compile', 25]], '2026-12-09T10:00:00Z', 'Compiling the server and the web client, then packaging both into the release archive for every supported platform and architecture we ship.'));
  await send(page, 'p-tests', 'Run tests', progress(100, [['Unit', 60], ['E2E', 40]], '2026-12-09T09:00:00Z'));
  await send(page, 'p-deploy', 'Deploy', progress(40, [['Stage', 30], ['Canary', 40]], '2026-12-09T11:00:00Z', 'Rolled back the canary'));
  await fake(page, 'send', { chat: true, message: { sender_id: 'agent:news', message_id: 'fyi-1', title: 'Weekly note', message_type: 'fyi', body: 'Plain FYI', answer_ui: SEEN_ACTION } });
  await page.setViewportSize({ width, height: 900 });
  await page.goto('/inbox#preview');
}

// What each plan row's mark shows: a checkmark, the spinner, or the hollow circle.
const planMarks = (rows: Locator) =>
  rows.evaluateAll((items) =>
    items.map((li) => {
      const mark = li.querySelector('.progress-plan-mark');
      if (mark?.classList.contains('progress-plan-mark--done')) return 'done';
      if (mark?.classList.contains('progress-plan-mark--working')) return 'working';
      return mark?.querySelector('circle') ? 'open' : 'none';
    }),
  );

const summary = (page: Page) => page.getByRole('button', { name: /^Open Progress/ });
const card = (page: Page, title: string) => page.locator('.pbar-card').filter({ has: page.getByRole('button', { name: title, exact: true }) });

test('Progress leaves the FYI digest for one main-list entry showing the latest bar', async ({ page }) => {
  await setup(page);
  await expect(summary(page)).toBeVisible();
  // The most recently updated bar is drawn small in the entry.
  await expect(summary(page).locator('.progress-summary-name')).toContainText('Deploy');
  await expect(summary(page).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '40');
  await page.getByRole('button', { name: /^Open FYIs/ }).click();
  await expect(page.getByRole('button', { name: /^Weekly note(, Unseen)?$/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Build release(, Unseen)?$/ })).toHaveCount(0);
  await page.screenshot({ path: 'test-results/screens/progress-main-list.png' });
});

test('the Progress page shows every bar side by side with its latest update', async ({ page }) => {
  await setup(page);
  await summary(page).click();
  await expect(page.getByRole('heading', { name: 'Progress' })).toBeFocused();
  await expect(page.locator('.pbar-card')).toHaveCount(3);
  // n-up: on a wide window the first two bars share a row.
  const boxes = await page.locator('.pbar-card').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().top));
  expect(boxes[0]).toBe(boxes[1]);
  // At most two lines of the latest update.
  const update = card(page, 'Build release').locator('.pbar-update');
  const lines = await update.evaluate((e) => Math.round(e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight)));
  expect(lines).toBeLessThanOrEqual(2);
  // One segment per update, each its own colour.
  const segs = card(page, 'Build release').locator('.pbar-seg');
  await expect(segs).toHaveCount(2);
  const colours = await segs.evaluateAll((els) => els.map((e) => getComputedStyle(e).backgroundColor));
  expect(new Set(colours).size).toBe(2);
  // Progress offers no Seen or Acknowledge of its own.
  await expect(page.getByRole('button', { name: /Seen:|Acknowledge/ })).toHaveCount(0);
  await page.screenshot({ path: 'test-results/screens/progress-page-wide.png' });
});

test('an update that moved a bar backwards keeps every segment, compressed to the new value', async ({ page }) => {
  await setup(page);
  await summary(page).click();
  // 30 + 40 = 70 drawn as 40: both updates stay, scaled by 40/70.
  const segs = card(page, 'Deploy').locator('.pbar-seg');
  const widths = await segs.evaluateAll((els) => els.map((e) => parseFloat((e as HTMLElement).style.width)));
  expect(widths).toHaveLength(2);
  expect(widths[0]).toBeCloseTo((30 * 40) / 70, 3);
  expect(widths[1]).toBeCloseTo((40 * 40) / 70, 3);
});

test('a bar fades to grey over the last quarter before its next update is due', async ({ page }) => {
  await fake(page, 'reset');
  await fake(page, 'progress-seen-flag', { on: true });
  const hour = 3_600_000;
  const iso = (ms: number) => new Date(ms).toISOString();
  const now = Date.now();
  // With no due time given, the next update is due a day after the latest.
  await send(page, 'p-fresh', 'Fresh', progress(20, [['A', 20]], iso(now - hour)));
  await send(page, 'p-fading', 'Fading', progress(20, [['A', 20]], iso(now - 21 * hour)));
  await send(page, 'p-stale', 'Stale', progress(20, [['A', 20]], iso(now - 30 * hour)));
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto('/inbox#preview');
  await summary(page).click();
  const sat = async (t: string) => Number(await card(page, t).getByRole('progressbar').getAttribute('data-saturation'));
  expect(await sat('Fresh')).toBe(1);
  expect(await sat('Fading')).toBeGreaterThan(0.4);
  expect(await sat('Fading')).toBeLessThan(0.6);
  expect(await sat('Stale')).toBe(0);
  // The main-list entry's small bar fades too: Fresh is the latest there.
  await expect(summary(page).getByRole('progressbar')).toHaveAttribute('data-saturation', '1.00');
  await page.screenshot({ path: 'test-results/screens/progress-page-staleness.png' });
  await fake(page, 'revise', { title: 'Stale', message: { progress: progress(30, [['A', 20], ['B', 10]], iso(Date.now())) } });
  await expect.poll(() => sat('Stale')).toBe(1);
});

test('a bar opens its own page with its chat, and Back returns to Progress', async ({ page }) => {
  await setup(page);
  await summary(page).click();
  await page.getByRole('button', { name: 'Deploy', exact: true }).click();
  await expect(page.locator('.detail .msg-title')).toHaveText('Deploy');
  await expect(page.getByRole('textbox', { name: 'Write a message' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^(Seen|Acknowledge)$/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Back to Progress' }).click();
  await expect(page.locator('.pbar-card')).toHaveCount(3);
});

test('clearing a bar removes it until its next update; Clear completed clears 100% bars', async ({ page }) => {
  await setup(page);
  await summary(page).click();
  await page.getByRole('button', { name: 'Clear: Build release' }).click();
  await expect(card(page, 'Build release')).toHaveCount(0);
  await page.getByRole('button', { name: 'Clear completed' }).click();
  await expect(card(page, 'Run tests')).toHaveCount(0);
  await expect(page.locator('.pbar-card')).toHaveCount(1);
  await fake(page, 'revise', { title: 'Build release', message: { progress: progress(60, [['Fetch', 20], ['Compile', 25], ['Package', 15]], '2026-12-09T12:00:00Z') } });
  await expect(card(page, 'Build release')).toHaveCount(1);
});

test('with the flag off, Progress stays in the FYI lists as before', async ({ page }) => {
  await setup(page);
  await fake(page, 'progress-seen-flag', { on: false });
  await page.goto('/inbox#preview');
  await expect(summary(page)).toHaveCount(0);
  await page.getByRole('button', { name: /^Open FYIs/ }).click();
  await expect(page.getByRole('button', { name: /^Build release(, Unseen)?$/ })).toBeVisible();
});

test('on a phone the Progress page has its own Back', async ({ page }) => {
  await setup(page, 390);
  await summary(page).click();
  await expect(page.locator('.pbar-card')).toHaveCount(3);
  await page.screenshot({ path: 'test-results/screens/progress-page-phone.png', fullPage: true });
  await page.getByRole('button', { name: 'Back to Inbox' }).click();
  await expect(summary(page)).toBeVisible();
});

test('the checkmark reads Acknowledge in the FYI list, and acknowledging moves the FYI to Acknowledged', async ({ page }) => {
  await setup(page);
  await page.getByRole('button', { name: /^Open FYIs/ }).click();
  await expect(page.getByRole('button', { name: /^Mark seen: / })).toHaveCount(0);
  await page.getByRole('button', { name: 'Acknowledge: Weekly note' }).click();
  await expect(page.getByRole('button', { name: /^Weekly note(, Unseen)?$/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Back to Inbox' }).click();
  await page.getByRole('tab', { name: 'Replied' }).click();
  await page.getByRole('button', { name: 'Open acknowledged FYIs' }).click();
  await expect(page.getByRole('heading', { name: 'Acknowledged FYIs' })).toBeVisible();
  await expect(page.locator('.fyi-item').filter({ hasText: 'Weekly note' })).toContainText('Acknowledged');
  await page.screenshot({ path: 'test-results/screens/fyi-acknowledged.png' });
});

test('a plan with done_steps checks exactly those steps, in any order', async ({ page }) => {
  await setup(page);
  const steps = ['Collect', 'Repair', 'Index', 'Verify', 'Publish'];
  const plan = (next: Record<string, unknown>) =>
    ({ ...progress(45, [['Fetch', 20], ['Compile', 25]], '2026-12-09T10:00:00Z'), blocked: 'Waiting for a response', plan: { steps, ...next } });
  const revise = (next: Record<string, unknown>) => fake(page, 'revise', { title: 'Build release', message: { progress: plan(next) } });
  const region = page.locator('.progress-detail').getByRole('region', { name: 'Plan' });
  const rows = region.getByRole('listitem');
  const marks = () => planMarks(rows);
  const current = region.locator('[aria-current="step"]');

  // The bar is blocked throughout, so its current step keeps the plain circle: no spinner anywhere.
  await revise({ current_step: 'Repair', done_steps: ['Verify', 'Collect'] });
  await summary(page).click();
  await page.getByRole('button', { name: 'Build release', exact: true }).click();
  await expect(rows).toHaveText(['Done: Collect', 'Repair blocked', 'Index', 'Done: Verify', 'Publish']);
  expect(await marks()).toEqual(['done', 'open', 'open', 'done', 'open']);
  await expect(current).toHaveText('Repair blocked');
  await page.screenshot({ path: 'test-results/screens/progress-done-steps-wide.png', animations: 'disabled' });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(rows.last()).toBeInViewport();
  await page.screenshot({ path: 'test-results/screens/progress-done-steps-phone.png', animations: 'disabled' });

  // Live: the current step becomes done, so it shows as done; an unknown label adds nothing.
  await revise({ current_step: 'Repair', done_steps: ['Repair', 'Publish', 'Not a step'] });
  await expect(rows).toHaveText(['Collect', 'Done: Repair', 'Index', 'Verify', 'Done: Publish']);
  expect(await marks()).toEqual(['open', 'done', 'open', 'open', 'done']);
  await expect(region.locator('[aria-current], .progress-plan-current, .progress-plan-blocked')).toHaveCount(0);

  // Present but empty: nothing is done, and there is no guess from order.
  await revise({ current_step: 'Index', done_steps: [] });
  await expect(rows).toHaveText(['Collect', 'Repair', 'Index blocked', 'Verify', 'Publish']);
  expect(await marks()).toEqual(['open', 'open', 'open', 'open', 'open']);

  // Repeated step labels are all done.
  await revise({ steps: ['Build', 'Test', 'Build'], current_step: 'Test', done_steps: ['Build'] });
  await expect(rows).toHaveText(['Done: Build', 'Test blocked', 'Done: Build']);

  // A current step outside the list is not a step: done_steps naming it is ignored.
  await revise({ steps: ['Collect'], current_step: 'Extra', done_steps: ['Extra'] });
  await expect(rows).toHaveText(['Collect', 'Extra blocked']);
  expect(await marks()).toEqual(['open', 'open']);
  await expect(current).toHaveText('Extra blocked');
  await expect(current).toHaveClass('progress-plan-current');

  // Absent: the steps before the current one are done, as before.
  await revise({ current_step: 'Index' });
  await expect(rows).toHaveText(['Done: Collect', 'Done: Repair', 'Index blocked', 'Verify', 'Publish']);
  await expect(current).toHaveText('Index blocked');
});

// "The checkmarks being worked on in progress bars need little spinning indeterminate indicators."
for (const mode of ['light', 'dusk'] as const) {
  test(`the step being worked on spins a small indicator; done steps check, others circle, a blocked bar does not spin (${mode})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: mode === 'dusk' ? 'dark' : 'light', reducedMotion: 'no-preference' });
    await setup(page);
    const plan = (next: Record<string, unknown>, blocked?: string) =>
      ({ ...progress(45, [['Fetch', 20], ['Compile', 25]], '2026-12-09T10:00:00Z'), ...(blocked ? { blocked } : {}), plan: next });
    const revise = (next: Record<string, unknown>, blocked?: string) => fake(page, 'revise', { title: 'Build release', message: { progress: plan(next, blocked) } });
    const region = page.locator('.progress-detail').getByRole('region', { name: 'Plan' });
    const rows = region.getByRole('listitem');
    const marks = () => planMarks(rows);
    const current = region.locator('[aria-current="step"]');
    const spinner = region.locator('.progress-plan-mark--working');

    await revise({ steps: ['Collect', 'Repair', 'Index', 'Verify'], current_step: 'Index' });
    await summary(page).click();
    await page.getByRole('button', { name: 'Build release', exact: true }).click();
    await expect(rows).toHaveText(['Done: Collect', 'Done: Repair', 'Index', 'Verify']);
    expect(await marks()).toEqual(['done', 'done', 'working', 'open']);
    await expect(current.locator('.progress-plan-mark--working')).toHaveCount(1);
    await expect(spinner).toHaveCount(1);
    await expect(spinner).toHaveAttribute('aria-hidden', 'true');

    // It is the same size and colour as the other step marks.
    // (Layout size, since a rotating mark's on-screen box grows mid-turn.)
    const size = (sel: string) => region.locator(sel).first().evaluate((el) => [getComputedStyle(el).width, getComputedStyle(el).height]);
    const spin = await size('.progress-plan-mark--working');
    expect(spin).toEqual(await size('.progress-plan-mark:not(.progress-plan-mark--done):not(.progress-plan-mark--working)'));
    expect(spin).toEqual(await size('.progress-plan-mark--done'));
    const stroke = (sel: string) => region.locator(sel).first().evaluate((el) => getComputedStyle(el).stroke);
    expect(await stroke('.progress-plan-mark--working')).toBe(await stroke('.progress-plan-mark--done'));

    // It animates: a running, endless spin whose rotation changes over time.
    const anim = () => spinner.evaluate((el) => el.getAnimations().map((a) => ({ name: (a as CSSAnimation).animationName, state: a.playState, iterations: a.effect?.getTiming().iterations, duration: a.effect?.getTiming().duration })));
    expect(await anim()).toEqual([{ name: 'hk-spin', state: 'running', iterations: Infinity, duration: 800 }]);
    const angle = () => spinner.evaluate((el) => getComputedStyle(el).transform);
    const first = await angle();
    await expect.poll(angle).not.toBe(first);
    await page.screenshot({ path: `test-results/screens/progress-plan-spinner-${mode}.png`, animations: 'disabled' });

    // Reduced motion keeps the spin, slower, as the app's other spinner does.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect.poll(async () => (await anim())[0]?.duration).toBe(2400);
    await page.emulateMedia({ reducedMotion: 'no-preference' });

    // Live: blocked, the current step keeps its circle and 'blocked' label, and nothing spins.
    await revise({ steps: ['Collect', 'Repair', 'Index', 'Verify'], current_step: 'Index' }, 'Waiting for a response');
    await expect(rows).toHaveText(['Done: Collect', 'Done: Repair', 'Index blocked', 'Verify']);
    expect(await marks()).toEqual(['done', 'done', 'open', 'open']);
    await expect(spinner).toHaveCount(0);

    // Unblocked again, the spinner returns.
    await revise({ steps: ['Collect', 'Repair', 'Index', 'Verify'], current_step: 'Index' });
    await expect(rows).toHaveText(['Done: Collect', 'Done: Repair', 'Index', 'Verify']);
    await expect(spinner).toHaveCount(1);

    // The extra current row (current_step not one of the steps) gets the spinner.
    await revise({ steps: ['Collect', 'Repair'], current_step: 'Extra', done_steps: ['Collect'] });
    await expect(rows).toHaveText(['Done: Collect', 'Repair', 'Extra']);
    expect(await marks()).toEqual(['done', 'open', 'working']);
    await expect(current).toHaveText('Extra');
    await expect(current.locator('.progress-plan-mark--working')).toHaveCount(1);

    // A current step that is done shows the checkmark, not the spinner.
    await revise({ steps: ['Collect', 'Repair'], current_step: 'Repair', done_steps: ['Repair'] });
    await expect(rows).toHaveText(['Collect', 'Done: Repair']);
    expect(await marks()).toEqual(['open', 'done']);
    await expect(spinner).toHaveCount(0);
  });
}
