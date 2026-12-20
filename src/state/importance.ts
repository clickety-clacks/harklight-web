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

/** Open: not answered (an answer on its way counts), not closed, not Progress. */
export function isWaiting(s: State, key: string): boolean {
  const m = s.messages.get(key);
  const answer = s.answers.get(key);
  return !!m && m.terminal === null && !inReplied(s, key) && !isProgress(m.payload) &&
    !(answer?.state === 'sending' && !answer.seen);
}

/** Whether the person can mark this message at all. */
function markable(s: State, key: string): boolean {
  return s.importanceFeedback && !s.messages.get(key)?.v2?.shared && isWaiting(s, key);
}

/** A mark with its Undo, or the control, and how the last tap on it stands. */
export interface ImportanceLine {
  line: ImportanceMark | 'offer';
  write?: 'sending' | 'failed';
}

function lineFor(s: State, key: string, offered: boolean): ImportanceLine | undefined {
  if (!markable(s, key)) return;
  const line = s.messages.get(key)!.v2?.importanceMark ?? (offered ? 'offer' as const : undefined);
  return line && { line, write: s.markWrites.get(key) };
}

/** What a list row's priority line carries, where the control is Not pressing. */
export function rowImportance(s: State, key: string, priority: string | null): ImportanceLine | undefined {
  const high = (priority === 'high' || priority === 'urgent') && s.messages.get(key)?.payload.alarm !== true;
  return lineFor(s, key, high);
}

/** The same for the message's own view, where the control is Buried. */
export function viewImportance(
  s: State, key: string, priority: string | null, context: OpenContext | undefined,
): ImportanceLine | undefined {
  const buried = priority === null && s.messages.get(key)?.payload.alarm !== true &&
    context?.via === 'list' && context.order === 'priority' && context.waiting_above >= 3;
  return lineFor(s, key, buried);
}

/** The context of a message reached from a list showing `keys` in `order`. */
export function listContext(s: State, keys: string[], key: string, order: ListOrder): OpenContext {
  const at = keys.indexOf(key);
  if (at < 0) return { via: 'other' };
  return { via: 'list', order, position: at + 1, waiting_above: keys.slice(0, at).filter((k) => isWaiting(s, k)).length };
}
