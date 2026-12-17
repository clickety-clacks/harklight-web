import { memo } from 'preact/compat';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { ClientSession } from '../client';
import { friendlyTime, senderLabel, title, viaSuffix } from '../state/message';
import { latestBar, pageOrder, saturation, type Bar } from '../state/progress';
import type { State } from '../state/store';
import { DismissProgress } from './DismissProgress';
import { Icon } from './Icon';
import { useDateKey } from './listHooks';

/** Segment colours, one per update in turn: the design system's accent hues. */
const SEGMENT_COLOURS = ['var(--teal)', 'var(--sky)', 'var(--violet)', 'var(--amber)', 'var(--coral)'];
const segmentColour = (index: number) => SEGMENT_COLOURS[index % SEGMENT_COLOURS.length];
const colourFilter = (colour: number) => (colour < 1 ? `saturate(${colour})` : undefined);

const percentText = (bar: Bar) => (bar.percent === null ? 'Progress unavailable' : `${Math.round(bar.percent)}%`);
function blockedText(bar: Bar): string | undefined {
  if (bar.blocked === null) return undefined;
  return bar.blocked ? `Blocked: ${bar.blocked}` : 'Blocked';
}

/** The time, moved on every minute, so a bar fades as its update comes due. */
function useMinute(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/** A bar drawn in segments, one per update, in complementary colours, fading to grey as its update comes due. */
export function ProgressBar({ bar, small }: { bar: Bar; small?: boolean }) {
  return <SegmentedBar bar={bar} small={small} colour={saturation(bar, useMinute())} />;
}

function SegmentedBar({ bar, small, colour }: { bar: Bar; small?: boolean; colour: number }) {
  const track = (
    <span
      class={small ? 'pbar pbar--small' : 'pbar'}
      data-saturation={colour.toFixed(2)}
      style={{ filter: colourFilter(colour) }}
      role="progressbar"
      aria-label={title(bar.message)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={bar.percent ?? undefined}
      aria-valuetext={percentText(bar)}
    >
      {bar.segments.map((s, i) => (
        <span key={i} class="pbar-seg" data-stage={s.stage} style={{ width: `${s.width}%`, background: segmentColour(i) }} />
      ))}
    </span>
  );
  // Keep the outline outside the filter so overdue segments can fade independently.
  return bar.blocked !== null ? <span class="pbar-blocked">{track}</span> : track;
}

export function ProgressDetail({ bar }: { bar: Bar }) {
  const colour = saturation(bar, useMinute());
  return (
    <div class="progress-detail">
      <div class="progress-detail-header">
        <SegmentedBar bar={bar} colour={colour} />
        <span class="progress-percent" aria-hidden="true">{percentText(bar)}</span>
      </div>
      {bar.blocked !== null && <p class="pbar-blocked-reason">{blockedText(bar)}</p>}
      {bar.segments.map(({ note }, i) => note && (
        <p class="progress-detail-note" key={i}>
          <span class="progress-detail-marker" aria-hidden="true" style={{ background: segmentColour(i), filter: colourFilter(colour) }} />
          {note}
        </p>
      ))}
      {bar.plan && <ProgressPlan steps={bar.plan.steps} currentStep={bar.plan.currentStep} />}
    </div>
  );
}

function ProgressPlan({ steps, currentStep }: { steps: string[]; currentStep: string | null }) {
  if (!steps.length && currentStep === null) return null;
  return (
    <section class="progress-plan" aria-label="Plan">
      <h3>Plan</h3>
      {steps.length > 0 && <ol>{steps.map((step, index) => <li key={index}>{step}</li>)}</ol>}
      {currentStep !== null && <p class="progress-current-step"><strong>Current step:</strong> {currentStep}</p>}
    </section>
  );
}

/** The main list's Progress entry: the latest bar, small, and how many bars are
 * unseen. With no bars it is a quiet line that opens what a Progress bar is. */
export const ProgressSummary = memo(function ProgressSummary({ bars, open, viewable }: { bars: Bar[]; open: () => void; viewable: boolean }) {
  const latest = latestBar(bars);
  const unseen = bars.filter((b) => !b.seen).length;
  // Without Seen on the Server there is no unseen count to show.
  const count = !latest ? 'no progress bars' : viewable ? `${unseen} unseen` : `${bars.length} ${bars.length === 1 ? 'bar' : 'bars'}`;
  return (
    <button class={latest ? 'progress-summary row' : 'progress-summary progress-summary--empty row'} type="button" aria-label={`Open Progress, ${count}`}
      aria-description={latest && blockedText(latest)} onClick={open}>
      <span class="progress-summary-title">
        {latest ? <>Progress · <span class="fyi-count">{count}</span></> : 'No progress bars'}
      </span>
      {latest && (
        <span class="progress-summary-latest">
          <span class="progress-summary-name">
            <span class="t">{title(latest.message)}</span>
            <span class="progress-percent">{percentText(latest)}</span>
          </span>
          <ProgressBar bar={latest} small />
          {latest.blocked !== null && <span class="pbar-blocked-reason">{blockedText(latest)}</span>}
        </span>
      )}
    </button>
  );
});

/** What a Progress bar is and how to get one, shown while there are none. */
function ProgressAbout() {
  return (
    <div class="progress-about">
      <p>A progress bar lets you follow an agent’s multi-step work in one place. It updates live as the work moves along, and can nudge you if the agent gets blocked.</p>
      <p>To get one, tell your agent:</p>
      <blockquote>give me a Harklight progress bar for [subject]</blockquote>
    </div>
  );
}

/** The Progress page, in the detail pane: every bar, side by side where there is room. */
export const ProgressPage = memo(function ProgressPage(p: {
  bars: Bar[];
  /** The Server keeps Seen: bars show unseen, with Mark all seen. */
  viewable: boolean;
  dismissals: State['dismissals'];
  progressDismissal: boolean;
  session: ClientSession;
  canWrite: boolean;
  active: boolean;
  phone: boolean;
  close: () => void;
  openBar: (key: string) => void;
}) {
  useDateKey();
  const heading = useRef<HTMLHeadingElement>(null);
  const [clearing, setClearing] = useState(false);
  const [clearFailed, setClearFailed] = useState(false);
  const bars = useMemo(() => pageOrder(p.bars), [p.bars]);
  // A cleared bar's card goes away with its Clear button: move focus to the
  // Clear of the card that took its place, or the heading when none is left.
  // Bars reorder as they update, so the place is read from the last order drawn.
  const focused = useRef<string | null>(null);
  const drawn = useRef<string[]>([]);
  const list = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    const was = focused.current;
    const index = drawn.current.indexOf(was ?? '');
    drawn.current = bars.map((b) => b.key);
    if (!p.active || was === null || bars.some((b) => b.key === was)) return;
    focused.current = null;
    if (document.activeElement && document.activeElement !== document.body) return;
    (list.current?.querySelectorAll<HTMLElement>('.progress-dismiss button:not(:disabled)')[index] ?? heading.current)?.focus();
  });
  useLayoutEffect(() => {
    if (p.active) heading.current?.focus({ preventScroll: true });
  }, [p.active]);
  const unseen = bars.filter((b) => !b.seen);
  const completed = bars.filter((b) => b.finished);
  const clearCompleted = async () => {
    setClearing(true);
    setClearFailed(false);
    try {
      if (p.session.dismissProgressAll) setClearFailed(!(await p.session.dismissProgressAll(completed.map((b) => b.message))));
      else for (const b of completed) await p.session.dismissProgress(b.message);
    } finally {
      setClearing(false);
    }
  };
  return (
    <main class="fyi-list progress-page" aria-labelledby="progress-title" hidden={!p.active}>
      <nav class="fyi-toolbar" aria-label="Progress controls">
        {p.phone && (
          <button type="button" class="fyi-back" aria-label="Back to Inbox" onClick={p.close}>
            <Icon name="fyi-back" />
          </button>
        )}
        <h1 id="progress-title" tabIndex={-1} ref={heading}>Progress</h1>
        {p.viewable && (
          <button type="button" disabled={!p.canWrite || !unseen.length || !p.session.markSeen}
            onClick={() => void p.session.markSeen?.(unseen.map((b) => b.message))}>
            <Icon name="eye" />
            Mark all seen
          </button>
        )}
        {p.progressDismissal && (
          <button type="button" disabled={!p.canWrite || clearing || !completed.length} onClick={() => void clearCompleted()}>
            Clear completed
          </button>
        )}
      </nav>
      {clearFailed && completed.length > 0 && <p role="status" class="fyi-unseen">Could not clear every completed bar.</p>}
      {!bars.length && <ProgressAbout />}
      <ul class="pbar-grid" ref={list}>
        {bars.map((bar) => (
          <li key={bar.key}>
            <article class="pbar-card">
              <button type="button" class="pbar-open" aria-label={p.viewable && !bar.seen ? `${title(bar.message)}, Unseen` : title(bar.message)} aria-description={blockedText(bar)}
                data-bar-key={bar.key} onClick={() => p.openBar(bar.key)}>
                <span class="row-head">
                  <span class="sender">{senderLabel(bar.message)}{viaSuffix(senderLabel(bar.message), bar.message.v2?.via)}</span>
                  <time class="time">{friendlyTime(bar.updatedAt)}</time>
                </span>
                <span class="pbar-title">
                  {p.viewable && !bar.seen && <span class="pbar-new" title="Unseen" aria-hidden="true" />}
                  <span class="t">{title(bar.message)}</span>
                  <span class="progress-percent">{percentText(bar)}</span>
                </span>
                <ProgressBar bar={bar} />
                {bar.blocked !== null && <span class="pbar-blocked-reason">{blockedText(bar)}</span>}
                {bar.update && <span class="pbar-update">{bar.update}</span>}
              </button>
              <div class="pbar-actions">
                <DismissProgress clear message={bar.message} enabled={p.progressDismissal} canWrite={p.canWrite}
                  submission={p.dismissals.get(bar.key)} session={p.session}
                  onFocus={() => { focused.current = bar.key; }}
                  onRemoved={() => heading.current?.focus()} />
              </div>
            </article>
          </li>
        ))}
      </ul>
    </main>
  );
});
