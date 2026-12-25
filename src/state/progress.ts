// The Progress page's bars: one per Progress message still on screen. A bar
// is drawn in segments, one per update, as the Server lists them in
// `progress.segments`. An update that moves a bar backwards compresses the
// bar: every segment is kept and all are scaled together to fit the new
// value, since those updates still happened and only the estimate changed.
// As a bar nears its next-update due time it fades: over the last quarter of
// the time between its latest update and that due time its colours lose
// saturation, reaching grey at the due time and staying grey after it.

import { RawNumber } from './json';
import { isProgress, personSeen, postedAt, progressDismissed, progressFinished } from './message';
import type { State } from './store';
import type { HeldMessage, Json, JsonObject } from './types';

export interface Segment {
  stage: string;
  note: string;
  /** Percentage points this update contributes after any backward scaling. */
  width: number;
}

/** One report (update) as the Progress detail navigates it, in arrival order. */
export interface Report {
  index: number;
  /** The percent the report gave; null for older entries that only carry a width. */
  percent: number | null;
  /** Where the report sits on the 0–100 bar: its percent, else the end of its drawn segment. */
  at: number;
  /** Change from the previous report; null when unknown. */
  delta: number | null;
  /** When it was sent; null when unknown. */
  time: number | null;
  stage: string;
  note: string;
  /** The plan step the Server recorded as current when the report arrived, if any. */
  step: string | null;
}

export interface Bar {
  key: string;
  message: HeldMessage;
  /** 0–100, or null when the Progress cannot be read. */
  percent: number | null;
  segments: Segment[];
  /** Every report, oldest first, for the Progress detail. */
  reports: Report[];
  /** The latest update's words: its stage and note. */
  update: string;
  blocked: string | null;
  /** doneSteps is null when the Server gives none: clients then guess from order. */
  plan: { steps: string[]; currentStep: string | null; doneSteps: string[] | null } | null;
  finished: boolean;
  seen: boolean;
  /** When the latest update was made, for "most recently updated". */
  updatedAt: number | null;
  /** When the next update is due: the Server's, else a day after the latest update. */
  dueAt: number | null;
  level: number;
  score: number;
}

const LEVEL = { now: 3, high: 2, normal: 1, low: 0 } as const;

const num = (v: Json | undefined): number =>
  v instanceof RawNumber ? Number(v.text) : typeof v === 'number' ? v : NaN;
const isObject = (v: Json | undefined): v is JsonObject =>
  !!v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof RawNumber);

const isString = (v: Json): v is string => typeof v === 'string';

/** Segments as drawn: one per update, all scaled together when the bar moved backwards. */
export function drawnSegments(progress: Json | undefined): { percent: number | null; segments: Segment[] } {
  if (!isObject(progress)) return { percent: null, segments: [] };
  const raw = num(progress.percent);
  const percent = Number.isFinite(raw) ? Math.min(100, Math.max(0, raw)) : null;
  let segments: Segment[] = [];
  let total = 0;
  const listed = (Array.isArray(progress.segments) ? progress.segments : []).filter(isObject);
  const stageOf = (s: JsonObject) => (typeof s.stage === 'string' ? s.stage : '');
  const segment = (s: JsonObject, width: number): Segment =>
    ({ stage: stageOf(s), note: typeof s.note === 'string' ? s.note.trim() : '', width });
  if (listed.length && listed.every((s) => num(s.reported_percent) >= 0)) {
    // Each update's own percent: drawn from the sequence, never from the
    // stored widths, which older agent CLIs trimmed on a backwards update.
    for (const s of listed) {
      const reported = Math.min(100, num(s.reported_percent));
      if (reported >= total) segments.push(segment(s, reported - total));
      else {
        const scale = total > 0 ? reported / total : 0;
        segments = segments.map((x) => ({ ...x, width: x.width * scale }));
        segments.push(segment(s, 0));
      }
      total = reported;
    }
  } else {
    for (const s of listed) {
      const width = num(s.width);
      if (!(width >= 0)) continue;
      segments.push(segment(s, width));
      total += width;
    }
  }
  const value = percent ?? 100;
  if (total - value > 0.000001) {
    // Backwards: keep every update, shrunk in proportion to fit the new value.
    const scale = value / total;
    segments = segments.map((s) => ({ ...s, width: s.width * scale }));
    total = value;
  }
  // The Server's segments may not reach the current value (an older Server
  // sends one segment): the rest is drawn as the latest update's.
  if (percent !== null && percent - total > 0.000001) {
    segments.push(segment(progress, percent - total));
  }
  return { percent, segments };
}

const clamp = (n: number) => Math.min(100, Math.max(0, n));
const timeOf = (v: Json | undefined): number | null => {
  if (typeof v !== 'string') return null;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : t;
};

/** The step label the Server stamped on a report when it arrived: the segment's
 * `step` (with its `plan_revision`). Absent on older reports and unlinked ones. */
export function stepSnapshot(s: JsonObject): string | null {
  return typeof s.step === 'string' && s.step.trim() ? s.step : null;
}

/**
 * Every report in arrival order. Reports with `reported_percent` keep their
 * own percent, change and time; older entries with only a width are placed at
 * the end of their drawn segment, with no percent, change or time. When the
 * Server's segments stop short of the current value (an older Server sends
 * one), the latest update is one more report at the current value.
 */
export function reportsOf(progress: Json | undefined, drawn: Segment[], percent: number | null, updated: number | null): Report[] {
  if (!isObject(progress)) return [];
  const listed = (Array.isArray(progress.segments) ? progress.segments : []).filter(isObject);
  const text = (v: Json | undefined) => (typeof v === 'string' ? v.trim() : '');
  const out: Report[] = [];
  if (listed.length && listed.every((s) => num(s.reported_percent) >= 0)) {
    let previous: number | null = null;
    for (const s of listed) {
      const p = clamp(num(s.reported_percent));
      const given = num(s.delta);
      out.push({
        index: out.length, percent: p, at: p,
        delta: previous === null ? (Number.isFinite(given) ? given : p) : p - previous,
        time: timeOf(s.visit_at), stage: text(s.stage), note: text(s.note), step: stepSnapshot(s),
      });
      previous = p;
    }
  } else {
    // Width-only entries: navigate by the drawn segment and leave the rest unknown.
    let end = 0;
    const usable = listed.filter((s) => num(s.width) >= 0);
    usable.forEach((s, i) => {
      end += drawn[i]?.width ?? 0;
      out.push({ index: out.length, percent: null, at: clamp(end), delta: null, time: timeOf(s.visit_at), stage: text(s.stage), note: text(s.note), step: stepSnapshot(s) });
    });
  }
  const last = out[out.length - 1];
  if (percent !== null && (!last || percent - last.at > 0.000001)) {
    out.push({
      index: out.length, percent, at: percent,
      delta: last ? (last.percent === null ? null : percent - last.percent) : percent,
      time: updated, stage: text(progress.stage), note: text(progress.note), step: null,
    });
  } else if (last && last.time === null && last.percent !== null && out.length === listed.length) {
    // The latest report's time is the bar's update time when the segment has none.
    last.time = updated;
  }
  return out;
}

function updateText(progress: Json | undefined): string {
  if (!isObject(progress)) return '';
  const stage = typeof progress.stage === 'string' ? progress.stage.trim() : '';
  const note = typeof progress.note === 'string' ? progress.note.trim() : '';
  return stage && note ? `${stage} — ${note}` : stage || note;
}

function updatedAt(m: HeldMessage): number | null {
  if (m.v2?.progressUpdatedAt !== undefined) return m.v2.progressUpdatedAt;
  const p = m.payload.progress;
  if (isObject(p) && typeof p.updated_at === 'string') {
    const t = Date.parse(p.updated_at);
    if (!Number.isNaN(t)) return t;
  }
  return postedAt(m);
}

const DAY = 86_400_000;

function dueAt(m: HeldMessage, updated: number | null): number | null {
  return m.v2?.progressDueAt ?? (updated === null ? null : updated + DAY);
}

/**
 * How much colour a bar keeps at `now`: 1 until the last quarter of the time
 * from its latest update to its due time, then down to 0 (grey) at the due
 * time, and 0 after it.
 */
export function saturation(bar: Pick<Bar, 'updatedAt' | 'dueAt'>, now: number): number {
  if (bar.updatedAt === null || bar.dueAt === null) return 1;
  const span = bar.dueAt - bar.updatedAt;
  if (span <= 0) return now >= bar.dueAt ? 0 : 1;
  const fadeFrom = bar.dueAt - span / 4;
  if (now <= fadeFrom) return 1;
  if (now >= bar.dueAt) return 0;
  return (bar.dueAt - now) / (bar.dueAt - fadeFrom);
}

const barsOf = new WeakMap<HeldMessage, Bar>();

export function barOf(key: string, m: HeldMessage): Bar {
  const held = barsOf.get(m);
  if (held && held.key === key) return held;
  const progress = m.payload.progress;
  const { percent, segments } = drawnSegments(progress);
  const plan = isObject(progress) && isObject(progress.plan) ? progress.plan : null;
  const updated = updatedAt(m);
  const bar: Bar = {
    key,
    message: m,
    percent,
    segments,
    reports: reportsOf(progress, segments, percent, updated),
    update: updateText(progress),
    blocked: isObject(progress) && typeof progress.blocked === 'string' ? progress.blocked : null,
    plan: plan && {
      steps: Array.isArray(plan.steps) ? plan.steps.filter(isString) : [],
      doneSteps: Array.isArray(plan.done_steps) ? plan.done_steps.filter(isString) : null,
      currentStep: typeof plan.current_step === 'string' ? plan.current_step : null,
    },
    finished: progressFinished(m.payload) || percent === 100,
    // Shared (group) items are outside Seen in this version.
    seen: personSeen(m) || !!m.v2?.shared,
    updatedAt: updated,
    dueAt: dueAt(m, updated),
    level: LEVEL[m.v2?.level ?? 'normal'],
    score: m.v2?.score ?? 0,
  };
  barsOf.set(m, bar);
  return bar;
}

/** Bars still on the Progress page: Progress not cleared, not retracted and not replaced. */
export function progressBars(s: State): Bar[] {
  const out: Bar[] = [];
  for (const [key, m] of s.messages) {
    if (!isProgress(m.payload) || progressDismissed(m)) continue;
    if (m.terminal?.retracted || m.terminal?.state === 'superseded') continue;
    out.push(barOf(key, m));
  }
  return out;
}

const byUpdate = (a: Bar, b: Bar) => (b.updatedAt ?? -Infinity) - (a.updatedAt ?? -Infinity) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);

/** The page's order: unseen first, then by priority, newest update first within that. */
export function pageOrder(bars: Bar[]): Bar[] {
  return [...bars].sort((a, b) => Number(a.seen) - Number(b.seen) || b.level - a.level || b.score - a.score || byUpdate(a, b));
}

/** The bar updated most recently, which the main list's Progress entry shows. */
export function latestBar(bars: Bar[]): Bar | undefined {
  return [...bars].sort(byUpdate)[0];
}

/** Keeps the bar list's identity while no bar changed, so memoised views skip work. */
export function createBarSelector() {
  let previous: Bar[] = [];
  return (s: State) => {
    const next = progressBars(s);
    if (next.length === previous.length && next.every((b, i) => b === previous[i])) return previous;
    previous = next;
    return next;
  };
}
