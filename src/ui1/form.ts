// A custom answer form's draft and the answer it composes, following the
// iPhone app: every choice input needs a selection, every point input needs a
// point, and at least one field must carry content.

type Obj = Record<string, unknown>;

export interface Action {
  id: string;
  label: string;
  kind: 'value' | 'text';
  value?: unknown;
  illustration?: string;
}

export type Input =
  | { kind: 'response'; id: string; label: string; actions: Action[] }
  | { kind: 'text'; id: string; label: string }
  | { kind: 'point'; id: string; label: string; illustration: string };

export interface Point {
  x: number;
  y: number;
}

/** What the person has entered so far. */
export interface Draft {
  /** response input id -> selected action id */
  selected: Record<string, string | undefined>;
  /** response input id + action id -> typed text for a text action */
  actionText: Record<string, string>;
  /** text input id -> typed text */
  text: Record<string, string>;
  /** point input id -> point */
  points: Record<string, Point | undefined>;
  /** response input id -> the person's note on its picked value action */
  notes?: Record<string, string>;
}

export function emptyDraft(): Draft {
  return { selected: {}, actionText: {}, text: {}, points: {} };
}

/** A response input's note on its picked value action, when it has content. */
export function noteOf(input: Input, draft: Draft): string | undefined {
  if (input.kind !== 'response') return undefined;
  const action = input.actions.find((a) => a.id === draft.selected[input.id]);
  const note = action?.kind === 'value' ? draft.notes?.[input.id]?.trim() : undefined;
  return note ? note : undefined;
}

export const actionTextKey = (inputId: string, actionId: string) => `${inputId}\u0000${actionId}`;

export function inputsOf(doc: Obj): Input[] {
  return doc.inputs as Input[];
}

/** One input's contribution, or undefined when it is not answered yet. */
function contribution(input: Input, draft: Draft): unknown {
  switch (input.kind) {
    case 'response': {
      const id = draft.selected[input.id];
      const action = input.actions.find((a) => a.id === id);
      if (!action) return undefined;
      return action.kind === 'value' ? action.value : (draft.actionText[actionTextKey(input.id, action.id)] ?? '');
    }
    case 'text':
      return draft.text[input.id] ?? '';
    case 'point': {
      const p = draft.points[input.id];
      return p ? { x: p.x, y: p.y } : undefined;
    }
  }
}

function evaluate(c: Obj, values: Map<string, unknown>): unknown {
  switch (c.kind) {
    case 'literal':
      return c.value;
    case 'input':
      return values.get(c.id as string);
    case 'array':
      return (c.items as Obj[]).map((i) => evaluate(i, values));
    case 'object': {
      const out: Record<string, unknown> = Object.create(null);
      for (const m of c.members as Obj[]) out[m.name as string] = evaluate(m.value as Obj, values);
      return out;
    }
  }
  return null;
}

/** Content is any character that is not Unicode White_Space, as the app tests. */
const hasContent = (s: string) => /\P{White_Space}/u.test(s);

export type Composed = { ok: true; answer: unknown } | { ok: false; reason: 'incomplete' };

export function compose(doc: Obj, draft: Draft): Composed {
  const inputs = inputsOf(doc);
  const values = new Map<string, unknown>();
  let content = false;
  for (const input of inputs) {
    const v = contribution(input, draft);
    if (v === undefined) return { ok: false, reason: 'incomplete' };
    values.set(input.id, v);
    if (input.kind === 'point') content = true;
    if (input.kind === 'text' && hasContent(v as string)) content = true;
    if (input.kind === 'response') {
      const action = input.actions.find((a) => a.id === draft.selected[input.id])!;
      if (action.kind === 'value' || hasContent(v as string)) content = true;
    }
  }
  if (!content) return { ok: false, reason: 'incomplete' };
  const answer = evaluate((doc.submission as Obj).result as Obj, values);
  return { ok: true, answer };
}

/** One answered input, as the answered card shows it: its label when the form
 * has several inputs, the answer's line, and the picked action when it is one. */
export interface SummaryPart {
  input: Input;
  heading: string | null;
  line: string;
  action?: Action;
  /** The person's note on the picked action. */
  note?: string;
}

/** Each input's answer, labelled when there are several, as the app
 * summarizes a sent answer. */
export function summaryParts(doc: Obj, draft: Draft): SummaryPart[] {
  const inputs = inputsOf(doc);
  const parts: SummaryPart[] = [];
  for (const input of inputs) {
    let line: string | null = null;
    let picked: Action | undefined;
    if (input.kind === 'response') {
      picked = input.actions.find((a) => a.id === draft.selected[input.id]);
      if (picked) line = picked.kind === 'value' ? picked.label : (draft.actionText[actionTextKey(input.id, picked.id)] ?? '');
    } else if (input.kind === 'text') {
      const t = draft.text[input.id] ?? '';
      if (t !== '') line = t;
    } else {
      const p = draft.points[input.id];
      if (p) line = `Horizontal ${p.x}, vertical ${p.y}`;
    }
    if (line === null) continue;
    const note = noteOf(input, draft);
    parts.push({ input, heading: inputs.length > 1 && input.label !== 'Response' ? input.label : null, line, ...(picked ? { action: picked } : {}), ...(note ? { note } : {}) });
  }
  return parts;
}

/** The answered card's text: each input's answer, labelled when there are
 * several, as the app summarizes a sent answer. */
export function summarize(doc: Obj, draft: Draft): string {
  return summaryParts(doc, draft)
    .map((p) => (p.heading ? `${p.heading}\n${p.line}` : p.line))
    .join('\n');
}

/** One input's part of a sent answer, as the Server takes and serves it. */
export interface Selection {
  input: string;
  action?: string;
  text?: string;
  point?: Point;
  /** The person's note on the picked action. */
  note?: string;
}

/** The selections a sent answer carries: each input and what it produced,
 * the same values the result was composed from. */
export function selectionsOf(doc: Obj, draft: Draft): Selection[] {
  const out: Selection[] = [];
  for (const input of inputsOf(doc)) {
    if (input.kind === 'response') {
      const action = input.actions.find((a) => a.id === draft.selected[input.id]);
      if (!action) continue;
      out.push(
        action.kind === 'text'
          ? { input: input.id, action: action.id, text: draft.actionText[actionTextKey(input.id, action.id)] ?? '' }
          : { input: input.id, action: action.id },
      );
      const note = noteOf(input, draft);
      if (note) out[out.length - 1].note = note;
    } else if (input.kind === 'text') {
      out.push({ input: input.id, text: draft.text[input.id] ?? '' });
    } else {
      const p = draft.points[input.id];
      if (p) out.push({ input: input.id, point: { x: p.x, y: p.y } });
    }
  }
  return out;
}

/** The draft served selections describe, or null when any of them names an
 * input or action this form does not have, or misses what its input needs. */
export function draftFromSelections(doc: Obj, selections: Selection[]): Draft | null {
  if (selections.length === 0) return null;
  const inputs = inputsOf(doc);
  const draft = emptyDraft();
  for (const s of selections) {
    const input = inputs.find((i) => i.id === s.input);
    if (!input) return null;
    if (input.kind === 'response') {
      const action = input.actions.find((a) => a.id === s.action);
      if (!action) return null;
      draft.selected[input.id] = action.id;
      if (action.kind === 'text') draft.actionText[actionTextKey(input.id, action.id)] = s.text ?? '';
      else if (s.note) draft.notes = { ...draft.notes, [input.id]: s.note };
    } else if (input.kind === 'text') {
      draft.text[input.id] = s.text ?? '';
    } else {
      if (!s.point) return null;
      draft.points[input.id] = { x: s.point.x, y: s.point.y };
    }
  }
  return draft;
}

/** Map a pointer position inside the drawing to the app's 0..1000 grid. */
export function toPoint(px: number, py: number, rect: { left: number; top: number; width: number; height: number }): Point {
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  const u = clamp((px - rect.left) / rect.width);
  const v = clamp((py - rect.top) / rect.height);
  return { x: Math.floor(1000 * u + 0.5), y: Math.floor(1000 * v + 0.5) };
}

/** The terminal scene for a closed message: by state, else `resolved`. */
export function terminalScene(doc: Obj, state: string): Obj {
  const byState = doc.resolvedByState as Obj | undefined;
  return ((byState && (byState[state] as Obj)) ?? doc.resolved) as Obj;
}

