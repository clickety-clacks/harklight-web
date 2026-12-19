// "Not pressing" and "Buried": the rules for when each is offered, and the
// context sent with a tap or an open. Only for an account whose GET /v2/me
// carries features.importance_feedback.

import { inReplied, type ListOrder } from './inbox';
import { isProgress } from './message';
import type { State } from './store';

/** The one place the Buried control's word is written. */
export const BURIED_LABEL = 'Buried';

export type ImportanceMark = 'not_pressing' | 'buried';

/** How the person got to a message. */
export type OpenContext =
  | { via: 'list'; order: ListOrder; position: number; waiting_above: number }
  | { via: 'notification' | 'agent' | 'other' };

export const MARKED_LABEL: Record<ImportanceMark, string> = {
  not_pressing: 'Marked not pressing',
  buried: `Marked ${BURIED_LABEL.toLowerCase()}`,
};

/** Open: not answered, not closed, not Progress. */
export function isWaiting(s: State, key: string): boolean {
  const m = s.messages.get(key);
  return !!m && m.terminal === null && !inReplied(s, key) && !isProgress(m.payload);
}

/** The message's mark, with a tap still on its way taken as made. */
export function markOn(s: State, key: string): ImportanceMark | undefined {
  const pending = s.markPending.get(key);
  if (pending) return pending.mark === 'none' ? undefined : pending.mark;
  return s.messages.get(key)?.v2?.importanceMark;
}

/** The High or Urgent mark to draw, which a tap changes before the Server answers. */
export function shownPriority<P>(s: State, key: string, priority: P): P | 'high' | null {
  if (!s.importanceFeedback) return priority;
  const pending = s.markPending.get(key)?.mark;
  return pending === 'not_pressing' ? null : pending === 'buried' ? 'high' : priority;
}

/** Whether the person can mark this message at all. */
function markable(s: State, key: string): boolean {
  return s.importanceFeedback && !s.messages.get(key)?.v2?.shared && isWaiting(s, key);
}

/** What a list row's priority line carries: the mark with its Undo, the Not pressing control, or nothing. */
export function rowImportance(s: State, key: string, priority: string | null): ImportanceMark | 'offer' | undefined {
  if (!markable(s, key)) return;
  const high = (priority === 'high' || priority === 'urgent') && s.messages.get(key)!.payload.alarm !== true;
  return markOn(s, key) ?? (high ? 'offer' : undefined);
}

/** The same for the message's own view, where the control is Buried. */
export function viewImportance(
  s: State, key: string, priority: string | null, context: OpenContext | undefined,
): ImportanceMark | 'offer' | undefined {
  if (!markable(s, key)) return;
  const mark = markOn(s, key);
  if (mark) return mark;
  const buried = priority === null && s.messages.get(key)!.payload.alarm !== true &&
    context?.via === 'list' && context.order === 'priority' && context.waiting_above >= 3;
  return buried ? 'offer' : undefined;
}

/** The context of a message reached from a list showing `keys` in `order`. */
export function listContext(s: State, keys: string[], key: string, order: ListOrder): OpenContext {
  const at = keys.indexOf(key);
  if (at < 0) return { via: 'other' };
  return { via: 'list', order, position: at + 1, waiting_above: keys.slice(0, at).filter((k) => isWaiting(s, k)).length };
}
