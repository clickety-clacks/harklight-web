# The Progress detail

A Progress item's own page shows its progress as one interactive widget
(`src/ui/ProgressWidget.tsx`), built from the approved v3 design. The Progress
page's cards and the Inbox entry keep their small segmented bars.

## What it shows

- **Status and percentage.** In progress, Blocked (with the blocked reason) or
  Complete, and the current percentage. The percentage always answers "where
  are we now?" and does not move when an earlier report is selected.
- **The bar.** One full-width bar on a 0–100% scale: a 24-pixel fill inside a
  64-pixel touch and drag area. The fill ends at the current value. A drop
  from an earlier, higher report is hatched after the fill. Every earlier
  report is a dot; a pin and stem mark the selected report.
- **The selected report.** Its note (or its stage alone when it has no note)
  sits directly under the pin, with its change, its time and Previous, Latest
  and Next. Long notes show their first sentence with More. The latest report
  is selected until the person interacts; no history of notes is shown
  otherwise.
- **The update count.** "N updates" opens an index of every report, newest
  first, including those that added no width. The drop (for example "−2%")
  opens the report that lowered the bar.
- **Reports at one percentage.** When several reports share the selected
  point, "N at P%" opens a time strip to read each.
- **The plan.** Every step is a row on the same horizontal scale as the bar.
  Finished steps have a check, upcoming steps a hollow circle, the active step
  the spinning ring and a blocked step a pause. Tapping a step highlights its
  points on the bar and opens its latest report; scrubbing the bar highlights
  the matching step.
- **The footer.** "Drag the bar or tap a step" and, when the Server gives it,
  when the next update is due. The bar still fades toward grey over the last
  quarter of the time before that due time.

## Data it uses

- `progress.percent`, `blocked`, `stage` and `note` for the current state.
- Each segment's `reported_percent`, `delta`, `visit_at`, `stage` and `note`,
  in arrival order, for the reports.
- `plan.steps`, `plan.current_step` and `plan.done_steps`. Without
  `done_steps`, the steps before the current step are done. A current step
  that isn't one of the steps is shown as one extra row.
- A segment's optional step snapshot: `step` (the plan's `current_step` label,
  verbatim) and `plan_revision` (the item revision that appended the segment).
  The Server stamps both on a newly appended report; both are absent on older
  reports. When reports carry it, each step's row marks the points
  where it was current. A label that is missing from `plan.steps`, or appears
  in it more than once, stays unassigned; the extra current-step row never
  takes snapshots.
- `next_update_due_at_ms` for the deadline in the footer.

## Sparse and older data

- **No step snapshots** (every report before the Server stamped them): only the
  current step has a position, at the current value; the other rows show their
  state. Tapping a step with no linked reports explains that its reports
  weren't linked to the plan.
- **One report:** the stage, percentage and time, its note and any blocker
  reason, with no history controls.
- **No reports yet:** the plan (a plain ordered list when no step is current)
  and the next-update time, with nothing to browse.
- **Every report at one percentage:** the reports read through the time strip,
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
