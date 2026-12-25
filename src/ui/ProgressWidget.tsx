// The Progress detail: one bold bar on a 0–100% scale, the selected report's
// note under its point, and the plan's steps on the same horizontal scale.
// The latest report is selected until the person scrubs the bar, taps a step
// or walks the reports. See docs/progress-detail.md.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { saturation, type Bar, type Report } from '../state/progress';

type State = 'active' | 'blocked' | 'done';
type StepState = State | 'later';
type Kind = 'normal' | 'single' | 'flat';

const LABELS: Record<StepState, string> = { done: 'Done', active: 'In progress', blocked: 'Blocked', later: 'Upcoming' };
const ACCENT: Record<StepState, string> = { active: 'var(--sky)', done: 'var(--teal)', later: 'var(--muted)', blocked: 'var(--coral)' };

const PATHS = {
  later: <circle cx="12" cy="12" r="8.5" />,
  done: <><circle cx="12" cy="12" r="10" stroke="none" fill="currentColor" /><path d="m7 12.2 3.4 3.3L17.1 8.5" stroke="var(--pw-paper)" stroke-width="2.3" /></>,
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

/** The plan as rows: the steps, plus one extra row when the current step isn't one of them. */
interface Plan {
  rows: string[];
  /** Real steps (the extra row is not one). */
  count: number;
  current: number;
  done: boolean[];
}

function planOf(bar: Bar): Plan | null {
  if (!bar.plan) return null;
  const { steps, currentStep, doneSteps } = bar.plan;
  const named = currentStep !== null && currentStep.trim() ? currentStep : null;
  const at = named === null ? -1 : steps.indexOf(named);
  const current = named === null ? -1 : at < 0 ? steps.length : at;
  const rows = current === steps.length && named !== null ? [...steps, named] : steps;
  if (!rows.length) return null;
  const before = current < 0 || current >= steps.length ? 0 : current;
  const done = rows.map((step, i) => (doneSteps ? i < steps.length && doneSteps.includes(step) : i < before));
  return { rows, count: steps.length, current, done };
}

/** The time, moved on every minute, so the bar fades as its update comes due. */
function useMinute(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

export function ProgressWidget({ bar }: { bar: Bar }) {
  const reports = bar.reports;
  const last = reports[reports.length - 1] as Report | undefined;
  const end = bar.percent ?? last?.at ?? 0;
  const state: State = bar.blocked !== null ? 'blocked' : bar.finished ? 'done' : 'active';
  const plan = useMemo(() => planOf(bar), [bar]);
  // A list with no current step and nothing done is shown as a plain ordered list.
  const listOnly = !!plan && plan.current < 0 && !plan.done.some(Boolean);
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
    return plan.done[i] ? 'done' : i === plan.current ? state : 'later';
  };
  const reportsFor = (i: number) => reports.filter((r) => stepOf(r) === i);
  const sameAt = (r: Report) => reports.filter((x) => x.at === r.at);
  const regression = [...reports].reverse().find((r) => r.delta !== null && r.delta < 0);

  const [selectedIndex, setSelected] = useState<number | null>(null);
  const [chosenStep, setChosenStep] = useState<number | null>(null);
  const [unplaced, setUnplaced] = useState(false);
  const [openIndex, setOpenIndex] = useState<'' | 'all' | 'point'>(kind === 'flat' ? 'point' : '');
  const [expanded, setExpanded] = useState(false);
  // New reports arrive live: when the latest was selected, follow it.
  // Undefined only when there are no reports, which renders before any use.
  const selected = ((selectedIndex !== null && reports[selectedIndex]) || last) as Report;
  const latest = !!last && selected === last && !unplaced;
  const step = unplaced ? chosenStep : selected ? stepOf(selected) : null;

  const widget = useRef<HTMLElement>(null);
  const slider = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const stackButton = useRef<HTMLButtonElement>(null);
  const historyButton = useRef<HTMLButtonElement>(null);
  const firstEntry = useRef<HTMLButtonElement>(null);
  const note = useRef<HTMLElement>(null);
  const drag = useRef<{ id: number; x: number; moving: boolean; overPin: boolean; touch: boolean } | null>(null);
  const dateDrag = useRef<{ id: number; start: number; moving: boolean } | null>(null);
  const reveal = useRef<'' | 'bar' | 'entries' | 'note'>('');
  const colour = saturation(bar, useMinute());

  useEffect(() => {
    // A shape change (one report becoming many, say) starts again at the latest.
    setOpenIndex(kind === 'flat' ? 'point' : '');
  }, [kind]);
  useLayoutEffect(() => {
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
    const current = plan && !listOnly && plan.current >= 0 ? plan.rows[plan.current] : '';
    return (
      <section class={`pw pw--none${rows.length ? '' : ' pw--empty'}`} data-state={state} aria-label="Progress">
        <Head bar={bar} state={state} reason={bar.blocked || current || (state === 'done' ? 'Complete' : '')} hasPlan={rows.length > 0} />
        <div class="pw-track pw-track--simple"><span class="pw-paint"><span class="pw-bar" /><span class="pw-fill" style={{ width: `${end}%` }} /></span></div>
        {plan && (
          <div class="pw-static-plan">
            <strong>Plan</strong><span> · {listOnly ? 'Current step not reported' : `${plan.done.slice(0, plan.count).filter(Boolean).length} of ${plan.count} done`}</span>
            {listOnly
              ? <ol>{plan.rows.map((label, i) => <li key={i}>{label}</li>)}</ol>
              : (
                <ul class="pw-static-steps">
                  {plan.rows.map((label, i) => (
                    <li key={i} class={`pw-row--${stateFor(i)}`} aria-current={plan.current === i && !plan.done[i] ? 'step' : undefined}>
                      <span class="pw-mark"><Glyph name={stateFor(i)} /></span>{label}<span class="pw-sr">, {LABELS[stateFor(i)]}</span>
                    </li>
                  ))}
                </ul>
              )}
          </div>
        )}
        {dueAt !== undefined && <Due at={dueAt} />}
      </section>
    );
  }

  const select = (r: Report | undefined, keep = false) => {
    if (!r) return;
    setUnplaced(false);
    setSelected(r === last ? null : r.index);
    setExpanded(false);
    if (!keep) setOpenIndex(kind === 'flat' ? 'point' : '');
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
    const button = openIndex === 'point' ? stackButton.current : historyButton.current;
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
    const ahead = reports.find((r) => r.at >= p);
    const nearNow = touch && !moving && (dist(last) * width) / 100 < 10;
    const r = nearNow || p >= 99 ? last : observed || (dist(closest) * width) / 100 <= 3 ? closest : (ahead ?? last);
    if (r !== selected || unplaced || openIndex) select(r);
  };
  const interactive = kind === 'normal';
  const onPointerDown = (e: PointerEvent) => {
    if (!e.isPrimary || e.button !== 0 || !interactive) return;
    const rect = track.current!.getBoundingClientRect();
    const overPin = !unplaced && sameAt(selected).length > 1
      && Math.abs(rect.left + (rect.width * selected.at) / 100 - e.clientX) < (e.pointerType === 'mouse' ? 6 : 11);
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
    else scrub(e.clientX, d.touch, d.moving);
    drag.current = null;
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
      (kind === 'flat' ? stackButton.current : slider.current)?.focus();
    }
  };

  // The time strip for reports at the selected point.
  const readDateAt = (x: number) => {
    const rect = strip.current!.getBoundingClientRect();
    const group = sameAt(selected);
    const r = group[Math.min(group.length - 1, Math.max(0, Math.floor(((x - rect.left) / rect.width) * group.length)))];
    if (r !== selected) select(r, true);
  };

  const tone: StepState = step === null ? (latest ? state : 'done') : stateFor(step);
  const group = sameAt(selected);
  const single = kind === 'single';
  const flat = kind === 'flat';
  const hasRows = rows.length > 0;

  // Hero bar.
  const relatedAt = new Set(step === null ? [] : reportsFor(step).map((r) => r.at));
  const dots = [...new Set(reports.map((r) => r.at))].filter((p) => p < end);
  const sliderText = `Update ${selected.index + 1} of ${reports.length}${selected.percent === null ? '' : `, ${pct(selected.percent)} percent`}. ${selected.stage}.${selected.time === null ? '' : ` ${stamp(selected.time)}`}`;

  // Note.
  const s = stateFor(step);
  let headline: string;
  let body: string;
  let context: string;
  if (unplaced) {
    context = LABELS[s];
    headline = step === null ? '' : rows[step];
    body = s === 'later' ? 'This step hasn’t started. Its position will appear with its first linked report.'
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
  const stampHidden = !unplaced && group.length > 1 && ((selected.delta ?? 0) >= 0 || openIndex === 'point');
  const stackHidden = unplaced || group.length < 2 || ((selected.delta ?? 0) < 0 && openIndex !== 'point');
  const noteStepHidden = step === null || unplaced || rows[step] === headline || (step === plan?.current && state === 'active');
  const whenHidden = unplaced || selected.time === null || ((!hasRows) && latest && !flat);
  const reader = [step === null ? '' : rows[step], context, headline, words, unplaced ? '' : stamp(selected.time)].filter(Boolean).join(' ');

  const style = {
    '--focus': ACCENT[tone],
  } as Record<string, string | number>;

  const doneCount = plan ? plan.done.slice(0, plan.count).filter(Boolean).length : 0;
  const reason = single ? bar.blocked || last.stage
    : bar.blocked || (state === 'done' && hasRows ? 'All steps finished' : plan && plan.current >= 0 && !listOnly ? rows[plan.current] : `Updated ${stamp(last.time)}`);

  return (
    <section ref={widget} class={`pw pw--${kind}${hasRows ? '' : ' pw--empty'}`} data-state={state} style={style} aria-label="Progress" onKeyDown={onWidgetKey}>
      <Head bar={bar} state={state} reason={reason} hasPlan={hasRows} />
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
          onPointerCancel={() => { drag.current = null; }}
          onLostPointerCapture={() => { drag.current = null; }}
          onKeyDown={interactive ? onSliderKey : undefined}
        >
          <div class="pw-track" ref={track} aria-hidden="true">
            <span class="pw-paint" data-saturation={colour.toFixed(2)} style={{ filter: colour < 1 ? `saturate(${colour})` : undefined }}>
              <span class="pw-bar" />
              <span class="pw-fill" style={{ width: `${end}%` }} />
              {regression && <span class="pw-drop" style={{ left: `${regression.at}%`, width: `${-(regression.delta ?? 0)}%` }} />}
              {dots.map((p) => (
                <span key={p} class={relatedAt.has(p) ? 'pw-dot pw-dot--related' : 'pw-dot'} style={{ left: `${p}%` }} />
              ))}
              <span class="pw-now" style={{ left: `${end}%` }} />
            </span>
            {!unplaced && <><span class="pw-pin" style={{ left: `${selected.at}%` }} /><span class="pw-stem" style={{ left: `${selected.at}%` }} /></>}
          </div>
        </div>
      </div>
      {single && last.time !== null && <p class="pw-single-time">Updated {stamp(last.time)}</p>}
      {(!single || unplaced || !!body || !!bar.blocked) && (
        <section class="pw-note" ref={note} aria-label="Selected update">
          {!single && <div class="pw-note-head">
            <div class="pw-context">
              <button ref={stackButton} type="button" class="pw-stack" hidden={stackHidden} aria-expanded={openIndex === 'point'} onClick={() => toggleIndex('point')}>
                <Glyph name="stack" />{selected.percent === null ? `${group.length} here` : `${group.length} at ${pct(selected.percent)}%`}<Glyph name="down" class="pw-caret" />
              </button>
              <span class="pw-stamp" hidden={stampHidden || !context}>{context}</span>
            </div>
            <div class="pw-walk">
              <button type="button" aria-label="Previous update" title="Previous update" disabled={!unplaced && selected.index === 0} onClick={() => walk(-1)}><Glyph name="left" /></button>
              <button type="button" class="pw-latest" aria-label="Go to latest update" title="Go to latest update" aria-disabled={latest} onClick={() => select(last)}>{latest ? 'Latest' : 'Now'}</button>
              <button type="button" aria-label="Next update" title="Next update" disabled={latest} onClick={() => walk(1)}><Glyph name="right" /></button>
            </div>
          </div>}
          {single && unplaced && <div class="pw-context pw-context--single"><span class="pw-stamp">{context}</span></div>}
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
          {!(single && !unplaced && !bar.blocked) && <h2 class="pw-headline">{headline}</h2>}
          {body && (
            <p class="pw-copy">
              <span>{words}</span>
              {expandable && <button type="button" class="pw-more" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? 'Less' : 'More'}</button>}
            </p>
          )}
          {previousNote && (
            <button type="button" class="pw-prior" onClick={() => select(previousNote, true)}>
              Read last note{previousNote.time === null ? '' : ` · ${clockFmt.format(previousNote.time)}`}
            </button>
          )}
          {!whenHidden && !single && <time class="pw-when">{latest ? 'Latest update' : `Update ${selected.index + 1} of ${reports.length}`} · {stamp(selected.time)}</time>}
        </section>
      )}
      {(!single || hasRows) && (
        <div class="pw-rail">
          {hasRows && <strong class="pw-count">Plan <span>· {doneCount} of {plan!.count} done</span></strong>}
          {regression && !single && (
            <button type="button" class="pw-loss" aria-pressed={lossOn} title={lossOn ? 'Back to latest' : 'Why did progress drop?'} aria-label={lossOn ? 'Back to latest' : `Why did progress drop ${amount(regression.delta ?? 0)}%?`}
              onClick={() => { select(lossOn ? last : regression); reveal.current = 'bar'; }}>
              <Glyph name="fall" />{amount(regression.delta ?? 0)}%
            </button>
          )}
          {!single && !flat && (
            <button ref={historyButton} type="button" class="pw-history" aria-expanded={openIndex === 'all'} aria-label={`All ${reports.length} updates`} onClick={() => toggleIndex('all')}>
              {reports.length} updates<Glyph name="down" class="pw-caret" />
            </button>
          )}
        </div>
      )}
      {hasRows && (
        <div class="pw-plan" role="group" aria-label="Plan">
          {rows.map((label, i) => (
            <StepRow key={i} label={label} index={i} state={stateFor(i)} on={step === i} current={plan!.current === i && !plan!.done[i]}
              points={reportsFor(i)} selected={unplaced ? null : selected} observed={observed} plan={plan!}
              onChoose={(clientX, onPath, rowWidth, left) => {
                const group = reportsFor(i);
                if (observed && onPath && group.length) {
                  const p = ((clientX - left) * 100) / rowWidth;
                  const nearest = group.reduce((x, y) => (Math.abs(y.at - p) <= Math.abs(x.at - p) ? y : x));
                  if ((Math.abs(nearest.at - p) * rowWidth) / 100 < 8) select(nearest);
                  else chooseStep(i);
                } else chooseStep(i);
                reveal.current = 'bar';
              }} />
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
        <section class="pw-log" aria-labelledby="pw-log-title">
          <div class="pw-log-head">
            <strong id="pw-log-title">All updates</strong>
            <button type="button" aria-label="Close updates" onClick={closeIndex}><Glyph name="close" /></button>
          </div>
          {[...reports].reverse().map((r, i) => (
            <button key={r.index} ref={i === 0 ? firstEntry : undefined} type="button"
              class={r.delta !== null && r.delta < 0 ? 'pw-entry pw-entry--loss' : 'pw-entry'} aria-pressed={r === selected && !unplaced}
              onClick={() => { select(r); slider.current?.focus({ preventScroll: true }); reveal.current = 'bar'; }}>
              <time>{r.time === null ? '' : dateFmt.format(r.time)}</time>
              <span>{r.stage}{r.delta !== null && r.delta < 0 && <em>{amount(r.delta)}%</em>}</span>
              <b>{r.percent === null ? '' : `${pct(r.percent)}%`}</b>
            </button>
          ))}
        </section>
      )}
      {(interactive || dueAt !== undefined) && (
        <footer class="pw-foot">
          {interactive && <span class="pw-hint"><Glyph name="scrub" />{hasRows ? 'Drag the bar or tap a step' : 'Drag the bar to read updates'}</span>}
          {dueAt !== undefined && <DueText at={dueAt} />}
        </footer>
      )}
      <div class="pw-sr" role="status" aria-atomic="true">{reader}</div>
    </section>
  );
}

function DueText({ at }: { at: number }) {
  return <span class="pw-due"><Glyph name="time" />Next update by {new Date(at).toDateString() === new Date().toDateString() ? clockFmt.format(at) : stampFmt.format(at)}</span>;
}
function Due({ at }: { at: number }) {
  return <footer class="pw-foot"><DueText at={at} /></footer>;
}

function Head({ bar, state, reason, hasPlan }: { bar: Bar; state: State; reason: string; hasPlan: boolean }) {
  const label = state === 'done' ? 'Complete' : LABELS[state];
  return (
    <div class="pw-head">
      <p class="pw-status">
        <strong>{!(state === 'active' && hasPlan) && <Glyph name={state} />}{label}</strong>
        {reason && <span class="pw-reason">{reason}</span>}
      </p>
      <div class="pw-percent" role="progressbar" aria-label="Current progress" aria-valuemin={0} aria-valuemax={100}
        aria-valuenow={bar.percent ?? undefined} aria-valuetext={bar.percent === null ? 'Progress unavailable' : `${pct(bar.percent)}%`}>
        {bar.percent === null ? '—' : <>{pct(bar.percent)}<span>%</span></>}
      </div>
    </div>
  );
}

function StepRow(p: {
  label: string;
  index: number;
  state: StepState;
  on: boolean;
  current: boolean;
  points: Report[];
  selected: Report | null;
  observed: boolean;
  plan: Plan;
  onChoose: (clientX: number, onPath: boolean, width: number, left: number) => void;
}) {
  const path = useRef<HTMLSpanElement>(null);
  // Positions (`at`) draw the points; only reported percentages are written as text.
  const values = [...new Set(p.points.map((r) => r.at))];
  const known = [...new Set(p.points.flatMap((r) => (r.percent === null ? [] : [r.percent])))];
  const written = (r: Report | undefined) => (r && r.percent !== null ? `${pct(r.percent)}%` : '');
  const reports = p.points.length === 1 ? '1 report' : `${p.points.length} reports`;
  let caption: string = LABELS[p.state];
  let desc = '';
  if (p.observed) {
    desc = !p.points.length ? 'No linked reports' : known.length ? `Reported at ${known.map(pct).join('%, ')}%` : reports;
    caption = p.points.length
      ? (p.on && p.selected ? written(p.selected) || reports : p.points.length === 1 ? written(p.points[0]) || reports : reports)
      : p.state === 'done' ? 'No report' : LABELS[p.state];
  } else if (p.points.length) {
    const now = written(p.points[p.points.length - 1]);
    desc = now ? `at ${now}` : '';
    caption = now ? `Now · ${now}` : 'Now';
  } else if (p.state === 'later' && p.index === p.plan.current + 1 && p.plan.current >= 0) caption = 'Next';
  const shown = p.observed ? values : values.slice(0, 1);
  const mark: IconName = p.state;
  return (
    <button type="button" class={`pw-row pw-row--${p.state}`} aria-pressed={p.on} aria-current={p.current ? 'step' : undefined}
      aria-label={[p.label, LABELS[p.state], desc].filter(Boolean).join(', ')}
      onClick={(e) => {
        const a = path.current?.getBoundingClientRect();
        const onPath = !!a && !!a.width && e.detail > 0 && Math.abs(e.clientY - a.top - a.height / 2) < 10;
        p.onChoose(e.clientX, onPath, a?.width ?? 0, a?.left ?? 0);
      }}>
      <span class="pw-label"><span class="pw-mark"><Glyph name={mark} /></span>{p.label}</span>
      <span class="pw-place" aria-hidden="true">{caption}</span>
      <span class="pw-path" aria-hidden="true" ref={path}>
        {shown.map((at) => (
          <span key={at} class={`pw-point${p.on && p.selected?.at === at ? ' pw-point--chosen' : ''}${p.observed ? '' : ' pw-point--now'}`} style={{ left: `${at}%` }} />
        ))}
      </span>
    </button>
  );
}
