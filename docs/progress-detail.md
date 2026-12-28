# The Progress detail

A Progress item's own page shows its progress as one interactive widget
(`src/ui/ProgressWidget.tsx`), built from the approved v3 design. The Progress
page's cards and the Inbox entry keep their small segmented bars.

## What it shows

The approved calmer hierarchy keeps the v3 report data and navigation, with
less visual weight at rest:

- A small sender line, then the title beside the current percentage. One status
  sentence opens with Blocked when blocked. The percentage stays current while
  browsing earlier reports.
- A clean 20-pixel bar in a 62-pixel touch area, with a solid handle. Ticks above
  the bar appear on hover, touch or keyboard focus; taller ticks mean repeated
  percentages. Only step snapshots create hairline step boundaries.
- One unboxed note under a hairline and notch: the latest stage, time and a quiet
  update count. Previous, Latest and Next appear after leaving the latest report.
  Long notes retain More. Tapping the handle retains the same-percentage time
  strip; Left and Right walk every report, including repeated percentages.
- The update count opens a day-grouped list, newest first, marking drops in coral.
  A drop shortcut appears only while a drop is the most recent movement.
- A quiet plan: checks mean done, each active step spins, blocked active steps pause,
  and upcoming steps use a hollow circle. Finished labels clamp to one line and
  expand on tap. Active steps have full weight. Tapping a linked step opens
  its latest report. A finished step without linked reports only expands or
  collapses its label; unfinished unlinked steps retain the explanatory fallback.
- The ID and next-update deadline sit at the bottom left with room for Chat.
  The ID retains its copy action. The bar still fades toward grey over the last
  quarter of the time before its deadline. Seen and dismissal behavior is unchanged.

## Data it uses

- `progress.percent`, `blocked`, `stage` and `note` for the current state.
- Each segment's `reported_percent`, `delta`, `visit_at`, `stage` and `note`,
  in arrival order, for the reports.
- `plan.steps`, `plan.current_step`, optional `plan.current_steps` and
  `plan.done_steps`. When `current_steps` is present, its labels are active
  (an empty array means none); otherwise `current_step` is active. Each active
  step that isn't done spins, or pauses when blocked. Without `done_steps`,
  steps before the first active listed step are done. Off-list active labels
  appear as extra rows. A repeated label activates only its first row, and
  blank current labels are ignored. These display rows do not take report
  snapshots.
- A segment's optional step snapshot: `step` (the plan's `current_step` label,
  verbatim) and `plan_revision` (the item revision that appended the segment).
  The Server stamps both on a newly appended report; both are absent on older
  reports. When reports carry it, the bar marks step boundaries and tapping a step
  selects its latest linked report. A label that is missing from `plan.steps`, or appears
  in it more than once, stays unassigned; the extra current-step row never
  takes snapshots.
- `next_update_due_at_ms` for the deadline in the footer.

## Sparse and older data

- **No step snapshots** (every report before the Server stamped them): only the
  current step links to the latest report; the other rows show their state,
  without inferred bar boundaries. Tapping a step with no linked reports explains that its reports
  weren't linked to the plan.
- **One report:** the stage, percentage and time, its note and any blocker
  reason, with no history controls.
- **No reports yet:** the plan (a plain ordered list when no step is current)
  and the next-update time, with nothing to browse.
- **Every report at one percentage:** the reports read through keyboard navigation, the update list or the time strip,
  and a report with no note offers the last note before it.
- **A list with no current step and nothing done:** a plain ordered list; the
  reports take the full width.
- **No plan:** the reports take the full width.
- **Older entries with only `width`:** each report sits at the end of its drawn
  segment for navigation and drawing; that position is never written as a
  percentage, and unknown percentages, changes and times are left out.

## Keyboard and motion

Tab to the bar. Left and Right (and Down and Up) move one report in time
order, including repeats at one percentage. Home and End jump to the first and
latest report. Escape closes the index or the time strip, or returns to the
latest report. With Reduced Motion the active ring holds still.
