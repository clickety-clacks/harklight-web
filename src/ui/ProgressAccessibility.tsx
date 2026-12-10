import { useId } from 'preact/hooks';
import { chatTime, fyiSeen, senderLabel, title, viaSuffix } from '../state/message';
import { barOf } from '../state/progress';
import { keyOf, type HeldMessage } from '../state/types';
import { markOf, v2Unread } from '../v2/model';

/** Identity/status name, separate from the changing progress description. */
export function progressName(m: HeldMessage, options: { seen?: boolean; unread?: boolean; failed?: boolean } = {}): string {
  const priority = m.payload.alarm === true ? 'alarm' : markOf(m.v2?.level ?? null, m.v2?.score ?? null);
  const terminal = m.terminal;
  return [senderLabel(m) + viaSuffix(senderLabel(m), m.v2?.via), title(m),
    (options.unread ?? v2Unread(m, undefined)) && 'Unread chat reply',
    (options.seen ?? fyiSeen(m)) && 'Seen',
    priority === 'alarm' ? 'Alarm' : priority === 'urgent' ? 'Urgent' : priority === 'high' ? 'High priority' : null,
    terminal?.retracted ? 'Retracted' : terminal?.state === 'expired' ? 'Expired' : terminal?.state === 'cleared' ? 'Cleared' : terminal ? 'Answered' : null,
    options.failed && "Couldn't send",
  ].filter(Boolean).join(' · ');
}

export function useProgressDescription(m: HeldMessage | undefined) {
  const id = useId();
  const bar = m ? barOf(keyOf(m), m) : null;
  return { id, description: bar && <span id={id} class="visually-hidden">
    {bar.percent === null ? 'Progress unavailable' : `${Math.round(bar.percent)}%`}
    {bar.update && ` · ${bar.update}`}
    {bar.updatedAt !== null && ` · Updated ${chatTime(bar.updatedAt)}`}
  </span> };
}
