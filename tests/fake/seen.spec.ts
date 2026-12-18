import { expect, test, type Page } from '@playwright/test';

// Seen (the person viewed it; eye) kept apart from Acknowledged (the
// checkmark action agents are told about), with the progressSeen flag on and
// a Server that serves API version 2026-12-12. The fake's client-version
// override applies the chosen pin to both browser and fixture requests.

const fake = (page: Page, what: string, data: unknown = {}) => page.request.post(`/__fake/${what}`, { data });
const SEEN_ACTION = { schema: 'attention-client.actions/1', actions: [{ id: 'seen', label: 'Seen', kind: 'value', value: 'seen' }] };
const OK_ACTION = { schema: 'attention-client.actions/1', actions: [{ id: 'ok', label: 'OK', kind: 'value', value: 'ok' }] };

const progress = (percent: number, reported: number[], at = new Date().toISOString()) => ({
  percent, stage: 'Work', updated_at: at,
  segments: reported.map((r, i) => ({ stage: `Step ${i + 1}`, width: 0, reported_percent: r })),
});

async function setup(page: Page, { width = 1400, server = { version: true, reminders: true, bulkDismiss: true, viewed: true }, pin = '2026-12-12' as string | null } = {}) {
  await fake(page, 'reset');
  await fake(page, 'progress-seen-flag', { on: true });
  await fake(page, 'progress-dismissal', { on: true });
  await fake(page, 'progress-seen', server);
  if (pin) await fake(page, 'client-version', { version: pin });
  await fake(page, 'send', { chat: true, message: { sender_id: 'agent:ops', message_id: 'q-1', title: 'Approve the rollout', message_type: 'request', answer_ui: OK_ACTION } });
  await fake(page, 'send', { chat: true, message: { sender_id: 'agent:ops', message_id: 'n-1', title: 'Heads up on the rota', message_type: 'request', answer_ui: SEEN_ACTION } });
  await fake(page, 'send', { chat: true, message: { sender_id: 'agent:news', message_id: 'fyi-1', title: 'Weekly note', message_type: 'fyi', body: 'Plain FYI', answer_ui: SEEN_ACTION } });
  await fake(page, 'send', { chat: true, message: { sender_id: 'agent:build', message_id: 'p-1', title: 'Index rebuild', message_type: 'fyi', progress: progress(40, [20, 60, 40]), answer_ui: SEEN_ACTION } });
  await fake(page, 'send', { chat: true, message: { sender_id: 'agent:build', message_id: 'p-2', title: 'Backfill', message_type: 'fyi', progress: progress(100, [50, 100]), answer_ui: SEEN_ACTION } });
  await page.setViewportSize({ width, height: 900 });
  await page.goto('/inbox#preview');
}

const row = (page: Page, title: string) => page.locator('.row-with-actions').filter({ has: page.getByRole('button', { name: new RegExp(title) }) });
const summary = (page: Page) => page.getByRole('button', { name: /^Open Progress/ });
// Dots for not-yet-viewed rows. The fixture's own unread chat replies carry the same dot, so they are left out.
const viewDots = (page: Page) => page.locator('.row:not(.row--reply):not(:has-text("Unread chat reply")) .unseen-dot');
const writes = async (page: Page) => (await fake(page, 'progress-seen-writes')).json() as Promise<{ bulk: { path: string; items: { item_id: string }[] }[]; single: number }>;

test('opening a message marks it Seen; Acknowledged stays a separate checkmark action', async ({ page }) => {
  await setup(page);
  await expect(row(page, 'Approve the rollout').locator('.unseen-dot')).toBeVisible();
  await page.screenshot({ path: 'test-results/screens/seen-list-unseen.png' });
  await row(page, 'Approve the rollout').getByTestId('row').click();
  await expect(row(page, 'Approve the rollout').locator('.unseen-dot')).toHaveCount(0);
  expect((await writes(page)).single).toBe(1);
  // Opening never acknowledges: the agent hears nothing.
  const inbox = await (await page.request.get('/v2/inbox')).json();
  const item = inbox.items.find((i: { message: { title: string } }) => i.message.title === 'Approve the rollout');
  expect(item.seen).toBe(true);
  expect(item.acknowledged).toBe(false);
});

test('row actions: the eye marks Seen and the checkmark Acknowledges', async ({ page }) => {
  await setup(page);
  const r = row(page, 'Heads up on the rota');
  await r.hover();
  await expect(r.getByRole('button', { name: 'Mark seen: Heads up on the rota' })).toBeVisible();
  await expect(r.getByRole('button', { name: 'Acknowledge: Heads up on the rota' })).toBeVisible();
  await page.screenshot({ path: 'test-results/screens/seen-row-actions.png' });
  await r.getByRole('button', { name: 'Mark seen: Heads up on the rota' }).click();
  await expect(r.locator('.unseen-dot')).toHaveCount(0);
  await r.hover();
  await r.getByRole('button', { name: 'Acknowledge: Heads up on the rota' }).click();
  // Acknowledged is the answer the agent is told about (kind `acknowledged` in 2026-12-12).
  await expect.poll(async () => {
    const inbox = await (await page.request.get('/v2/inbox')).json();
    const item = inbox.items.find((i: { message: { title: string } }) => i.message.title === 'Heads up on the rota');
    return item.terminal?.answer?.kind ?? (item.acknowledged ? 'acknowledged' : null);
  }).toBe('acknowledged');
  // The detail keeps its Acknowledged confirmation.
  await r.getByTestId('row').click();
  await expect(page.getByTestId('seen-done')).toHaveText('Acknowledged');
});

test("the list's Mark all seen marks normal messages only", async ({ page }) => {
  await setup(page);
  await page.getByRole('button', { name: 'Mark all seen', exact: true }).click();
  await expect(viewDots(page)).toHaveCount(0);
  const { bulk } = await writes(page);
  expect(bulk).toHaveLength(1);
  const titles = await page.evaluate(async (ids) => {
    const inbox = await (await fetch('/v2/inbox')).json();
    return ids.map((id: string) => inbox.items.find((i: { item_id: string }) => i.item_id === id).message.title);
  }, bulk[0].items.map((i) => i.item_id));
  expect(titles).toContain('Approve the rollout');
  expect(titles).not.toContain('Weekly note');
  expect(titles).not.toContain('Index rebuild');
  // The FYI digest still counts its unseen FYIs.
  await expect(page.getByRole('button', { name: /^Open FYIs, [1-9]\d* unseen/ })).toBeVisible();
});

test("opening an FYI's detail marks it Seen, and the digest has its own Mark all seen", async ({ page }) => {
  await setup(page);
  await expect(page.getByRole('button', { name: /^Open FYIs/ })).toHaveAccessibleName(/ unseen$/);
  const before = Number((await page.getByRole('button', { name: /^Open FYIs/ }).getAttribute('aria-label'))!.match(/(\d+) unseen/)![1]);
  await page.getByRole('button', { name: /^Open FYIs/ }).click();
  await expect(page.getByRole('button', { name: 'Mark seen: Weekly note' })).toBeVisible();
  await page.screenshot({ path: 'test-results/screens/seen-fyi-list.png' });
  // An unseen FYI carries one dot and says Unseen.
  const weekly = page.getByRole('article').filter({ hasText: 'Weekly note' });
  await expect(weekly.locator('.unseen-dot')).toHaveCount(1);
  await page.getByRole('button', { name: 'Weekly note, Unseen', exact: true }).click();
  await page.getByRole('button', { name: 'Back to FYIs' }).click();
  await expect(page.getByRole('button', { name: 'Mark seen: Weekly note' })).toHaveCount(0);
  await expect(weekly.locator('.unseen-dot')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Weekly note', exact: true })).toBeVisible();
  await expect(page.locator('.fyi-unseen')).toHaveText(`${before - 1} unseen`);
  await expect(page.getByRole('button', { name: /^Open FYIs/ })).toHaveAccessibleName(new RegExp(`${before - 1} unseen`));
  // Still waiting for its Acknowledge.
  await expect(page.getByRole('button', { name: 'Acknowledge: Weekly note' })).toBeVisible();
});

test('the FYI digest Mark all seen sends the FYIs in one request', async ({ page }) => {
  await setup(page);
  await page.getByRole('button', { name: /^Open FYIs/ }).click();
  await page.getByRole('navigation', { name: 'FYI list controls' }).getByRole('button', { name: 'Mark all seen' }).click();
  await page.getByRole('dialog', { name: 'Mark all FYIs seen?' }).getByRole('button', { name: 'Mark all seen', exact: true }).click();
  await expect(page.locator('.fyi-unseen')).toHaveText('0 unseen');
  const { bulk } = await writes(page);
  expect(bulk.map((b) => b.path)).toEqual(['/items/seen']);
});

test('Progress: opening the page marks nothing, opening a bar marks it, Mark all seen marks the rest, and a new update is unseen again', async ({ page }) => {
  await setup(page);
  await expect(summary(page)).toHaveAccessibleName('Open Progress, 2 unseen');
  await summary(page).click();
  await expect(page.locator('.pbar-new')).toHaveCount(2);
  expect((await writes(page)).single).toBe(0);
  await page.screenshot({ path: 'test-results/screens/seen-progress-unseen.png' });
  await expect(page.locator('.pbar-new')).toHaveCount(2);
  await page.getByRole('button', { name: 'Index rebuild, Unseen', exact: true }).click();
  // A bar can be seen and cleared, never acknowledged.
  await expect(page.getByRole('button', { name: /^(Seen|Acknowledge)$/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Back to Progress' }).click();
  await expect(page.locator('.pbar-new')).toHaveCount(1);
  expect((await writes(page)).single).toBe(1);
  await page.getByRole('navigation', { name: 'Progress controls' }).getByRole('button', { name: 'Mark all seen' }).click();
  await expect(page.locator('.pbar-new')).toHaveCount(0);
  await expect(summary(page)).toHaveAccessibleName('Open Progress, 0 unseen');
  await expect(page.locator('.pbar-new')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Index rebuild', exact: true })).toBeVisible();
  await fake(page, 'revise', { title: 'Index rebuild', message: { progress: progress(55, [20, 60, 40, 55]) } });
  await expect(summary(page)).toHaveAccessibleName('Open Progress, 1 unseen');
});

test("segments are drawn from each update's reported percent: backwards compresses, never trims", async ({ page }) => {
  await setup(page);
  await summary(page).click();
  const card = page.locator('.pbar-card').filter({ has: page.getByRole('button', { name: /^Index rebuild(, Unseen)?$/ }) });
  // 20, 60, then back to 40: the 20 and 40 segments shrink by 40/60, the third is zero-width.
  const widths = await card.locator('.pbar-seg').evaluateAll((els) => els.map((e) => parseFloat((e as HTMLElement).style.width)));
  expect(widths).toHaveLength(3);
  expect(widths[0]).toBeCloseTo(20 * 40 / 60, 3);
  expect(widths[1]).toBeCloseTo(40 * 40 / 60, 3);
  expect(widths[2]).toBe(0);
});

test("the Server's due time drives the fade", async ({ page }) => {
  await setup(page);
  const now = Date.now();
  // Updated 9 hours ago, due in 1 hour: 90% of the span gone, so 40% colour left.
  await fake(page, 'progress-times', { title: 'Index rebuild', updated_at_ms: now - 9 * 3_600_000, due_at_ms: now + 3_600_000 });
  await summary(page).click();
  const bar = page.locator('.pbar-card').filter({ has: page.getByRole('button', { name: /^Index rebuild(, Unseen)?$/ }) }).getByRole('progressbar');
  await expect.poll(async () => Number(await bar.getAttribute('data-saturation'))).toBeCloseTo(0.4, 1);
});

test('blocked Progress shows a red outline and reason alongside the existing due-time fade', async ({ page }) => {
  const now = Date.now();
  const hour = 3_600_000;
  const reason = 'Waiting for the search cluster';
  await page.clock.setFixedTime(now);
  await setup(page);
  const updates = progress(40, [20, 60, 40]);
  await fake(page, 'revise', { title: 'Index rebuild', message: { progress: { ...updates, blocked: reason } } });
  await fake(page, 'progress-times', { title: 'Index rebuild', updated_at_ms: now - 9 * hour, due_at_ms: now + hour });
  await fake(page, 'progress-times', { title: 'Backfill', updated_at_ms: now - 10 * hour });
  const reasonText = `Blocked: ${reason}`;
  const coral = await page.locator('body').evaluate((body) =>
    getComputedStyle(body).getPropertyValue('--coral').trim());
  const blockedOutline = async (container: ReturnType<Page['locator']>) => {
    await expect(container.getByText(reasonText, { exact: true })).toBeVisible();
    const outline = container.locator('.pbar-blocked');
    await expect(outline).toBeVisible();
    await expect(outline).toHaveCSS('outline-style', 'solid');
    expect(await outline.evaluate((element, color) => {
      const canvas = document.createElement('canvas').getContext('2d')!;
      canvas.fillStyle = getComputedStyle(element).outlineColor;
      const outlineColor = canvas.fillStyle;
      canvas.fillStyle = color;
      return outlineColor === canvas.fillStyle;
    }, coral)).toBe(true);
    await expect(outline.getByRole('progressbar')).toHaveAttribute('data-saturation', '0.40');
  };

  const digest = summary(page);
  await blockedOutline(digest);
  await digest.click();
  const pageRegion = page.getByRole('main', { name: 'Progress' });
  const blocked = pageRegion.getByRole('button', { name: /^Index rebuild(, Unseen)?$/ });
  await blockedOutline(blocked);
  const ordinary = pageRegion.getByRole('button', { name: /^Backfill(, Unseen)?$/ });
  await expect(ordinary.getByRole('progressbar')).toBeVisible();
  await expect(ordinary.locator('.pbar-blocked, .pbar-blocked-reason')).toHaveCount(0);
  await blocked.click();
  const detail = page.locator('.progress-detail');
  await blockedOutline(detail);
  await expect(detail.locator('.pbar-seg')).toHaveCount(3);
  await page.screenshot({ path: 'test-results/screens/progress-blocked.png' });
  await fake(page, 'revise', { title: 'Index rebuild', message: { progress: updates } });
  await expect(detail.locator('.pbar-blocked, .pbar-blocked-reason')).toHaveCount(0);
  await expect(detail.locator('.pbar-seg')).toHaveCount(3);
  await page.getByRole('button', { name: 'Back to Progress' }).click();
  await ordinary.click();
  await expect(detail.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100');
  await expect(detail.locator('.pbar-blocked, .pbar-blocked-reason')).toHaveCount(0);
});

test('Progress detail refreshes plan and current step independently of the existing bar', async ({ page }) => {
  await setup(page);
  const list = page.getByRole('main', { name: 'Progress' });
  const detail = page.locator('.progress-detail');
  const plan = detail.getByRole('region', { name: 'Plan' });
  await summary(page).click();
  await list.getByRole('button', { name: /^Backfill(, Unseen)?$/ }).click();
  await expect(detail.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100');
  await expect(plan).toHaveCount(0);
  await page.getByRole('button', { name: 'Back to Progress' }).click();

  const updates = progress(40, [20, 60, 40]);
  const payload = {
    ...updates,
    blocked: 'Waiting for a response',
    segments: updates.segments.map((segment) => ({ ...segment, note: segment.stage })),
  };
  const revise = (next: { steps?: string[]; current_step?: string }) =>
    fake(page, 'revise', { title: 'Index rebuild', message: { progress: { ...payload, plan: next } } });
  const marks = () => plan.getByRole('listitem').evaluateAll((items) => items.map((li) => li.querySelector('.progress-plan-mark')?.classList.contains('progress-plan-mark--done') ? 'done' : 'open'));
  const weights = () => plan.getByRole('listitem').evaluateAll((items) => items.map((li) => getComputedStyle(li).fontWeight));
  const live = (step: string) => plan.getByRole('listitem').filter({ hasText: step });

  // Current step is not one of the steps: nothing is done, the extra line stays.
  await revise({ steps: ['Collect', 'Index'], current_step: 'Verifying access' });
  await list.getByRole('button', { name: /^Index rebuild(, Unseen)?$/ }).click();
  await expect(plan.getByRole('listitem')).toHaveText(['Collect', 'Index', 'Verifying access blocked']);
  expect(await marks()).toEqual(['open', 'open', 'open']);
  expect(await weights()).toEqual(['400', '400', '600']);
  await expect(plan.getByText('Current step')).toHaveCount(0);
  await expect(detail.getByText('Blocked: Waiting for a response')).toBeVisible();
  await expect(detail.locator('.pbar-blocked')).toHaveCSS('outline-style', 'solid');

  await revise({ steps: ['Collect', 'Repair', 'Index'], current_step: 'Verifying access' });
  await expect(plan.getByRole('listitem')).toHaveText(['Collect', 'Repair', 'Index', 'Verifying access blocked']);

  // Current step is in the list: earlier steps are done, it is emphasised, no duplicate line.
  await revise({ steps: ['Collect', 'Repair', 'Index'], current_step: 'Repair' });
  await expect(plan.getByRole('listitem')).toHaveText(['Done: Collect', 'Repair blocked', 'Index']);
  expect(await marks()).toEqual(['done', 'open', 'open']);
  expect(await weights()).toEqual(['400', '600', '400']);
  await expect(live('Collect').locator('.progress-plan-mark')).toHaveAttribute('aria-hidden', 'true');
  await expect(detail.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '40');
  await expect(detail.locator('.progress-detail-note')).toHaveText(['Step 1', 'Step 2', 'Step 3']);
  await expect(detail.getByText('Blocked: Waiting for a response')).toBeVisible();
  await page.screenshot({ path: 'test-results/screens/progress-plan.png' });

  // Changing the current step live moves the marks and the emphasis.
  await revise({ steps: ['Collect', 'Repair', 'Index'], current_step: 'Index' });
  await expect(plan.getByRole('listitem')).toHaveText(['Done: Collect', 'Done: Repair', 'Index blocked']);
  expect(await marks()).toEqual(['done', 'done', 'open']);
  expect(await weights()).toEqual(['400', '400', '600']);

  // No current step: nothing is done.
  await revise({ steps: ['Collect', 'Repair', 'Index'] });
  await expect(plan.getByRole('listitem')).toHaveText(['Collect', 'Repair', 'Index']);
  expect(await marks()).toEqual(['open', 'open', 'open']);

  // Not blocked: no "blocked" marker, same emphasis.
  await fake(page, 'revise', { title: 'Index rebuild', message: { progress: { ...updates, segments: payload.segments, plan: { steps: ['Collect', 'Repair'], current_step: 'Repair' } } } });
  await expect(plan.getByRole('listitem')).toHaveText(['Done: Collect', 'Repair']);

  // Duplicate labels: only the first matching row is current and blocked.
  await revise({ steps: ['Build', 'Test', 'Build'], current_step: 'Build' });
  await expect(plan.getByRole('listitem')).toHaveText(['Build blocked', 'Test', 'Build']);
  expect(await marks()).toEqual(['open', 'open', 'open']);
  expect(await weights()).toEqual(['600', '400', '400']);
  await expect(plan.locator('[aria-current="step"]')).toHaveCount(1);
  await expect(plan.getByRole('listitem').first()).toHaveAttribute('aria-current', 'step');

  // Empty or blank current step: no extra row, no current row.
  await revise({ steps: ['Collect', 'Repair'], current_step: '' });
  await expect(plan.getByRole('listitem')).toHaveText(['Collect', 'Repair']);
  await expect(plan.locator('[aria-current]')).toHaveCount(0);
  await revise({ current_step: '   ' });
  await expect(plan.getByRole('listitem')).toHaveCount(0);

  // Only a current step: it is the one line, with a ring.
  await revise({ current_step: 'Finishing' });
  await expect(plan.getByRole('listitem')).toHaveText(['Finishing blocked']);
  expect(await marks()).toEqual(['open']);
});

test('Progress detail keeps backwards segments and matches their stale colors to update notes', async ({ page }) => {
  const now = Date.now();
  await page.clock.setFixedTime(now);
  await setup(page);
  const updates = progress(40, [20, 60, 40]);
  const notes = ['Indexing started', 'Most records indexed', 'Recount lowered the estimate'];
  await fake(page, 'revise', {
    title: 'Index rebuild',
    message: { progress: { ...updates, segments: updates.segments.map((segment, i) => ({ ...segment, note: notes[i] })) } },
  });
  await fake(page, 'progress-times', { title: 'Index rebuild', updated_at_ms: now - 9 * 3_600_000, due_at_ms: now + 3_600_000 });
  await fake(page, 'reply', { sender_id: 'agent:build', message_id: 'p-1', text: 'Ordinary chat reply' });
  await summary(page).click();

  const openBar = page.getByRole('button', { name: /^Index rebuild(, Unseen)?$/ });
  const listBar = openBar.getByRole('progressbar');
  const segments = (bar: typeof listBar) => bar.locator('.pbar-seg').evaluateAll((elements) =>
    elements.map((e: HTMLElement) => ({ color: getComputedStyle(e).backgroundColor, width: parseFloat(e.style.width) })));
  await expect(listBar).toHaveAttribute('data-saturation', '0.40');
  const listSegments = await segments(listBar);
  const filter = await listBar.evaluate((e) => getComputedStyle(e).filter);
  expect(listSegments.map((s) => s.width)).toEqual([13.3333, 26.6667, 0]);
  await openBar.click();

  const detail = page.locator('.progress-detail');
  const detailBar = detail.getByRole('progressbar');
  await expect(detailBar).toHaveAttribute('aria-valuenow', '40');
  await expect(detailBar).toHaveCSS('filter', filter);
  expect(await segments(detailBar)).toEqual(listSegments);
  await expect(detail.locator('.progress-detail-note')).toHaveText(notes);
  expect(await detail.locator('.progress-detail-marker').evaluateAll((elements) =>
    elements.map((e) => {
      const style = getComputedStyle(e);
      return { color: style.backgroundColor, filter: style.filter };
    }))).toEqual(listSegments.map(({ color }) => ({ color, filter })));

  const reply = page.getByRole('region', { name: 'Chat' }).locator('.turn').filter({ hasText: 'Ordinary chat reply' });
  await expect(reply).toBeVisible();
  await expect(reply.locator('.progress-detail-marker')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/screens/progress-detail-stale.png' });
});

test('Clear completed clears every 100% bar in one request', async ({ page }) => {
  await setup(page);
  await summary(page).click();
  await page.getByRole('button', { name: 'Clear completed' }).click();
  await expect(page.locator('.pbar-card')).toHaveCount(1);
  const { bulk } = await writes(page);
  expect(bulk.map((b) => b.path)).toEqual(['/items/dismiss']);
});

test('a Server without Seen shows no eye, no unseen marks and no Mark all seen', async ({ page }) => {
  await setup(page, { server: { version: false, reminders: false, bulkDismiss: false, viewed: false }, pin: null });
  await expect(viewDots(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Mark all seen' })).toHaveCount(0);
  await expect(summary(page)).toHaveAccessibleName('Open Progress, 2 bars');
});

test('shared (group) items are outside Seen: never drawn unseen, no eye, not in Mark all seen', async ({ page }) => {
  await setup(page);
  await fake(page, 'shared-messages', { on: true });
  await fake(page, 'send', {
    chat: true,
    message: { sender_id: 'agent:team', message_id: 'g-1', title: 'Team lunch vote', message_type: 'request', answer_ui: OK_ACTION },
    shared: { shared_id: 'example-shared-lunch', chat_writable: true, can_answer: true, answer_policy: { kind: 'first' }, answers: [], members: [] },
  });
  await page.goto('/inbox#preview');
  const r = row(page, 'Team lunch vote');
  await expect(r).toBeVisible();
  await expect(r.locator('.unseen-dot')).toHaveCount(0);
  await r.hover();
  await expect(r.getByRole('button', { name: /^Mark seen:/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Mark all seen', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Mark all seen', exact: true })).toBeDisabled();
  const { bulk } = await writes(page);
  expect(bulk[0].items.map((i) => i.item_id).some((id) => id.startsWith('shared_'))).toBe(false);
});

test('rows a bulk write reports retryable are sent again unchanged', async ({ page }) => {
  await setup(page);
  const bodies: unknown[] = [];
  await page.route('**/v2/items/seen', async (route) => {
    const body = route.request().postDataJSON() as { items: { item_id: string; request_revision: number }[] };
    bodies.push(body);
    if (bodies.length === 1) {
      return route.fulfill({ json: { results: body.items.map((r, i) => ({ ...r, outcome: i === 0 ? 'retryable' : 'seen' })) } });
    }
    await route.continue();
  });
  await page.getByRole('button', { name: 'Mark all seen', exact: true }).click();
  await expect.poll(() => bodies.length).toBe(2);
  const [first, second] = bodies as { items: unknown[] }[];
  expect(second.items).toEqual([first.items[0]]);
});

test('a Clear completed the Server could not confirm says so', async ({ page }) => {
  await setup(page);
  await page.route('**/v2/items/dismiss', (route) => route.fulfill({ status: 400, json: { error: 'invalid_field', retryable: false } }));
  await summary(page).click();
  await page.getByRole('button', { name: 'Clear completed' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Could not clear every completed bar.' })).toBeVisible();
});

test('without Seen on the Server, the FYI list keeps its bulk action, as Acknowledge all', async ({ page }) => {
  await setup(page, { server: { version: false, reminders: false, bulkDismiss: false }, pin: null });
  await page.getByRole('button', { name: /^Open FYIs/ }).click();
  await page.getByRole('button', { name: 'Acknowledge all' }).click();
  await expect(page.locator('.fyi-entries .fyi-item')).toHaveCount(0);
});

test('a versioned Server with Seen disabled still accepts Acknowledge at /acknowledge', async ({ page }) => {
  await setup(page, { server: { version: true, reminders: false, bulkDismiss: false, viewed: false } });
  await fake(page, 'send', { message: { sender_id: 'agent:news', message_id: 'fyi-no-answer', title: 'Office hours', message_type: 'fyi' } });
  await expect(viewDots(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Mark all seen' })).toHaveCount(0);
  await page.getByRole('button', { name: /^Open FYIs/ }).click();
  const response = page.waitForResponse((r) => r.request().method() === 'POST' && /\/v2\/items\/[^/]+\/acknowledge$/.test(r.url()));
  await page.getByRole('button', { name: 'Acknowledge: Office hours' }).click();
  expect((await response).ok()).toBe(true);
});

test('a build pinned before 2026-12-12 gets today\'s shapes from a versioned Server: no Seen, and Acknowledge is /seen', async ({ page }) => {
  await setup(page, { pin: '2026-12-09' });
  await expect(viewDots(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Mark all seen' })).toHaveCount(0);
  const me = await (await page.request.get('/v2/me', { headers: { 'harklight-api-version': '2026-12-09' } })).json();
  expect(me.api).toEqual({ version: '2026-12-09', oldest: '2026-12-09', newest: '2026-12-12' });
  await page.getByRole('button', { name: /^Open FYIs/ }).click();
  await page.getByRole('button', { name: 'Acknowledge all' }).click();
  await expect(page.locator('.fyi-entries .fyi-item')).toHaveCount(0);
  const inbox = await (await page.request.get('/v2/inbox', { headers: { 'harklight-api-version': '2026-12-09' } })).json();
  const item = inbox.items.find((i: { message: { title: string } }) => i.message.title === 'Weekly note');
  expect(item.acknowledged).toBeUndefined();
  expect(item.terminal?.answer?.kind ?? (item.seen ? 'seen' : null)).toBe('seen');
});
