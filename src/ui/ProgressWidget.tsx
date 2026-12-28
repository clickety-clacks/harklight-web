// The Progress detail: a clean bar on a 0–100% scale, one selected report's
// note under its handle, and a quiet plan linked by Server step snapshots.
// The latest report is selected until the person scrubs the bar, taps a step
// or walks the reports. See docs/progress-detail.md.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useMinute } from './listHooks';
import { CopyMessageId } from './MessageContent';
import { senderLabel, title } from '../state/message';
import { saturation, type Bar, type Report } from '../state/progress';

type State = 'active' | 'blocked' | 'done';
type StepState = State | 'later';
type Kind = 'normal' | 'single' | 'flat';

const LABELS: Record<StepState, string> = { done: 'Done', active: 'In progress', blocked: 'Blocked', later: 'Upcoming' };
const ACCENT: Record<StepState, string> = { active: 'var(--sky)', done: 'var(--teal)', later: 'var(--muted)', blocked: 'var(--coral)' };

const PATHS = {
  later: <circle cx="12" cy="12" r="8.5" />,
  done: <path d="m5 12 4 4L19 6" stroke-width="2" />,
  blocked: <><circle cx="12" cy="12" r="10" stroke="none" fill="currentColor" /><path d="M9.7 8.3v7.4m4.6-7.4v7.4" stroke="var(--pw-paper)" stroke-width="2.5" /></>,
  active: <><circle cx="12" cy="12" r="8.4" opacity=".28" stroke-width="2.8" /><path d="M12 3.6a8.4 8.4 0 0 1 8.4 8.4" stroke-width="2.8" /></>,
  down: <path d="m6 9 6 6 6-6" />,
  left: <path d="m15 5-7 7 7 7" />,
  right: <path d="m9 5 7 7-7 7" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  time: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  stack: <path d="m3 8 9-5 9 5-9 5zM3 12l9 5 9-5M3 16l9 5 9-5" />,
  fall: <path d="m3 6 7 7 4-4 7 9m-7 0h7v-7" />,
  scrub: <><path d="m6 8-4 4 4 4m12-8 4 4-4 4M2 12h6m8 0h6" /><circle cx="12" cy="12" r="3.5" /></>,
};
type IconName = keyof typeof PATHS;
function Glyph({ name, class: cls }: { name: IconName; class?: string }) {
  return (
    <svg class={`pw-icon${name === 'active' ? ' pw-spin' : ''}${cls ? ` ${cls}` : ''}`} data-mark={name} viewBox="0 0 24 24" aria-hidden="true">
      {PATHS[name]}
    </svg>
  );
}

const pct = (n: number) => `${Math.round(n * 10) / 10}`;
const amount = (d: number) => (d < 0 ? `−${pct(Math.abs(d))}` : `+${pct(d)}`);
const dateFmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const clockFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
const stampFmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
const stamp = (t: number | null) => (t === null ? '' : stampFmt.format(t));

/** The plan as rows: steps, plus off-list current step labels. */
interface Plan {
  rows: string[];
  /** Real steps (the extra row is not one). */
  count: number;
  current: number;
  active: boolean[];
  done: boolean[];
}

function planOf(bar: Bar): Plan | null {
  if (!bar.plan) return null;
  const { steps, currentStep, currentSteps, doneSteps } = bar.plan;
  const named = currentStep !== null && currentStep.trim() ? currentStep : null;
  const activeSteps = (currentSteps ?? (named === null ? [] : [named])).filter((label) => label.trim());
  const rows = [...steps];
  for (const label of activeSteps) {
    if (!rows.includes(label)) rows.push(label);
  }
  if (!rows.length) return null;
  // current_step still owns the legacy latest-report link.
  const current = named === null ? -1 : rows.indexOf(named);
  const active = rows.map((step, i) => activeSteps.includes(step) && rows.indexOf(step) === i);
  const first = steps.findIndex((step) => activeSteps.includes(step));
  const before = first < 0 ? 0 : first;
  const done = rows.map((step, i) => (doneSteps ? i < steps.length && doneSteps.includes(step) : i < before));
  return { rows, count: steps.length, current, active, done };
}

export function ProgressWidget({ bar }: { bar: Bar }) {
  const reports = bar.reports;
  const last = reports[reports.length - 1] as Report | undefined;
  const end = bar.percent ?? last?.at ?? 0;
  const state: State = bar.blocked !== null ? 'blocked' : bar.finished ? 'done' : 'active';
  const plan = useMemo(() => planOf(bar), [bar]);
  // A list with no current step and nothing done is shown as a plain ordered list.
  const listOnly = !!plan && plan.current < 0 && !plan.active.some(Boolean) && !plan.done.some(Boolean);
  const rows = plan && !listOnly ? plan.rows : [];
  const kind: Kind = reports.length <= 1 ? 'single' : reports.every((r) => r.at === reports[0].at) ? 'flat' : 'normal';
  // Reports carry the Server's step snapshot: link each to its step by label.
  const observed = reports.some((r) => r.step !== null);

  const stepIndex = (label: string | null): number | null => {
    if (label === null) return null;
    // Only the plan's own steps take snapshots: the extra off-list current row
    // is for display. Renamed or repeated labels stay unassigned.
    const steps = rows.slice(0, plan?.count ?? 0);
    const first = steps.indexOf(label);
    return first < 0 || steps.lastIndexOf(label) !== first ? null : first;
  };
  const stepOf = (r: Report): number | null => {
    if (observed && r.step !== null) return stepIndex(r.step);
    return r === last && plan && plan.current >= 0 && !listOnly ? plan.current : null;
  };
  const stateFor = (i: number | null): StepState => {
    if (i === null || !plan) return 'later';
    return plan.done[i] ? 'done' : plan.active[i] ? state : 'later';
  };
  const reportsFor = (i: number) => reports.filter((r) => stepOf(r) === i);
  const sameAt = (r: Report) => reports.filter((x) => x.at === r.at);
  const lastMovement = [...reports].reverse().find((r) => r.delta !== null && r.delta !== 0);
  const regression = lastMovement && (lastMovement.delta ?? 0) < 0 ? lastMovement : undefined;

  const [selectedIndex, setSelected] = useState<number | null>(null);
  const [chosenStep, setChosenStep] = useState<number | null>(null);
  const [unplaced, setUnplaced] = useState(false);
  const [openIndex, setOpenIndex] = useState<'' | 'all' | 'point'>('');
  const [touching, setTouching] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [longStage, setLongStage] = useState(false);
  // New reports arrive live: when the latest was selected, follow it.
  // Undefined only when there are no reports, which renders before any use.
  const selected = ((selectedIndex !== null && reports[selectedIndex]) || last) as Report;
  const latest = !!last && selected === last && !unplaced;
  const step = unplaced ? chosenStep : selected ? stepOf(selected) : null;

  const widget = useRef<HTMLElement>(null);
  const slider = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const historyButton = useRef<HTMLButtonElement>(null);
  const firstEntry = useRef<HTMLButtonElement>(null);
  const note = useRef<HTMLElement>(null);
  const drag = useRef<{ id: number; x: number; moving: boolean; overPin: boolean; touch: boolean } | null>(null);
  const dateDrag = useRef<{ id: number; start: number; moving: boolean } | null>(null);
  const reveal = useRef<'' | 'bar' | 'entries' | 'note'>('');
  const colour = saturation(bar, useMinute());

  useEffect(() => {
    // A shape change (one report becoming many, say) starts again at the latest.
    setOpenIndex('');
  }, [kind]);
  useLayoutEffect(() => {
    const heading = note.current?.querySelector('.pw-headline');
    if (heading && !expanded) setLongStage(heading.scrollHeight > heading.clientHeight + 1);
    const what = reveal.current;
    reveal.current = '';
    const inView = (el: Element | null | undefined) => {
      if (!el) return;
      const r = el.getBoundingClientRect();
      if (r.top < 0 || r.bottom > innerHeight) el.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    };
    if (what === 'bar') {
      const a = slider.current?.getBoundingClientRect();
      const b = note.current?.getBoundingClientRect();
      if (a && (a.top < 0 || (b && b.bottom > innerHeight))) slider.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
    } else if (what === 'entries') inView(firstEntry.current);
    else if (what === 'note') inView(note.current);
  });

  const dueAt = bar.message.v2?.progressDueAt;
  if (!last) {
    // No reports yet: the plan and the deadline still show, without anything to browse.
    const current = plan && !listOnly ? plan.rows[plan.active.findIndex(Boolean)] ?? '' : '';
    return (
      <section class={`pw pw--none${rows.length ? '' : ' pw--empty'}`} data-state={state} aria-label="Progress">
        <Head bar={bar} state={state} reason={bar.blocked || current || ''} />
        <div class="pw-track pw-track--simple"><span class="pw-paint"><span class="pw-bar" /><span class="pw-fill" style={{ width: `${end}%` }} /></span></div>
        {plan && (
          <div class="pw-static-plan">
            <strong>Plan</strong><span> · {listOnly ? 'Current step not reported' : `${plan.done.slice(0, plan.count).filter(Boolean).length} of ${plan.count} done`}</span>
            {listOnly
              ? <ol>{plan.rows.map((label, i) => <li key={i}>{label}</li>)}</ol>
              : (
                <ul class="pw-static-steps">
                  {plan.rows.map((label, i) => (
                    <li key={i} class={`pw-row--${stateFor(i)}`} aria-current={plan.active[i] && !plan.done[i] ? 'step' : undefined}>
                      <span class="pw-mark"><Glyph name={stateFor(i)} /></span>{label}<span class="pw-sr">, {LABELS[stateFor(i)]}</span>
                    </li>
                  ))}
                </ul>
              )}
          </div>
        )}
        <footer class="pw-foot"><CopyMessageId id={bar.message.message_id} />{dueAt !== undefined && <DueText at={dueAt} />}</footer>
      </section>
    );
  }

  const select = (r: Report | undefined, keep = false) => {
    if (!r) return;
    setUnplaced(false);
    setSelected(r === last ? null : r.index);
    setExpanded(false);
    if (!keep) setOpenIndex('');
  };
  const chooseStep = (i: number) => {
    const group = reportsFor(i);
    if (group.length) select(group[group.length - 1]);
    else {
      setChosenStep(i);
      setUnplaced(true);
      setOpenIndex('');
      setExpanded(false);
    }
  };
  const walk = (dir: number) => {
    const i = unplaced ? (dir < 0 ? last.index : 0) : Math.min(last.index, Math.max(0, selected.index + dir));
    const next = reports[i];
    select(next, openIndex === 'point' && selected.at === next.at);
  };
  const toggleIndex = (which: 'all' | 'point') => {
    const next = openIndex === which ? '' : which;
    setOpenIndex(next);
    reveal.current = next === 'all' ? 'entries' : next === 'point' ? 'note' : '';
  };
  const closeIndex = () => {
    const button = openIndex === 'point' ? slider.current : historyButton.current;
    setOpenIndex('');
    (button && !button.hidden ? button : slider.current)?.focus();
  };

  const positionAt = (clientX: number) => {
    const rect = track.current!.getBoundingClientRect();
    return { p: ((clientX - rect.left) * 100) / rect.width, width: rect.width };
  };
  const scrub = (clientX: number, touch: boolean, moving: boolean) => {
    const { p, width } = positionAt(clientX);
    const dist = (r: Report) => Math.abs(r.at - p);
    const closest = reports.reduce((a, b) => (dist(b) <= dist(a) ? b : a));
    const nearNow = touch && !moving && (dist(last) * width) / 100 < 10;
    const r = nearNow || p >= 99 ? last : closest;
    if (r !== selected || unplaced || openIndex) select(r);
  };
  const interactive = kind !== 'single';
  const onPointerDown = (e: PointerEvent) => {
    if (!e.isPrimary || e.button !== 0 || !interactive) return;
    const rect = track.current!.getBoundingClientRect();
    const overPin = !unplaced && sameAt(selected).length > 1
      && Math.abs(rect.left + (rect.width * selected.at) / 100 - e.clientX) < (e.pointerType === 'mouse' ? 6 : 11);
    setTouching(true);
    drag.current = { id: e.pointerId, x: e.clientX, moving: false, overPin, touch: e.pointerType === 'touch' };
    slider.current?.setPointerCapture(e.pointerId);
    if (e.pointerType === 'mouse' && !overPin) scrub(e.clientX, false, false);
  };
  const onPointerMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    if (!d.moving && Math.abs(e.clientX - d.x) < 4) return;
    d.moving = true;
    scrub(e.clientX, d.touch, true);
  };
  const onPointerUp = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    if (!d.moving && d.overPin) toggleIndex('point');
    else if (e.pointerType !== 'mouse' || d.moving) scrub(e.clientX, d.touch, d.moving);
    drag.current = null;
    setTouching(false);
  };
  const onSliderKey = (e: KeyboardEvent) => {
    const action = ({
      ArrowLeft: () => walk(-1), ArrowDown: () => walk(-1), ArrowRight: () => walk(1), ArrowUp: () => walk(1),
      Home: () => select(reports[0]), End: () => select(last),
    } as Record<string, () => void>)[e.key];
    if (action) {
      e.preventDefault();
      action();
    }
  };
  const onWidgetKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    if (openIndex) {
      e.stopPropagation();
      closeIndex();
    } else if (!latest) {
      e.stopPropagation();
      select(last);
      slider.current?.focus();
    }
  };

  // The time strip for reports at the selected point.
  const readDateAt = (x: number) => {
    const rect = strip.current!.getBoundingClientRect();
    const group = sameAt(selected);
    const r = group[Math.min(group.length - 1, Math.max(0, Math.floor(((x - rect.left) / rect.width) * group.length)))];
    if (r !== selected) select(r, true);
  };

  const group = sameAt(selected);
  const single = kind === 'single';
  const flat = kind === 'flat';
  const hasRows = rows.length > 0;

  // Hero bar.
  const sliderText = `Update ${selected.index + 1} of ${reports.length}${selected.percent === null ? '' : `, ${pct(selected.percent)} percent`}. ${selected.stage}.${selected.time === null ? '' : ` ${stamp(selected.time)}`}`;

  // Note.
  const s = stateFor(step);
  let headline: string;
  let body: string;
  let context: string;
  if (unplaced) {
    context = LABELS[s];
    headline = step === null ? '' : rows[step];
    body = s === 'active' || s === 'blocked' ? 'This step’s updates weren’t linked to the plan. Browse the bar to explore reports by percentage.'
      : s === 'later' ? 'This step hasn’t started. Its position will appear with its first linked report.'
      : observed && s === 'done' ? 'The plan moved past this step without a report naming it. Its percentage is unknown.'
      : 'This step is complete. Its updates weren’t linked to the plan. Browse the bar to explore reports by percentage.';
  } else {
    const v = selected;
    const change = v.delta === null ? '' : v.delta ? `${amount(v.delta)}%` : 'No change';
    const from = v.percent !== null && v.delta !== null && v.delta < 0 ? `${pct(v.percent - v.delta)}% → ${pct(v.percent)}%` : v.percent === null ? '' : `${pct(v.percent)}%`;
    context = [from, change].filter(Boolean).join(' · ');
    headline = v.stage;
    body = v.note;
  }
  const cut = body.indexOf('. ');
  const expandable = body.length > 180 && cut > 35;
  const words = expandable && !expanded ? body.slice(0, cut + 1) : body;
  const previousNote = flat && !body && !unplaced ? reports.slice(0, selected.index).reverse().find((x) => x.note) : undefined;
  // Pressed while an earlier drop is selected; a drop that is the latest report needs no way back.
  const lossOn = !!regression && selected === regression && !unplaced && regression !== last;
  const noteStepHidden = latest || step === null || unplaced || rows[step] === headline || (step === plan?.current && state === 'active');
  const reader = [step === null ? '' : rows[step], context, headline, words, unplaced ? '' : stamp(selected.time)].filter(Boolean).join(' ');

  const style = {
    '--focus': latest ? ACCENT[state] : 'var(--fg)',
  } as Record<string, string | number>;

  const doneCount = plan ? plan.done.slice(0, plan.count).filter(Boolean).length : 0;
  const reason = bar.blocked || '';

  return (
    <section ref={widget} class={`pw pw--${kind}${hasRows ? '' : ' pw--empty'}${touching ? ' pw--touching' : ''}`} data-state={state} style={style} aria-label="Progress" onKeyDown={onWidgetKey}>
      <Head bar={bar} state={state} reason={reason} />
      <div class="pw-plot" aria-label="Reported progress" role="group">
        <div
          ref={slider}
          class="pw-slider"
          {...(interactive
            ? { role: 'slider', tabIndex: 0, 'aria-label': 'Browse progress updates', 'aria-orientation': 'horizontal', 'aria-valuemin': 1, 'aria-valuemax': reports.length, 'aria-valuenow': selected.index + 1, 'aria-valuetext': sliderText }
            : { 'aria-hidden': 'true' })}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={() => { drag.current = null; setTouching(false); }}
          onLostPointerCapture={() => { drag.current = null; setTouching(false); }}
          onKeyDown={interactive ? onSliderKey : undefined}
        >
          <div class="pw-track" ref={track} aria-hidden="true">
            <span class={`pw-paint${observed && !latest ? ' dim' : ''}`} data-saturation={colour.toFixed(2)} style={{ filter: colour < 1 ? `saturate(${colour})` : undefined }}>
              <span class="pw-bar" />
              <span class="pw-fill" style={{ width: `${end}%` }} />
              {observed && [plan?.current, !latest ? step : null].map((i, layer) => {
                if (i === null || i === undefined || i < 0) return null;
                const group = reportsFor(i);
                if (!group.length) return null;
                const start = reports[group[0].index - 1]?.at ?? 0;
                return <span key={layer} class={`pw-span${layer === 0 ? ' cur' : ''}`} style={{ left: `${Math.min(start, group[group.length - 1].at)}%`, width: `${Math.abs(group[group.length - 1].at - start)}%`, background: stateFor(i) === 'done' ? 'var(--teal)' : 'var(--state)' }} />;
              })}
              {observed && rows.map((_, i) => {
                const group = reportsFor(i);
                const edge = group[group.length - 1]?.at;
                return edge && edge < end ? <span key={i} class="pw-gap" style={{ left: `${edge}%` }} /> : null;
              })}
            </span>
            <span class="pw-ticks">{[...new Set(reports.map(r => r.at))].map(p => <span key={p} class={`pw-tick${!latest && p === selected.at ? ' on' : ''}`} style={{ left: `clamp(5px, ${p}%, calc(100% - 5px))`, height: `${4 + 3 * Math.min(reports.filter(r => r.at === p).length - 1, 3)}px` }} />)}</span>
            {!unplaced && <span class="pw-pin" style={{ left: `clamp(5px, ${selected.at}%, calc(100% - 5px))` }} />}
            {!single && <span class="pw-notch" style={{ '--point': `clamp(7px, ${selected.at}%, calc(100% - 7px))` }} />}

          </div>
        </div>
      </div>
      {(
        <section class="pw-note" ref={note} aria-label="Selected update">
          {openIndex === 'point' && (
            <div
              ref={strip}
              class="pw-strip"
              role="group"
              aria-label="Reports at the same percentage"
              style={{ '--n': group.length } as Record<string, string | number>}
              onPointerDown={(e) => { if (e.button === 0 && e.isPrimary) dateDrag.current = { id: e.pointerId, start: e.clientX, moving: false }; }}
              onPointerMove={(e) => {
                const d = dateDrag.current;
                if (!d || e.pointerId !== d.id || (Math.abs(e.clientX - d.start) < 5 && !d.moving)) return;
                if (!e.buttons) { dateDrag.current = null; return; }
                if (!d.moving) { strip.current?.setPointerCapture(e.pointerId); d.moving = true; }
                readDateAt(e.clientX);
              }}
              onPointerUp={(e) => { if (dateDrag.current?.moving && dateDrag.current.id === e.pointerId) readDateAt(e.clientX); dateDrag.current = null; }}
              onPointerCancel={() => { dateDrag.current = null; }}
            >
              {group.map((r, i) => {
                const label = r.time === null ? '' : flat ? (i === 0 || i === group.length - 1 ? clockFmt.format(r.time) : '') : dateFmt.format(r.time);
                return (
                  <button key={r.index} type="button" aria-pressed={r === selected} aria-label={[stamp(r.time), r.stage].filter(Boolean).join(', ')} onClick={() => select(r, true)}>
                    <span>{label}<small>{r.delta !== null && r.delta < 0 ? `${amount(r.delta)}%` : ''}</small></span>
                  </button>
                );
              })}
            </div>
          )}
          {!noteStepHidden && step !== null && <div class="pw-note-step">{rows[step]}</div>}
          <h2 class={`pw-headline${expanded ? '' : ' clamp'}`}>{headline}</h2>
          {body && (
            <p class="pw-copy">
              <span>{words}</span>
            </p>
          )}
          {(expandable || longStage) && <button type="button" class="pw-more" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? 'Less' : 'More'}</button>}
          {previousNote && (
            <button type="button" class="pw-prior" onClick={() => select(previousNote, true)}>
              Read last note{previousNote.time === null ? '' : ` · ${clockFmt.format(previousNote.time)}`}
            </button>
          )}
          <div class={`pw-meta${latest ? '' : ' pw-meta--browsing'}`}>
            {!unplaced && selected.time !== null && <time class="pw-when">{single ? 'Updated' : latest ? 'Latest' : `Update ${selected.index + 1} of ${reports.length}`} · {stamp(selected.time)}{!latest && context ? ` · ${context}` : ''}</time>}
            {!single && <div class="pw-nav">
              {!latest && <>
                <button type="button" aria-label="Previous update" disabled={!unplaced && selected.index === 0} onClick={() => walk(-1)}><Glyph name="left" /></button>
                <button type="button" class="pw-latest" aria-label="Go to latest update" onClick={() => { select(last); slider.current?.focus({ preventScroll: true }); }}>Latest</button>
                <button type="button" aria-label="Next update" disabled={latest} onClick={() => {
                  walk(1);
                  if (!unplaced && selected.index + 1 === last.index) slider.current?.focus({ preventScroll: true });
                }}><Glyph name="right" /></button>
              </>}
              <button ref={historyButton} type="button" class="pw-history" aria-expanded={openIndex === 'all'} aria-label={`All ${reports.length} updates`} onClick={() => toggleIndex('all')}>{latest ? `${reports.length} updates` : `${selected.index + 1} of ${reports.length}`}<Glyph name="down" /></button>
              {regression && <button type="button" class="pw-loss" aria-label={lossOn ? 'Back to latest' : `Why did progress drop ${amount(regression.delta ?? 0)}%?`} onClick={() => select(lossOn ? last : regression)}><Glyph name="fall" />{amount(regression.delta ?? 0)}%</button>}
            </div>}
          </div>
        </section>
      )}
      {hasRows && <strong class="pw-count">Plan <span>{doneCount} of {plan!.count}</span></strong>}
      {hasRows && (
        <div class="pw-plan" role="group" aria-label="Plan">
          {rows.map((label, i) => (
            <StepRow key={i} label={label} state={stateFor(i)} on={!latest && step === i} current={plan!.active[i] && !plan!.done[i]}
              points={reportsFor(i)} selected={unplaced ? null : selected} observed={observed}
              onChoose={() => { chooseStep(i); reveal.current = 'bar'; }} />
          ))}
        </div>
      )}
      {listOnly && (
        <div class="pw-static-plan">
          <strong>Plan</strong><span> · Current step not reported</span>
          <ol>{plan!.rows.map((label, i) => <li key={i}>{label}</li>)}</ol>
        </div>
      )}
      {openIndex === 'all' && (
        <section class="pw-log" aria-label="All updates">
          <div class="pw-log-head"><strong>All updates</strong><button type="button" aria-label="Close updates" onClick={closeIndex}><Glyph name="close" /></button></div>
          {[...reports].reverse().map((r, i, all) => <>
            {(i === 0 || dateFmt.format(r.time ?? 0) !== dateFmt.format(all[i - 1].time ?? 0)) && r.time !== null && <div class="pw-day">{dateFmt.format(r.time)}</div>}
            <button key={r.index} ref={i === 0 ? firstEntry : undefined} type="button" class="pw-entry" aria-pressed={r === selected && !unplaced} onClick={() => { select(r); slider.current?.focus({ preventScroll: true }); reveal.current = 'bar'; }}>
              <time>{r.time === null ? '' : clockFmt.format(r.time)}</time><span>{r.stage}{r.delta !== null && r.delta < 0 && <em>{amount(r.delta)}%</em>}</span><b>{r.percent === null ? '' : `${pct(r.percent)}%`}</b>
            </button>
          </>)}
        </section>
      )}
      <footer class="pw-foot"><CopyMessageId id={bar.message.message_id} />{dueAt !== undefined && <DueText at={dueAt} />}</footer>
      <div class="pw-sr" role="status" aria-atomic="true">{reader}</div>
    </section>
  );
}

function DueText({ at }: { at: number }) {
  return <span class="pw-due"><Glyph name="time" />Next update by {new Date(at).toDateString() === new Date().toDateString() ? clockFmt.format(at) : stampFmt.format(at)}</span>;
}

function Head({ bar, state, reason }: { bar: Bar; state: State; reason: string }) {
  const label = state === 'done' ? 'Complete' : LABELS[state];
  return (
    <div class="pw-head">
      <div class="pw-eyebrow">{senderLabel(bar.message)}</div>
      <div class="pw-titleline"><h1 class="msg-title" tabIndex={-1}>{title(bar.message)}</h1>
      <div class="pw-percent" role="progressbar" aria-label="Current progress" aria-valuemin={0} aria-valuemax={100}
        aria-valuenow={bar.percent ?? undefined} aria-valuetext={bar.percent === null ? 'Progress unavailable' : `${pct(bar.percent)}%`}>
        {bar.percent === null ? '—' : <>{pct(bar.percent)}<span>%</span></>}
      </div></div>
      <p class="pw-status"><strong>{state !== 'active' && <Glyph name={state} />}{label}</strong>{reason && <span class="pw-reason">{reason}</span>}</p>
    </div>
  );
}

function StepRow(p: {
  label: string;
  state: StepState;
  on: boolean;
  current: boolean;
  points: Report[];
  selected: Report | null;
  observed: boolean;
  onChoose: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const known = p.points.flatMap(r => r.percent === null ? [] : [r.percent]);
  const desc = p.observed && known.length ? `Reported at ${[...new Set(known)].map(pct).join('%, ')}%` : '';
  return <button type="button" class={`pw-row pw-row--${p.state}`} aria-pressed={p.on} aria-current={p.current ? 'step' : undefined}
    aria-expanded={p.state === 'done' ? expanded : undefined} aria-label={[p.label, LABELS[p.state], desc].filter(Boolean).join(', ')}
    onClick={() => {
      if (p.state === 'done') setExpanded(!expanded);
      if (p.state !== 'done' || p.points.some(r => r.step === p.label)) p.onChoose();
    }}>
    <span class="pw-mark"><Glyph name={p.state} /></span><span class={`pw-label${p.state === 'done' && !expanded ? ' pw-label--clamp' : ''}`}>{p.label}</span>
    <span class="pw-place" aria-hidden="true">{p.on && p.selected?.percent !== null && p.selected?.percent !== undefined ? `${pct(p.selected.percent)}%` : ''}</span>
  </button>;
}
