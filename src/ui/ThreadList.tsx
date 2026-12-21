import { useLayoutEffect, useRef } from 'preact/hooks';
import { Markdown } from './Markdown';
import { MessageRowByline, MessageRowMark, MessageRowPreview } from './MessageRowParts';
import type { HeldMessage } from '../state/types';
import { postedAt, title, personSeen, isFyi, fyiSeen, messageType } from '../state/message';

export interface ThreadScope { sender: string; name: string }

export function threadMembers(messages: Map<string, HeldMessage>, scope: ThreadScope) {
  return [...messages].filter(([, m]) => m.sender_id === scope.sender && m.v2?.thread === scope.name)
    .sort((a, b) => (postedAt(b[1]) ?? 0) - (postedAt(a[1]) ?? 0) || a[0].localeCompare(b[0]));
}

function memberStatus(m: HeldMessage): string {
  const terminal = m.terminal;
  if (terminal?.outcome?.kind === 'seen' || fyiSeen(m)) return 'Acknowledged';
  if (terminal) {
    if (terminal.state === 'answered') {
      const outcome = terminal.outcome;
      const answer = outcome?.text ?? outcome?.choice?.label;
      return answer ? `Answered · ${answer}` : 'Answered';
    }
    if (terminal.state === 'no_comment') return 'No comment';
    return terminal.state[0].toUpperCase() + terminal.state.slice(1);
  }
  if (isFyi(m.payload)) return personSeen(m) ? 'FYI' : 'New · FYI';
  return personSeen(m) ? 'Needs an answer' : 'New · Needs an answer';
}

/** Only adjacent identical asks share a heading; send order always wins. */
export function ThreadList(p: { scope: ThreadScope; active: boolean; focusMember: boolean; morePages: boolean; messages: Map<string, HeldMessage>; selected: string | null; open: (key: string) => void; back: () => void; backLabel: string }) {
  const list = useRef<HTMLElement>(null);
  const available = !!p.selected && p.messages.has(p.selected);
  useLayoutEffect(() => {
    if (!p.active) return;
    const member = list.current?.querySelector<HTMLElement>('[aria-current=true]');
    if (member) {
      const bounds = member.getBoundingClientRect();
      const view = list.current!.getBoundingClientRect();
      const header = list.current!.querySelector('header')!.getBoundingClientRect();
      if (bounds.top < header.bottom || bounds.bottom > view.bottom) {
        list.current!.scrollTop += bounds.top - header.bottom - 12;
      }
      if (p.focusMember) member.focus({ preventScroll: true });
    }
  }, [p.selected, p.active, p.focusMember, available, p.morePages]);
  const members = threadMembers(p.messages, p.scope);
  // Dashes are allowed in opaque IDs, but only hex digits count toward 16.
  // Trim whitespace/newlines for classification; display readable names as supplied.
  const id = p.scope.name.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, '');
  const opaque = /^[0-9a-f-]+$/i.test(id)
    && id.replace(/-/g, '').length >= 16;
  const oldestTitle = members.at(-1)?.[1].payload.title;
  const heading = !opaque && p.scope.name ? p.scope.name
    : (typeof oldestTitle === 'string' && oldestTitle) || 'Thread';
  const groups: { ask?: string; members: typeof members }[] = [];
  for (const member of members) {
    const ask = member[1].v2?.ask;
    const last = groups.at(-1);
    if (ask !== undefined && last?.ask === ask) last.members.push(member);
    else groups.push({ ask, members: [member] });
  }
  return <aside ref={list} class="thread-list" aria-label="Thread">
    <header><button type="button" class="btn" onClick={p.back}>‹ {p.backLabel}</button><h2>{heading}</h2><small>Thread · {members.length} messages</small></header>
    {/* The oldest member anchors each group while newer rows are prepended. */}
    <ol class="thread-timeline">{groups.map(group => <li class="thread-exchange" key={group.members.at(-1)![0]}>
      {group.ask !== undefined && <blockquote class="thread-request">{group.ask}</blockquote>}
      <ol class={group.ask !== undefined ? 'thread-results' : 'thread-unasked'}>{group.members.map(([key, m]) => {
        const acknowledged = fyiSeen(m);
        const checked = m.terminal?.state === 'answered' || acknowledged;
        const type = checked ? 'done' : messageType(m.payload);
        const acknowledgedFyi = acknowledged && isFyi(m.payload);
        return <li key={key}>
          <button type="button" class={`row thread-member type-${type}`} aria-current={p.selected === key ? 'true' : undefined} onClick={() => p.open(key)}>
            <MessageRowByline message={m} />
            <span class="row-title">
              <MessageRowMark type={type} checked={checked && !acknowledgedFyi} />
              <span class="t thread-subject"><Markdown text={title(m)} links={false} /></span>
            </span>
            <MessageRowPreview message={m} />
            <small class="row-meta">{memberStatus(m)}</small>
          </button>
        </li>;
      })}</ol>
    </li>)}</ol>
  </aside>;
}
