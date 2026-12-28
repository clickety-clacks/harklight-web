import { expect, test, type Page } from '@playwright/test';

// The Progress detail widget on a Progress item's own page: one bar on a
// 0–100% scale, the selected report's note under its handle, and a quiet plan.
// The data sets retain the v3 report and step-snapshot contract.

test.use({ timezoneId: 'America/Los_Angeles', locale: 'en-US' });

const fake = (page: Page, what: string, data: unknown = {}) => page.request.post(`/__fake/${what}`, { data });
const SEEN_ACTION = { schema: 'attention-client.actions/1', actions: [{ id: 'seen', label: 'Seen', kind: 'value', value: 'seen' }] };

/** [percent, step index or null, ISO time, stage, note] */
type Visit = [number, number | null, string, string, string | null];
interface Case {
  title: string;
  steps: string[];
  done?: string[];
  current: number | null;
  blocked?: string;
  due?: string;
  visits: Visit[];
}

const t = (s: string) => new Date(`2026-${s}-08:00`).toISOString();
const SURF_STEPS = ['Spec & contract', 'Core build (B–G)', 'Integration & review', 'Release & packaging', 'Fleet soak'];
const FAULT: Visit[] = [
  [96, 3, t('12-20T19:44:00'), 'Soak found one fault', 'The 24-hour soak did not pass: on one test machine the screen went black until the mouse moved. Everything else passed. We are finding the cause.'],
  [96, 3, t('12-21T01:44:00'), 'Black screen — lab reproduced', 'Lab test reproduced the black screen as the test machine’s one-hour screensaver, not the app. Live confirmation is waiting on your go-ahead.'],
  [96, 3, t('12-22T01:44:00'), 'Black screen — awaiting live check', 'Still waiting on your go-ahead before running the live confirmation and the screensaver fix.'],
  [96, 3, t('12-24T01:45:00'), 'Black screen — awaiting live check', 'Still waiting on your go-ahead before running the live confirmation and the screensaver fix. Meanwhile, v0.3.7 published with the restored font size, scaling and browser controls, which were the last open items from the review of the release candidate.'],
];

const CASES: Record<string, Case> = {
  blocked: {
    title: 'Surf Ace: full redesign buildout', steps: SURF_STEPS, current: 3, blocked: 'Waiting on the live-check go-ahead',
    visits: [
      [10, 0, t('12-14T09:20:00'), 'Spec & contract agreed', 'The redesign covers the browser controls, display scaling and recovery after idle. The acceptance checklist is ready.'],
      [68, 1, t('12-16T16:08:00'), 'Core build complete', 'The new browser shell, controls and scaling settings are in place. The next check puts the pieces together.'],
      [71, 2, t('12-17T09:17:00'), 'Browser controls connected', 'Navigation and reload now work from both the touch controls and keyboard.'],
      [74, 2, t('12-17T15:42:00'), 'Display checks passed', 'The shell fits the small display. A separate check is still open for text size after restart.'],
      [88, 2, t('12-18T17:35:00'), 'Integration review complete', 'The review found a startup issue with the last open page. The fix passed a clean restart.'],
      [90, 3, t('12-19T09:08:00'), 'Package built', 'A release package is ready for an install test.'],
      [92, 3, t('12-19T11:06:00'), 'Installation verified', 'The installer upgraded the test machines and preserved browser settings.'],
      [97, 3, t('12-19T16:10:00'), 'Ready for a 24-hour check', 'The release candidate is installed. We will check that each screen stays visible overnight.'],
      [98, 3, t('12-19T19:44:00'), '24h soak running', 'The screens are running unattended. We will check them after a full day.'],
      ...FAULT,
    ],
  },
  active: {
    title: 'Harklight: search across conversations', current: 2, due: '12-25T10:30:00',
    steps: ['Define the scope', 'Index messages', 'Match & rank results', 'Connect the search field', 'Test on devices'],
    visits: [
      [8, 0, t('12-25T07:15:00'), 'Search scope agreed', 'Search includes the message, replies and sender. Archived threads stay searchable.'],
      [15, 1, t('12-25T07:32:00'), 'First pass through the inbox', 'Titles and replies are indexed. The remaining pass covers archived threads.'],
      [30, 1, t('12-25T08:12:00'), 'Index built', 'All 1,240 conversations are searchable, including replies and archived messages.'],
      [36, 2, t('12-25T08:31:00'), 'Exact matches working', 'Full title matches now appear first. Shorter phrases are next.'],
      [45, 2, t('12-25T09:02:00'), 'Ranking partial matches', 'Exact titles now come first. I’m checking how well a few words from a reply bring back the right conversation.'],
    ],
  },
  complete: {
    title: 'Harklight: larger text in Chat', current: null,
    steps: ['Review type sizes', 'Reflow messages', 'Check accessibility', 'Publish the update'],
    done: ['Review type sizes', 'Reflow messages', 'Check accessibility', 'Publish the update'],
    visits: [
      [15, 0, t('12-21T10:05:00'), 'Type sizes checked', 'Long sender names and the reply field were the first places to clip.'],
      [38, 1, t('12-21T14:35:00'), 'Sender names wrap', 'Long names now wrap above the time at the largest text sizes.'],
      [60, 1, t('12-22T09:25:00'), 'Reply field grows', 'The reply field expands as you type. The message above stays in view.'],
      [78, 2, t('12-22T12:10:00'), 'Screen reader checks passed', 'VoiceOver reads the sender, time and message in order.'],
      [91, 2, t('12-22T15:20:00'), 'Layout verified', 'The largest accessibility sizes fit on both phone and tablet.'],
      [100, 3, t('12-23T09:30:00'), 'Update published', 'Chat now follows your text size. Sender names, replies and the send button all fit at the largest setting.'],
    ],
  },
  noplan: {
    title: 'Surf Ace: copy display profiles', steps: [], current: null, due: '12-25T11:15:00',
    visits: [
      [12, null, t('12-25T08:35:00'), 'Profiles found', 'Found 50 saved display profiles.'],
      [62, null, t('12-25T09:05:00'), 'Copying profiles', '31 of 50 profiles have been copied. The originals are still available.'],
    ],
  },
  one: { title: 'Index the archive', steps: [], current: null, visits: [[35, null, t('12-25T09:15:00'), 'Reading saved conversations', null]] },
  stuck: {
    title: 'Publish the desktop build', steps: [], current: null, blocked: 'Waiting for signing approval',
    visits: [
      [62, null, t('12-24T08:00:00'), 'Submitted for signing', 'The build is in the signing queue.'],
      [62, null, t('12-24T09:00:00'), 'In the queue', 'The build is in the signing queue.'],
      [62, null, t('12-24T10:00:00'), 'In the queue', null],
      [62, null, t('12-24T11:00:00'), 'Signing service timed out', 'The request timed out. I’m checking whether it reached the service.'],
      [62, null, t('12-24T12:00:00'), 'Request received', null],
      [62, null, t('12-24T13:00:00'), 'Awaiting approval', 'The service has the build. No resubmission is needed.'],
      [62, null, t('12-24T14:00:00'), 'Awaiting approval', 'The service has the build. No resubmission is needed.'],
      [62, null, t('12-24T15:00:00'), 'Awaiting approval', null],
    ],
  },
  list: {
    title: 'Move the team library', current: null, steps: ['Collect the files', 'Copy the library', 'Verify the copies', 'Switch over'],
    visits: [
      [12, null, t('12-24T08:04:00'), 'Opened the source library', null],
      [28, null, t('12-24T09:50:00'), 'Found 830 files', 'The archive includes 17 shared folders.'],
      [51, null, t('12-24T10:15:00'), 'Transfer running', null],
      [73, null, t('12-24T11:40:00'), '612 of 830 files transferred', null],
    ],
  },
};
// Twenty real reports, each stamped with the step current when it arrived.
CASES.real = {
  ...CASES.blocked,
  visits: [
    [10, 0, t('12-14T12:20:00'), 'Spec & contract', null],
    [70, 2, t('12-14T15:21:00'), 'Integration & review', null],
    [73, 2, t('12-14T16:02:00'), 'Integration & review', null],
    [76, 2, t('12-14T18:21:00'), 'Integration & review', null],
    [90, 3, t('12-14T20:10:00'), 'Release & packaging', null],
    [92, 3, t('12-15T09:47:00'), 'Release & packaging', null],
    [92, 3, t('12-16T09:25:00'), 'Release & packaging', null],
    [92, 3, t('12-17T10:55:00'), 'Release & packaging', null],
    [94, 3, t('12-17T13:10:00'), 'Cutting the release', null],
    [98, 3, t('12-17T15:29:00'), 'Live — 24h soak running', null],
    [98, 3, t('12-18T15:29:00'), 'v0.3.1 live, soak still to start', null],
    [96, 3, t('12-18T15:32:00'), 'Soak found a memory leak, fix and re-soak coming', null],
    [96, 3, t('12-19T08:13:00'), 'Pre-soak fixes, 24h soak not started', null],
    [96, 3, t('12-19T14:13:00'), 'Soak setup on v0.3.6', null],
    [97, 3, t('12-19T21:26:00'), '24h soak running', null],
    [98, 3, t('12-20T09:35:00'), '24h soak running', null],
    ...FAULT,
  ],
};

/** The Progress payload an Agent and Server produce for a case. `snapshots` stamps each report with its step. */
function payload(c: Case, snapshots: boolean) {
  let previous = 0;
  const segments = c.visits.map(([p, s, at, stage, note]) => {
    const seg: Record<string, unknown> = { stage, width: Math.max(0, p - previous), reported_percent: p, delta: p - previous, visit_at: at };
    if (note) seg.note = note;
    if (snapshots && s !== null) Object.assign(seg, { step: c.steps[s], plan_revision: 1 });
    previous = p;
    return seg;
  });
  const last = c.visits[c.visits.length - 1];
  return {
    percent: last[0],
    stage: last[3],
    ...(last[4] ? { note: last[4] } : {}),
    updated_at: last[2],
    ...(c.blocked ? { blocked: c.blocked } : {}),
    ...(c.steps.length ? { plan: { steps: c.steps, ...(c.current !== null ? { current_step: c.steps[c.current] } : {}), ...(c.done ? { done_steps: c.done } : {}) } } : {}),
    segments,
  };
}

async function open(page: Page, name: string, { snapshots = false, width = 1400, progress }: { snapshots?: boolean; width?: number; progress?: unknown } = {}) {
  const c = CASES[name];
  await fake(page, 'reset');
  await fake(page, 'progress-seen-flag', { on: true });
  // A Server with the Seen and Progress contract, which sends the next-update due time.
  await fake(page, 'progress-seen', { version: true, reminders: true, bulkDismiss: true, viewed: true });
  await fake(page, 'client-version', { version: '2026-12-12' });
  await fake(page, 'send', { chat: true, message: { sender_id: 'agent:build', message_id: `p-${name}`, title: c.title, message_type: 'fyi', progress: progress ?? payload(c, snapshots), answer_ui: SEEN_ACTION } });
  await fake(page, 'progress-times', { title: c.title, updated_at_ms: Date.parse(c.visits[c.visits.length - 1][2]), ...(c.due ? { due_at_ms: Date.parse(t(c.due)) } : {}) });
  // Half an hour after the latest report, before the bar starts to fade toward its due time.
  await page.clock.setFixedTime(Date.parse(c.visits[c.visits.length - 1][2]) + 30 * 60_000);
  await page.setViewportSize({ width, height: 1000 });
  await page.goto('/inbox#preview');
  await page.getByRole('button', { name: /^Open Progress/ }).click();
  await page.getByRole('button', { name: new RegExp(`^${c.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) }).first().click();
  await expect(page.locator('.pw')).toBeVisible();
}

const widget = (page: Page) => page.locator('.pw');
const slider = (page: Page) => page.getByRole('slider', { name: 'Browse progress updates' });
const note = (page: Page) => page.getByRole('region', { name: 'Selected update' });
const rows = (page: Page) => widget(page).locator('.pw-row');
const marks = (page: Page) => rows(page).evaluateAll((els) => els.map((e) => e.querySelector('.pw-mark svg')?.getAttribute('data-mark')));

test('latest rests on one unboxed note, with a clean bar and quiet plan', async ({ page }) => {
  await open(page, 'blocked');
  await expect(widget(page).locator('.pw-status')).toHaveText(/Blocked\s*Waiting on the live-check go-ahead/);
  await expect(note(page).locator('.pw-headline')).toHaveText('Black screen — awaiting live check');
  await expect(note(page).locator('.pw-when')).toHaveText('Latest · Dec 24, 1:45 AM PST');
  await expect(note(page).getByRole('button', { name: 'Previous update' })).toHaveCount(0);
  await expect(widget(page).locator('.pw-dot, .pw-drop, .pw-stem, .pw-path')).toHaveCount(0);
  await expect(widget(page).locator('.pw-gap')).toHaveCount(0);
  await expect(widget(page).locator('.pw-ticks')).toHaveCSS('opacity', '0');
  await slider(page).focus();
  await expect(widget(page).locator('.pw-ticks')).toHaveCSS('opacity', '1');
  expect(await widget(page).locator('.pw-paint').evaluate(e => e.getBoundingClientRect().height)).toBe(20);
  expect(await slider(page).evaluate(e => e.getBoundingClientRect().height)).toBe(62);
  await expect(note(page)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await note(page).getByRole('button', { name: 'More' }).click();
  await expect(note(page).locator('.pw-copy')).toContainText('review of the release candidate');
  await expect(rows(page).locator('.pw-place')).toHaveText(['', '', '', '', '']);
});

test('keyboard walks every report, including repeats, and returns to the quiet latest', async ({ page }) => {
  await open(page, 'blocked');
  await slider(page).focus();
  await page.keyboard.press('Home');
  await expect(slider(page)).toHaveAttribute('aria-valuenow', '1');
  await expect(note(page).getByRole('button', { name: 'Go to latest update' })).toHaveText('Latest');
  await page.keyboard.press('ArrowRight');
  await expect(note(page).locator('.pw-headline')).toHaveText('Core build complete');
  await page.keyboard.press('End');
  await expect(slider(page)).toHaveAttribute('aria-valuenow', '13');
  await page.keyboard.press('ArrowLeft');
  await expect(slider(page)).toHaveAttribute('aria-valuenow', '12');
  await widget(page).getByRole('button', { name: 'All 13 updates' }).click();
  await expect(widget(page).locator('.pw-entry')).toHaveCount(13);
  await expect(widget(page).locator('.pw-day').first()).toHaveText('Dec 24');
  await expect(widget(page).locator('.pw-entry em')).toHaveText('−2%');
  await page.keyboard.press('Escape');
  await expect(widget(page).locator('.pw-log')).toHaveCount(0);
  await slider(page).focus();
  await page.keyboard.press('Escape');
  await expect(slider(page)).toHaveAttribute('aria-valuenow', '13');
  await expect(note(page).getByRole('button', { name: 'Go to latest update' })).toHaveCount(0);
});

test('scrubbing, drop shortcut and repeated-percentage strip retain report navigation', async ({ page }) => {
  await open(page, 'blocked');
  const box = (await widget(page).locator('.pw-track').boundingBox())!;
  await page.mouse.click(box.x + box.width * .68, box.y + box.height / 2);
  await expect(note(page).locator('.pw-headline')).toHaveText('Core build complete');
  await widget(page).getByRole('button', { name: /^Why did progress drop/ }).click();
  await expect(note(page).locator('.pw-headline')).toHaveText('Soak found one fault');
  // A tap on the solid handle retains the v3 time strip.
  await widget(page).locator('.pw-pin').click({ force: true });
  await expect(note(page).getByRole('group', { name: 'Reports at the same percentage' }).getByRole('button')).toHaveCount(4);
  await page.keyboard.press('Escape');
});

test('a stationary pen tap selects the nearest reported update', async ({ page }) => {
  await open(page, 'active', { snapshots: true });
  const track = (await widget(page).locator('.pw-track').boundingBox())!;
  const pen = await page.context().newCDPSession(page);
  const point = { x: track.x + track.width * .30, y: track.y + track.height / 2, pointerType: 'pen' as const };
  await pen.send('Input.dispatchMouseEvent', { ...point, type: 'mouseMoved' });
  await pen.send('Input.dispatchMouseEvent', { ...point, type: 'mousePressed', button: 'left', buttons: 1, clickCount: 1 });
  await pen.send('Input.dispatchMouseEvent', { ...point, type: 'mouseReleased', button: 'left', buttons: 0, clickCount: 1 });
  await expect(slider(page)).toHaveAttribute('aria-valuenow', '3');
  await expect(note(page).locator('.pw-headline')).toHaveText('Index built');
  await expect(widget(page).locator('.pw-percent')).toHaveText('45%');
  await pen.detach();
});

test('the drop shortcut disappears after a later upward movement', async ({ page }) => {
  await open(page, 'real', { snapshots: true });
  await expect(widget(page).getByRole('button', { name: /^Why did progress drop/ })).toBeVisible();
  await open(page, 'active', { snapshots: true });
  await expect(widget(page).getByRole('button', { name: /^Why did progress drop/ })).toHaveCount(0);
});

test('snapshots add hairline boundaries and step selection; legacy reports do not invent boundaries', async ({ page }) => {
  await open(page, 'active', { snapshots: true });
  await expect(widget(page).locator('.pw-gap')).toHaveCount(2);
  expect(await marks(page)).toEqual(['done', 'done', 'active', 'later', 'later']);
  await expect(rows(page).nth(2)).toHaveAttribute('aria-current', 'step');
  await rows(page).nth(1).click();
  await expect(note(page).locator('.pw-headline')).toHaveText('Index built');
  await expect(rows(page).nth(1)).toHaveAttribute('aria-pressed', 'true');
  await expect(rows(page).nth(1)).toHaveAttribute('aria-expanded', 'true');
  await rows(page).nth(1).click();
  await expect(rows(page).nth(1)).toHaveAttribute('aria-expanded', 'false');
  await open(page, 'blocked');
  await expect(widget(page).locator('.pw-gap')).toHaveCount(0);
  await rows(page).first().click();
  await expect(note(page).locator('.pw-headline')).toHaveText('Black screen — awaiting live check');
  await expect(rows(page).first()).toHaveAttribute('aria-expanded', 'true');
  await rows(page).last().click();
  await expect(note(page).locator('.pw-copy')).toContainText('This step hasn’t started');
});

test('active ring respects Reduced Motion and complete steps keep accessible states', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await open(page, 'active');
  const ring = rows(page).nth(2).locator('.pw-spin');
  await expect.poll(() => ring.evaluate(e => e.getAnimations().length)).toBe(1);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect.poll(() => ring.evaluate(e => e.getAnimations().length)).toBe(0);
  await open(page, 'complete', { snapshots: true });
  expect(await marks(page)).toEqual(['done', 'done', 'done', 'done']);
  await expect(rows(page).first()).toHaveAccessibleName(/Review type sizes, Done/);
  await expect(widget(page).locator('.pw-percent')).toHaveText('100%');
});

test('single and flat data keep their notes without idle navigation chrome', async ({ page }) => {
  await open(page, 'one');
  await expect(note(page).locator('.pw-headline')).toHaveText('Reading saved conversations');
  await expect(note(page).locator('.pw-when')).toHaveText('Updated · Dec 25, 9:15 AM PST');
  await expect(slider(page)).toHaveCount(0);
  await expect(widget(page).locator('.pw-history')).toHaveCount(0);
  await open(page, 'stuck');
  await expect(note(page).locator('.pw-strip')).toHaveCount(0);
  await expect(note(page).locator('.pw-headline')).toHaveText('Awaiting approval');
  await slider(page).focus();
  await page.keyboard.press('Home');
  await expect(slider(page)).toHaveAttribute('aria-valuenow', '1');
  await widget(page).getByRole('button', { name: 'All 8 updates' }).click();
  await expect(widget(page).locator('.pw-entry')).toHaveCount(8);
});

test('unknown percentages and no-report plans retain sparse fallbacks', async ({ page }) => {
  await open(page, 'noplan', { progress: { percent: 50, stage: 'Second', plan: { steps: ['A', 'B'], current_step: 'B' }, segments: [{ width: 30, stage: 'First' }, { width: 0, stage: 'Pause' }, { width: 40, stage: 'Second' }] } });
  await slider(page).focus();
  await page.keyboard.press('Home');
  await expect(note(page).locator('.pw-headline')).toHaveText('First');
  await expect(widget(page)).not.toContainText('21.4');
  await expect(note(page).locator('.pw-when')).toHaveCount(0);
  await open(page, 'one', { progress: { stage: 'Queued', plan: { steps: ['A', 'B'] }, segments: [] } });
  await expect(widget(page).locator('.pw-percent')).toHaveText('—');
  await expect(widget(page).locator('.pw-static-plan li')).toHaveText(['A', 'B']);
  await expect(widget(page).locator('.pw-due')).toHaveText(/^Next update by /);
});

test('the header has one title and sender, and the footer keeps the ID clear of Chat', async ({ page }) => {
  await open(page, 'active', { width: 390 });
  await expect(page.locator('.detail .msg-title')).toHaveText(CASES.active.title);
  await expect(widget(page).locator('.pw-eyebrow')).toHaveCount(1);
  await expect(widget(page).locator('.pw-foot').getByRole('button', { name: 'Copy message ID' })).toBeVisible();
  await expect(widget(page).locator('.pw-due')).toHaveText('Next update by 10:30 AM PST');
  await expect(widget(page)).toHaveCSS('padding-bottom', '88px');
  await expect(page.getByRole('button', { name: /^(Seen|Acknowledge)$/ })).toHaveCount(0);
});

test('one report keeps its note and its blocker reason; only the history controls go', async ({ page }) => {
  await open(page, 'one', {
    progress: {
      percent: 35, stage: 'Uploading', note: 'Wait for operator before proceeding.', blocked: 'Approval required', updated_at: t('12-25T09:15:00'),
      plan: { steps: ['Prepare', 'Upload', 'Check'], current_step: 'Upload' },
      segments: [{ reported_percent: 35, delta: 35, width: 35, stage: 'Uploading', note: 'Wait for operator before proceeding.', visit_at: t('12-25T09:15:00') }],
    },
  });
  await expect(widget(page).locator('.pw-status')).toHaveText(/Blocked\s*Approval required/);
  await expect(note(page).locator('.pw-headline')).toHaveText('Uploading');
  await expect(note(page).locator('.pw-copy')).toHaveText('Wait for operator before proceeding.');
  await expect(slider(page)).toHaveCount(0);
  await expect(note(page).getByRole('button', { name: /update/ })).toHaveCount(0);
  await expect(widget(page).getByRole('button', { name: /updates$/ })).toHaveCount(0);
  // A step with no report explains itself.
  await rows(page).nth(2).click();
  await expect(note(page).locator('.pw-headline')).toHaveText('Check');
  await expect(note(page).locator('.pw-copy')).toHaveText(/This step hasn’t started/);
});

test('a snapshot naming the off-list current step stays unassigned', async ({ page }) => {
  await open(page, 'noplan', {
    progress: {
      percent: 50, stage: 'Second', plan: { steps: ['New label'], current_step: 'Old label' },
      segments: [
        { reported_percent: 20, delta: 20, width: 20, stage: 'First', step: 'Old label', plan_revision: 1, visit_at: '2026-12-24T09:00:00Z' },
        { reported_percent: 50, delta: 30, width: 30, stage: 'Second', step: 'Old label', plan_revision: 1, visit_at: '2026-12-24T10:00:00Z' },
      ],
    },
  });
  await expect(rows(page)).toHaveText([/New label/, /Old label/]);
  await expect(widget(page).locator('.pw-row[aria-pressed="true"]')).toHaveCount(0);
  await expect(rows(page).nth(1).locator('.pw-point')).toHaveCount(0);
  await rows(page).nth(1).click();
  await expect(note(page).locator('.pw-headline')).toHaveText('Old label');
  await expect(slider(page)).toHaveAttribute('aria-valuenow', '2');
  await expect(widget(page).locator('.pw-pin')).toHaveCount(0);
});

test('with no reports yet, the plan and the deadline still show', async ({ page }) => {
  await open(page, 'one', { progress: { stage: 'Queued', plan: { steps: ['A', 'B'] }, segments: [] } });
  await expect(widget(page).locator('.pw-percent')).toHaveText('—');
  await expect(widget(page).locator('.pw-static-plan li')).toHaveText(['A', 'B']);
  await expect(widget(page).locator('.pw-static-plan')).toContainText('Current step not reported');
  await expect(widget(page).locator('.pw-due')).toHaveText(/^Next update by /);
  // With a current step, each step shows its state.
  await open(page, 'one', { progress: { stage: 'Queued', plan: { steps: ['A', 'B', 'C'], current_step: 'B' }, segments: [] } });
  await expect(widget(page).locator('.pw-status')).toHaveText(/In progress\s*B/);
  expect(await widget(page).locator('.pw-static-steps li').evaluateAll((els) => els.map((e) => e.querySelector('svg')?.getAttribute('data-mark')))).toEqual(['done', 'active', 'later']);
  await expect(widget(page).locator('.pw-static-steps li[aria-current="step"]')).toHaveText(/^B/);
});

test('a list with no current step stays an ordered list; reports take the full width', async ({ page }) => {
  await open(page, 'list');
  await expect(widget(page).locator('.pw-row')).toHaveCount(0);
  await expect(widget(page).locator('.pw-static-plan')).toContainText('Plan · Current step not reported');
  await expect(widget(page).locator('.pw-static-plan li')).toHaveText(['Collect the files', 'Copy the library', 'Verify the copies', 'Switch over']);
  await expect(widget(page).locator('.pw-status')).toHaveText('In progress');
  await expect(widget(page).locator('.pw-history')).toBeVisible();
});

test('a report whose step matches no plan step, or lacks plan_revision, links only when the label matches', async ({ page }) => {
  const base = payload(CASES.real, true) as { segments: Record<string, unknown>[]; plan: unknown };
  const segments = base.segments.map((s) => ({ ...s }));
  // A renamed step: the label is in no plan step, so the report stays unplaced.
  Object.assign(segments[2], { step: 'Integration (renamed)' });
  // A step without plan_revision still links by its label.
  delete segments[0].plan_revision;
  // A segment with neither field is simply unlinked.
  delete segments[1].step;
  delete segments[1].plan_revision;
  await open(page, 'real', { progress: { ...base, segments } });
  // Step 0 keeps its report (no plan_revision needed); step 2 lost the unlinked and renamed ones, leaving only the 76% report.
  await expect(rows(page).nth(0)).toHaveAccessibleName(/Spec & contract, Done, Reported at 10%/);
  // Tapping a step shows its latest linked report; the unplaced report is still reachable by the keyboard.
  await rows(page).nth(2).click();
  await expect(note(page).locator('.pw-headline')).toHaveText('Integration & review');
  await expect(note(page).locator('.pw-when')).toContainText('76% · +3%');
  await slider(page).focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(note(page).locator('.pw-headline')).toHaveText('Integration & review');
  await expect(slider(page)).toHaveAttribute('aria-valuenow', '3');
});

test('a long stage without a note expands and collapses at phone width', async ({ page }) => {
  const stage = 'All implementation asks are verified and staged. The remaining release preparation includes checking the complete device installation, reviewing the layout with the largest text sizes, and confirming that every interaction is ready for the next build.';
  await open(page, 'one', { width: 390, progress: { percent: 35, stage, segments: [{ width: 35, reported_percent: 35, stage, visit_at: t('12-25T09:15:00') }] } });
  const heading = note(page).locator('.pw-headline');
  await expect(note(page).locator('.pw-copy')).toHaveCount(0);
  await expect(note(page).getByRole('button', { name: 'More', exact: true })).toBeVisible();
  expect(await heading.evaluate(e => e.scrollHeight > e.clientHeight + 1)).toBe(true);
  await note(page).getByRole('button', { name: 'More', exact: true }).click();
  await expect(heading).not.toHaveClass(/clamp/);
  expect(await heading.evaluate(e => e.scrollHeight <= e.clientHeight + 1)).toBe(true);
  await page.locator('.detail-body').screenshot({ path: 'test-results/screens/progress-long-stage-expanded-phone.png' });
  await note(page).getByRole('button', { name: 'Less', exact: true }).click();
  await expect(heading).toHaveClass(/clamp/);
});

test('an unlinked finished row only expands its label, preserving the report and scroll position', async ({ page }) => {
  const label = 'Review the full installation workflow, window layout, accessibility sizes, device interactions and the release checklist';
  const c = { ...CASES.active, steps: [label, 'Current step'], current: 1 };
  await open(page, 'active', { width: 390, progress: payload(c, false) });
  const row = rows(page).first();
  const scroll = page.locator('.detail-scroll');
  const top = await scroll.evaluate(e => e.scrollTop);
  const head = await note(page).locator('.pw-headline').textContent();
  await row.click();
  await expect(row).toHaveAttribute('aria-expanded', 'true');
  await expect(row).toHaveAttribute('aria-pressed', 'false');
  await expect(row).toHaveCSS('font-weight', '400');
  await expect(row.locator('.pw-label')).not.toHaveClass(/clamp/);
  await expect(note(page).locator('.pw-headline')).toHaveText(head!);
  await expect(note(page).getByRole('button', { name: 'Previous update' })).toHaveCount(0);
  await expect(widget(page).locator('.pw-pin')).toHaveCount(1);
  expect(await scroll.evaluate(e => e.scrollTop)).toBe(top);
  await page.locator('.detail-body').screenshot({ path: 'test-results/screens/progress-unlinked-done-expanded-phone.png' });
  await row.press('Enter');
  await expect(row).toHaveAttribute('aria-expanded', 'false');
  await expect(row.locator('.pw-label')).toHaveClass(/clamp/);
  await expect(note(page).locator('.pw-headline')).toHaveText(head!);
});

test('a finished legacy current step expands without treating its inferred latest position as a step snapshot', async ({ page }) => {
  const c = { ...CASES.active, done: [CASES.active.steps[2]] };
  await open(page, 'active', { progress: payload(c, false) });
  const row = rows(page).nth(2);
  await row.click();
  await expect(row).toHaveAttribute('aria-expanded', 'true');
  await expect(row).toBeFocused();
  await expect(note(page).locator('.pw-headline')).toHaveText('Ranking partial matches');
  await expect(note(page).getByRole('button', { name: 'Previous update' })).toHaveCount(0);
});

test('Enter on the current step keeps keyboard focus on the Plan row', async ({ page }) => {
  await open(page, 'active', { snapshots: true });
  await slider(page).focus();
  await page.keyboard.press('Home');
  const current = rows(page).nth(2);
  await current.focus();
  await current.press('Enter');
  await expect(current).toBeFocused();
  await expect(slider(page)).toHaveAttribute('aria-valuenow', '5');
  await expect(note(page).locator('.pw-headline')).toHaveText('Ranking partial matches');
});

test('Enter on the latest time-strip entry keeps keyboard focus on that entry', async ({ page }) => {
  await open(page, 'blocked');
  await widget(page).locator('.pw-pin').click({ force: true });
  const entry = note(page).getByRole('group', { name: 'Reports at the same percentage' }).getByRole('button').last();
  await entry.focus();
  await entry.press('Enter');
  await expect(entry).toBeFocused();
  await expect(slider(page)).toHaveAttribute('aria-valuenow', '13');
});

test('Latest and Next to the latest update return keyboard focus to the bar', async ({ page }) => {
  await open(page, 'active', { snapshots: true });
  await slider(page).focus();
  await page.keyboard.press('Home');
  const latest = note(page).getByRole('button', { name: 'Go to latest update' });
  await latest.focus();
  await latest.press('Enter');
  await expect(slider(page)).toBeFocused();
  await expect(slider(page)).toHaveAttribute('aria-valuenow', '5');
  await page.keyboard.press('ArrowLeft');
  const next = note(page).getByRole('button', { name: 'Next update' });
  await next.focus();
  await next.press('Enter');
  await expect(slider(page)).toBeFocused();
  await expect(slider(page)).toHaveAttribute('aria-valuenow', '5');
  await expect(latest).toHaveCount(0);
});

test('browsing dims current progress, colors the selected span by state and marks its tick', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page, 'active', { snapshots: true });
  await slider(page).focus();
  await page.keyboard.press('ArrowLeft');
  const current = widget(page).locator('.pw-span.cur');
  const selected = widget(page).locator('.pw-span:not(.cur)');
  await expect(current).toHaveCSS('opacity', '0.32');
  await expect(selected).toHaveCSS('opacity', '1');
  const stateColor = await rows(page).locator('[data-mark="active"]').evaluate(e => getComputedStyle(e).color);
  await expect(selected).toHaveCSS('background-color', stateColor);
  await expect(widget(page).locator('.pw-tick.on')).toHaveCount(1);
  await expect(widget(page).locator('.pw-tick.on')).toHaveAttribute('style', /36%/);
  await page.locator('.detail-body').screenshot({ path: 'test-results/screens/progress-browsing-current-span.png' });
  await rows(page).first().click();
  const doneColor = await rows(page).first().locator('.pw-mark').evaluate(e => getComputedStyle(e).color);
  await expect(selected).toHaveCSS('background-color', doneColor);
  await slider(page).focus();
  await page.keyboard.press('End');
  await expect(widget(page).locator('.pw-tick.on')).toHaveCount(0);
  await expect(current).toHaveCSS('opacity', '1');
  await expect(selected).toHaveCount(0);
});

test('reading order: sender above the title, percentage beside it, one Blocked sentence, ID and due time last', async ({ page }) => {
  await open(page, 'blocked');
  const box = (sel: string) => widget(page).locator(sel).first().boundingBox().then((b) => b!);
  const [eyebrow, title, percent, status, foot] = await Promise.all(['.pw-eyebrow', '.pw-titleline h1', '.pw-percent', '.pw-status', '.pw-foot'].map(box));
  expect(eyebrow.y + eyebrow.height).toBeLessThanOrEqual(title.y + 1);
  expect(percent.x).toBeGreaterThanOrEqual(title.x + title.width - 1);
  expect(Math.abs(percent.y - title.y)).toBeLessThan(title.height);
  expect(status.y).toBeGreaterThan(title.y + title.height - 1);
  await expect(widget(page).locator('.pw-status')).toHaveText(/^Blocked\s*Waiting on the live-check go-ahead$/);
  // The ID and the next-update time sit at the bottom, below the plan.
  const plan = (await widget(page).locator('.pw-plan').boundingBox())!;
  expect(foot.y).toBeGreaterThanOrEqual(plan.y + plan.height - 1);
  await open(page, 'active');
  await expect(widget(page).locator('.pw-foot .pw-due')).toBeVisible();
  const last = await page.evaluate(() => Array.from(document.querySelector('.pw')!.children).filter((c) => !c.classList.contains('pw-sr')).pop()!.className);
  expect(last).toBe('pw-foot');
});

test('at rest the note holds the latest stage, its time and the update count, with no stepper', async ({ page }) => {
  await open(page, 'blocked');
  await expect(note(page).locator('.pw-headline')).toHaveText('Black screen — awaiting live check');
  await expect(note(page).locator('.pw-when')).toContainText('Dec 24, 1:45 AM PST');
  await expect(note(page).locator('.pw-history')).toHaveText('13 updates');
  await expect(note(page).getByRole('button', { name: 'Previous update' })).toHaveCount(0);
  await expect(note(page).getByRole('button', { name: 'Next update' })).toHaveCount(0);
  await expect(note(page).getByRole('button', { name: 'Go to latest update' })).toHaveCount(0);
  // Leaving the latest update brings the stepper, Latest and a position count.
  await slider(page).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(note(page).getByRole('button', { name: 'Previous update' })).toBeVisible();
  await expect(note(page).getByRole('button', { name: 'Next update' })).toBeVisible();
  await expect(note(page).getByRole('button', { name: 'Go to latest update' })).toHaveText('Latest');
  await expect(note(page).locator('.pw-history')).toHaveText('12 of 13');
});

test('the tick row appears on hover and focus only, with a taller tick where updates repeat', async ({ page }) => {
  await open(page, 'blocked');
  const ticks = widget(page).locator('.pw-ticks');
  await expect(ticks).toHaveCSS('opacity', '0');
  await widget(page).locator('.pw-slider').hover();
  await expect(ticks).toHaveCSS('opacity', '1');
  await page.mouse.move(0, 0);
  await expect(ticks).toHaveCSS('opacity', '0');
  const heights = await ticks.locator('.pw-tick').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
  expect(heights.length).toBeLessThan(13);
  expect(Math.max(...heights)).toBeGreaterThan(Math.min(...heights));
  await open(page, 'list');
  const distinct = await widget(page).locator('.pw-tick').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
  expect(new Set(distinct).size).toBe(1);
});

test('the update list groups by day and marks each drop in the drop colour', async ({ page }) => {
  await open(page, 'real', { snapshots: true });
  await widget(page).getByRole('button', { name: /^All 20 updates/ }).click();
  const days = await widget(page).locator('.pw-day').allTextContents();
  expect(days.length).toBeGreaterThan(3);
  expect(new Set(days).size).toBe(days.length);
  expect(days[0]).toBe('Dec 24');
  const drops = widget(page).locator('.pw-entry em');
  await expect(drops).toHaveText(['−2%', '−2%']);
  const coral = await page.evaluate(() => { const e = document.createElement('i'); e.style.color = 'var(--coral)'; document.body.append(e); const c = getComputedStyle(e).color; e.remove(); return c; });
  await expect(drops.first()).toHaveCSS('color', coral);
  await expect(widget(page).locator('.pw-entry:not(:has(em)) b').first()).not.toHaveCSS('color', coral);
});

test('finished steps clamp to one line and expand on tap; only the current step is full weight', async ({ page }) => {
  await open(page, 'active', { snapshots: true });
  expect(await marks(page)).toEqual(['done', 'done', 'active', 'later', 'later']);
  const weight = (i: number) => rows(page).nth(i).evaluate((e) => getComputedStyle(e).fontWeight);
  expect(await weight(2)).toBe('600');
  for (const i of [0, 1, 3, 4]) expect(await weight(i)).toBe('400');
  await expect(rows(page).first().locator('.pw-label')).toHaveClass(/pw-label--clamp/);
  await rows(page).first().click();
  await expect(rows(page).first().locator('.pw-label')).not.toHaveClass(/pw-label--clamp/);
  await rows(page).first().click();
  await expect(rows(page).first().locator('.pw-label')).toHaveClass(/pw-label--clamp/);
  await expect(widget(page).locator('.pw-count')).toHaveText('Plan 2 of 5');
});

// Screenshots of every data set: Light and Dusk, phone and wide.
for (const scheme of ['light', 'dark'] as const) {
  for (const [label, width] of [['phone', 390], ['wide', 1400]] as const) {
    test(`screenshots: ${scheme === 'dark' ? 'dusk' : 'light'} ${label}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      for (const name of ['real', 'one', 'stuck', 'list', 'blocked', 'active', 'complete', 'noplan']) {
        await open(page, name, { width, snapshots: name === 'real' });
        await page.locator('.detail-body').screenshot({ path: `test-results/screens/progress-widget-${name}-${scheme === 'dark' ? 'dusk' : 'light'}-${label}.png`, animations: 'disabled' });
      }
      await open(page, 'blocked', { width, snapshots: true });
      await page.locator('.detail-body').screenshot({ path: `test-results/screens/progress-widget-blocked-snapshots-${scheme === 'dark' ? 'dusk' : 'light'}-${label}.png`, animations: 'disabled' });
    });
  }
}


test('concurrent active steps spin independently and preserve report navigation and fallbacks', async ({ page }) => {
  const steps = ['Prepare', 'Build', 'Review', 'Publish'];
  const progress = {
    percent: 60, stage: 'Review underway',
    // The Server makes the first active label the report snapshot's current_step.
    plan: { steps, current_step: 'Review', current_steps: ['Review', 'Build'], done_steps: ['Prepare'] },
    segments: [
      { reported_percent: 30, width: 30, step: 'Build', plan_revision: 1, stage: 'Build underway' },
      { reported_percent: 60, width: 30, step: 'Review', plan_revision: 2, stage: 'Review underway' },
    ],
  };
  await open(page, 'one', { progress });
  expect(await marks(page)).toEqual(['done', 'active', 'active', 'later']);
  await expect(rows(page).locator('.pw-spin')).toHaveCount(2);
  await expect(rows(page).filter({ has: page.locator('[data-mark="active"]') })).toHaveCount(2);
  await rows(page).nth(1).click();
  await expect(note(page).locator('.pw-headline')).toHaveText('Build underway');
  await rows(page).nth(2).click();
  await expect(note(page).locator('.pw-headline')).toHaveText('Review underway');
  await slider(page).focus();
  await page.keyboard.press('Home');
  await expect(note(page).locator('.pw-headline')).toHaveText('Build underway');
  await page.keyboard.press('End');
  await expect(note(page).locator('.pw-headline')).toHaveText('Review underway');

  // Explicit completion wins over activity; a blocker pauses every unfinished active step.
  await open(page, 'one', { progress: { ...progress, blocked: 'Waiting for input' } });
  expect(await marks(page)).toEqual(['done', 'blocked', 'blocked', 'later']);
  await expect(rows(page).locator('.pw-spin')).toHaveCount(0);
  await open(page, 'one', { progress: { ...progress, plan: { ...progress.plan, done_steps: ['Prepare', 'Build'] } } });
  expect(await marks(page)).toEqual(['done', 'done', 'active', 'later']);

  // Omitted done_steps uses the first active step in plan order, not array order.
  await open(page, 'one', { progress: { ...progress, plan: { steps, current_step: 'Review', current_steps: ['Review', 'Build'] } } });
  expect(await marks(page)).toEqual(['done', 'active', 'active', 'later']);
  // Older plans still use current_step; a present empty array overrides it.
  await open(page, 'one', { progress: { ...progress, plan: { steps, current_step: 'Review' } } });
  expect(await marks(page)).toEqual(['done', 'done', 'active', 'later']);
  await open(page, 'one', { progress: { ...progress, plan: { steps, current_step: 'Review', current_steps: [] } } });
  expect(await marks(page)).toEqual(['later', 'later', 'later', 'later']);

  // Each off-list current label gets a display row, without taking snapshots.
  await open(page, 'one', { progress: { ...progress, plan: { steps, current_step: 'Legacy', current_steps: ['Extra build', 'Extra review'] } } });
  expect(await marks(page)).toEqual(['later', 'later', 'later', 'later', 'active', 'active']);
  await expect(rows(page).locator('.pw-label')).toHaveText([...steps, 'Extra build', 'Extra review']);
  await rows(page).last().click();
  await expect(note(page)).toContainText('updates weren’t linked to the plan');

  // Activity alone also works before any report exists, with no current_step.
  await open(page, 'one', { progress: { stage: 'Working', plan: { steps, current_steps: ['Build', 'Review'] }, segments: [] } });
  await expect(widget(page).locator('.pw-static-steps .pw-spin')).toHaveCount(2);
  await expect(widget(page).locator('.pw-static-steps li[aria-current="step"]')).toHaveCount(2);
});


test('active labels use the first matching row and omit blank or superseded current labels', async ({ page }) => {
  const progress = { percent: 30, stage: 'Working', segments: [{ width: 30, stage: 'Working' }] };
  await open(page, 'one', { progress: { ...progress, plan: {
    steps: ['Build', 'Test', 'Build', 'Publish'], current_step: 'Superseded',
    current_steps: ['Build', 'Test', '', '  '],
  } } });
  expect(await marks(page)).toEqual(['active', 'active', 'later', 'later']);
  await expect(rows(page)).toHaveCount(4);
  await expect(rows(page).and(page.locator('[aria-current="step"]'))).toHaveCount(2);
  await open(page, 'one', { progress: { ...progress, plan: {
    steps: ['Build', 'Test', 'Build'], current_step: 'Build',
  } } });
  expect(await marks(page)).toEqual(['active', 'later', 'later']);
  await expect(rows(page).and(page.locator('[aria-current="step"]'))).toHaveCount(1);
});
