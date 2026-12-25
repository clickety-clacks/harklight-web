import { expect, test, type Page } from '@playwright/test';

// The Progress detail widget on a Progress item's own page: one bar on a
// 0–100% scale, the selected report's note under its point, and the plan's
// steps on the same scale. The data sets are the approved v3 design's.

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

test('the latest report is selected: its note sits under its point, and no history shows until asked', async ({ page }) => {
  await open(page, 'blocked');
  await expect(widget(page).getByRole('progressbar', { name: 'Current progress' })).toHaveAttribute('aria-valuenow', '96');
  await expect(widget(page).locator('.pw-status')).toHaveText(/Blocked\s*Waiting on the live-check go-ahead/);
  await expect(note(page).locator('.pw-headline')).toHaveText('Black screen — awaiting live check');
  await expect(note(page).locator('.pw-when')).toHaveText(/^Latest update · Dec 24, 1:45 AM PST$/);
  // One note: the history index is closed.
  await expect(widget(page).locator('.pw-log')).toHaveCount(0);
  await expect(widget(page).locator('.pw-headline')).toHaveCount(1);
  // The fill ends at the current value, with the pin there and the drop hatched after it.
  const fill = await widget(page).locator('.pw-fill').evaluate((e) => (e as HTMLElement).style.width);
  expect(fill).toBe('96%');
  await expect(widget(page).locator('.pw-pin')).toHaveAttribute('style', /left: 96%/);
  await expect(widget(page).locator('.pw-drop')).toHaveAttribute('style', /left: 96%; width: 2%/);
  // Long notes are cut at the first sentence with More.
  await expect(note(page).getByRole('button', { name: 'More' })).toBeVisible();
  await note(page).getByRole('button', { name: 'More' }).click();
  await expect(note(page).locator('.pw-copy')).toContainText('review of the release candidate');
  // Bar and touch area sizes.
  expect(await widget(page).locator('.pw-paint').evaluate((e) => e.getBoundingClientRect().height)).toBe(24);
  expect(await slider(page).evaluate((e) => e.getBoundingClientRect().height)).toBe(64);
});

test('the update count opens an index of every report; picking one moves the pin', async ({ page }) => {
  await open(page, 'blocked');
  await widget(page).getByRole('button', { name: 'All 13 updates' }).click();
  const entries = widget(page).locator('.pw-entry');
  await expect(entries).toHaveCount(13);
  await expect(entries.first()).toContainText('Black screen — awaiting live check');
  await expect(entries.nth(3)).toContainText('Soak found one fault−2%');
  await entries.last().click();
  await expect(note(page).locator('.pw-headline')).toHaveText('Spec & contract agreed');
  await expect(note(page).locator('.pw-when')).toHaveText('Update 1 of 13 · Dec 14, 9:20 AM PST');
  await expect(slider(page)).toBeFocused();
  await expect(widget(page).locator('.pw-pin')).toHaveAttribute('style', /left: 10%/);
});

test('the keyboard walks reports in time order; Escape closes the index, then returns to now', async ({ page }) => {
  await open(page, 'blocked');
  await slider(page).focus();
  await page.keyboard.press('Home');
  await expect(slider(page)).toHaveAttribute('aria-valuenow', '1');
  await expect(note(page).locator('.pw-headline')).toHaveText('Spec & contract agreed');
  await page.keyboard.press('ArrowRight');
  await expect(slider(page)).toHaveAttribute('aria-valuetext', /^Update 2 of 13, 68 percent\. Core build complete\./);
  await page.keyboard.press('End');
  await expect(slider(page)).toHaveAttribute('aria-valuenow', '13');
  await page.keyboard.press('ArrowLeft');
  await expect(note(page).locator('.pw-headline')).toHaveText('Black screen — awaiting live check');
  await expect(note(page).locator('.pw-when')).toHaveText(/^Update 12 of 13/);
  await widget(page).getByRole('button', { name: 'All 13 updates' }).click();
  await page.keyboard.press('Escape');
  await expect(widget(page).locator('.pw-log')).toHaveCount(0);
  await expect(note(page).locator('.pw-when')).toHaveText(/^Update 12 of 13/);
  await slider(page).focus();
  await page.keyboard.press('Escape');
  await expect(note(page).locator('.pw-when')).toHaveText(/^Latest update/);
  await expect(slider(page)).toBeFocused();
});

test('scrubbing the bar reads earlier reports, and the drop opens the fault', async ({ page }) => {
  await open(page, 'blocked');
  const box = (await widget(page).locator('.pw-track').boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.68, box.y + box.height / 2);
  await expect(note(page).locator('.pw-headline')).toHaveText('Core build complete');
  await expect(note(page).locator('.pw-stamp')).toHaveText('68% · +58%');
  await expect(note(page).getByRole('button', { name: 'Go to latest update' })).toHaveText('Now');
  await widget(page).getByRole('button', { name: /^Why did progress drop/ }).click();
  await expect(note(page).locator('.pw-headline')).toHaveText('Soak found one fault');
  await expect(note(page).locator('.pw-stamp')).toHaveText('98% → 96% · −2%');
  // Four reports share 96%: from the next one, the time strip reads each.
  await note(page).getByRole('button', { name: 'Next update' }).click();
  await note(page).getByRole('button', { name: '4 at 96%' }).click();
  const strip = note(page).getByRole('group', { name: 'Reports at the same percentage' });
  await expect(strip.getByRole('button')).toHaveCount(4);
  await strip.getByRole('button').nth(1).click();
  await expect(note(page).locator('.pw-headline')).toHaveText('Black screen — lab reproduced');
});

test('without step snapshots only the current step has a position; others show their state', async ({ page }) => {
  await open(page, 'blocked');
  expect(await marks(page)).toEqual(['done', 'done', 'done', 'blocked', 'later']);
  await expect(rows(page).locator('.pw-place')).toHaveText(['Done', 'Done', 'Done', 'Now · 96%', 'Next']);
  await expect(widget(page).locator('[aria-current="step"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(widget(page).locator('.pw-count')).toHaveText('Plan · 3 of 5 done');
  // A step with no linked reports explains itself.
  await rows(page).nth(1).click();
  await expect(note(page).locator('.pw-headline')).toHaveText('Core build (B–G)');
  await expect(note(page).locator('.pw-copy')).toContainText('Its updates weren’t linked to the plan');
  await expect(widget(page).locator('.pw-pin')).toHaveCount(0);
  await rows(page).nth(4).click();
  await expect(note(page).locator('.pw-copy')).toContainText('This step hasn’t started');
  // The current step opens its latest report.
  await rows(page).nth(3).click();
  await expect(note(page).locator('.pw-when')).toHaveText(/^Latest update/);
});

test('with step snapshots each step marks its reports on the same scale; tapping a step opens its latest', async ({ page }) => {
  await open(page, 'real', { snapshots: true });
  await expect(rows(page).locator('.pw-place')).toHaveText(['10%', 'No report', '3 reports', '96%', 'Upcoming']);
  // The row's points sit under the bar's: same horizontal positions.
  const offset = () => widget(page).evaluate((w) => {
    const bar = w.querySelector('.pw-track')!.getBoundingClientRect();
    const point = w.querySelector('.pw-row .pw-point')!.getBoundingClientRect();
    return Math.abs(point.left + point.width / 2 - (bar.left + bar.width * 0.1));
  });
  await expect.poll(offset).toBeLessThan(1);
  await rows(page).nth(2).click();
  await expect(note(page).locator('.pw-headline')).toHaveText('Integration & review');
  await expect(note(page).locator('.pw-stamp')).toHaveText('76% · +3%');
  await expect(rows(page).nth(2)).toHaveAttribute('aria-pressed', 'true');
  await expect(widget(page).locator('.pw-dot--related')).toHaveCount(3);
  // Scrubbing highlights the matching step.
  const box = (await widget(page).locator('.pw-track').boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.1, box.y + box.height / 2);
  await expect(rows(page).nth(0)).toHaveAttribute('aria-pressed', 'true');
  await expect(note(page).locator('.pw-headline')).toHaveText('Spec & contract');
  // A step the plan skipped has no position.
  await rows(page).nth(1).click();
  await expect(note(page).locator('.pw-copy')).toHaveText('The plan moved past this step without a report naming it. Its percentage is unknown.');
});

test('the active step spins, a blocked step pauses, and Reduced Motion holds the ring still', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await open(page, 'active');
  expect(await marks(page)).toEqual(['done', 'done', 'active', 'later', 'later']);
  const ring = rows(page).nth(2).locator('.pw-spin');
  await expect.poll(() => ring.evaluate((e) => e.getAnimations().map((a) => (a as CSSAnimation).animationName))).toEqual(['hk-spin']);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect.poll(() => ring.evaluate((e) => e.getAnimations().length)).toBe(0);
  await expect(widget(page).locator('.pw-due')).toHaveText('Next update by 10:30 AM PST');
  await expect(rows(page).locator('.pw-place')).toHaveText(['Done', 'Done', 'Now · 45%', 'Next', 'Upcoming']);
});

test('one report needs no history controls', async ({ page }) => {
  await open(page, 'one');
  await expect(widget(page).locator('.pw-status')).toHaveText(/In progress\s*Reading saved conversations/);
  await expect(widget(page).locator('.pw-single-time')).toHaveText('Updated Dec 25, 9:15 AM PST');
  await expect(slider(page)).toHaveCount(0);
  await expect(note(page)).toHaveCount(0);
  await expect(widget(page).getByRole('button', { name: /updates$/ })).toHaveCount(0);
});

test('eight reports at one percentage read through a time strip, with the last note one tap away', async ({ page }) => {
  await open(page, 'stuck');
  await expect(slider(page)).toHaveCount(0);
  const strip = note(page).getByRole('group', { name: 'Reports at the same percentage' });
  await expect(strip.getByRole('button')).toHaveCount(8);
  await expect(strip.getByRole('button').first()).toHaveText('8:00 AM PST');
  await expect(note(page).locator('.pw-headline')).toHaveText('Awaiting approval');
  await note(page).getByRole('button', { name: 'Read last note · 2:00 PM PST' }).click();
  await expect(note(page).locator('.pw-copy')).toHaveText('The service has the build. No resubmission is needed.');
  await expect(strip.getByRole('button').nth(6)).toHaveAttribute('aria-pressed', 'true');
});

test('a list with no current step stays an ordered list; reports take the full width', async ({ page }) => {
  await open(page, 'list');
  await expect(widget(page).locator('.pw-row')).toHaveCount(0);
  await expect(widget(page).locator('.pw-static-plan')).toContainText('Plan · Current step not reported');
  await expect(widget(page).locator('.pw-static-plan li')).toHaveText(['Collect the files', 'Copy the library', 'Verify the copies', 'Switch over']);
  await expect(widget(page).locator('.pw-status')).toHaveText(/In progress\s*Updated Dec 24, 11:40 AM PST/);
  await expect(widget(page).locator('.pw-hint')).toHaveText('Drag the bar to read updates');
});

test('with no plan, reports take the full width', async ({ page }) => {
  await open(page, 'noplan');
  await expect(widget(page).locator('.pw-plan, .pw-count')).toHaveCount(0);
  await expect(note(page).locator('.pw-stamp')).toHaveText('62% · +50%');
  await expect(widget(page).getByRole('button', { name: 'All 2 updates' })).toBeVisible();
});

test('older entries with only widths navigate by drawn segment and omit unknown percentages, changes and times', async ({ page }) => {
  await open(page, 'noplan', {
    progress: { percent: 40, stage: 'Canary', updated_at: '2026-12-09T11:00:00Z', segments: [{ stage: 'Stage', width: 30, note: 'Staged' }, { stage: 'Canary', width: 40 }] },
  });
  // 30 + 40 compressed to 40: the first report sits at the end of its drawn segment.
  await slider(page).focus();
  await page.keyboard.press('Home');
  await expect(widget(page).locator('.pw-pin')).toHaveAttribute('style', /left: 17\.14/);
  await expect(note(page).locator('.pw-headline')).toHaveText('Stage');
  await expect(note(page).locator('.pw-copy')).toHaveText('Staged');
  await expect(note(page).locator('.pw-stamp')).toBeHidden();
  await expect(note(page).locator('.pw-when')).toHaveCount(0);
  await widget(page).getByRole('button', { name: 'All 2 updates' }).click();
  await expect(widget(page).locator('.pw-entry').last()).toHaveText('Stage');
});

test('the hero shows the current percentage, and the pin stays on the scrubbed report while it holds', async ({ page }) => {
  await open(page, 'blocked');
  await expect(widget(page).locator('.pw-percent')).toHaveText('96%');
  await slider(page).focus();
  await page.keyboard.press('Home');
  await expect(widget(page).locator('.pw-pin')).toHaveAttribute('style', /left: 10%/);
  await expect(widget(page).locator('.pw-percent')).toHaveText('96%');
  await expect(widget(page).locator('.pw-status')).toHaveText(/Blocked\s*Waiting on the live-check go-ahead/);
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
  await expect(rows(page).nth(0).locator('.pw-place')).toHaveText('10%');
  const counts = await rows(page).locator('.pw-place').allTextContents();
  expect(counts[2]).toBe('76%');
  // Tapping a step shows its latest linked report; the unplaced report is still reachable by the keyboard.
  await rows(page).nth(2).click();
  await expect(note(page).locator('.pw-headline')).toHaveText('Integration & review');
  await expect(note(page).locator('.pw-stamp')).toHaveText('76% · +3%');
  await slider(page).focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(note(page).locator('.pw-headline')).toHaveText('Integration & review');
  await expect(slider(page)).toHaveAttribute('aria-valuenow', '3');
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

test('reports with only widths never show their drawing position as a percentage', async ({ page }) => {
  await open(page, 'noplan', {
    progress: {
      percent: 50, stage: 'Second', plan: { steps: ['A', 'B'], current_step: 'B' },
      segments: [{ width: 30, stage: 'First' }, { width: 0, stage: 'Pause' }, { width: 40, stage: 'Second' }],
    },
  });
  // The latest step's caption has no percentage either.
  await expect(rows(page).nth(1).locator('.pw-place')).toHaveText('Now');
  await expect(rows(page).nth(1)).toHaveAttribute('aria-label', 'B, In progress');
  await slider(page).focus();
  await page.keyboard.press('Home');
  await expect(note(page).locator('.pw-headline')).toHaveText('First');
  await expect(note(page).locator('.pw-stack')).toHaveText('2 here');
  await expect(widget(page)).not.toContainText('21.4');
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

test('the page keeps its Seen-free Progress actions and blocked text', async ({ page }) => {
  await open(page, 'blocked');
  await expect(page.getByRole('button', { name: /^(Seen|Acknowledge)$/ })).toHaveCount(0);
  await expect(widget(page).locator('.pw-reason')).toHaveText('Waiting on the live-check go-ahead');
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
