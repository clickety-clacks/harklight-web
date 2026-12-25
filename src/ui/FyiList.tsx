import { memo } from 'preact/compat';
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Markdown, visibleText } from './Markdown';
import type { ClientSession } from '../client';
import { fyiTab, type ListOrder, type Tab } from '../state/inbox';
import { body, fyiSeen, personSeen, friendlyTime, initials, isProcessNotice, messageType, postedAt, senderLabel, title, TYPE_ICON, viaSuffix } from '../state/message';
import type { Dismissal, State } from '../state/store';
import { compareCodePoints, markOf } from '../v2/model';
import { DigestLinesIcon, useDigestLines } from './digestLines';
import { DigestMarkdown, withoutDigestLabel } from './DigestMarkdown';
import { DismissProgress } from './DismissProgress';
import { Icon } from './Icon';
import { popOut } from './motion';
import type { ImportanceLine } from '../state/importance';
import { ImportanceWords, RowShell, type MarkWrite } from './QuietControl';
import { SortButton } from './SortButton';
import { useDateKey, useEvent } from './listHooks';

/** One tab's FYIs: Inbox's are not marked Seen, Replied's are. */
export function fyiItems(state: State, tab: Tab) {
  const out: FyiItem[] = [];
  for (const [key, message] of state.messages) {
    if (fyiTab(state, key) !== tab) continue;
    const local = state.answers.get(key);
    // Kept while the message and its local answer are the same objects.
    const held = itemsOf.get(message);
    if (held && held.local === local && held.item.key === key) {
      out.push(held.item);
      continue;
    }
    const item = {
      key,
      message,
      seen: fyiSeen(message),
      // Shared (group) items are outside Seen in this version: never shown unseen.
      viewed: personSeen(message) || !!message.v2?.shared,
      sending: local?.state === 'sending',
      failed: !!(local?.seen && local.state === 'failed'),
    };
    itemsOf.set(message, { local, item });
    out.push(item);
  }
  return out;
}

interface FyiItem {
  key: string;
  message: State['messages'] extends Map<string, infer M> ? M : never;
  /** Acknowledged: the checkmark action agents are told about (today's Seen). */
  seen: boolean;
  /** Seen: the person viewed it. */
  viewed: boolean;
  sending: boolean;
  failed: boolean;
}
const itemsOf = new WeakMap<object, { local: unknown; item: FyiItem }>();

/** Per-mounted-list selector. An unrelated message can change the messages
 * Map without changing any FYI record; keep that output stable for readers.
 * Compare every output field so added metadata cannot silently become stale.
 */
export function createFyiSelector() {
  let previous: ReturnType<typeof fyiItems> = [];
  return (state: State, tab: Tab) => {
    const next = fyiItems(state, tab);
    if (next.length === previous.length && next.every((item, i) => {
      if (item === previous[i]) return true;
      const keys = Object.keys(item) as (keyof typeof item)[];
      return keys.length === Object.keys(previous[i]).length && keys.every(key => item[key] === previous[i][key]);
    })) return previous;
    previous = next;
    return next;
  };
}

type Item = ReturnType<typeof fyiItems>[number];
const byPosted = (a: Item, b: Item) =>
  (postedAt(b.message) ?? -Infinity) - (postedAt(a.message) ?? -Infinity) || compareCodePoints(a.key, b.key);
const priority = { now: 3, high: 2, normal: 1, low: 0 } as const;
const level = (item: Item) => priority[item.message.v2?.level ?? 'normal'];
const byRank = (a: Item, b: Item) => level(b) - level(a) || (b.message.v2?.score ?? 0) - (a.message.v2?.score ?? 0);

/** The thread view's identity: the sender and the item's thread. */
const threadOf = (item: Item) => item.message.v2?.thread ? JSON.stringify([item.message.sender_id, item.message.v2.thread]) : null;

/**
 * FYIs from one thread form a group, newest first; a lone FYI is a group of
 * one. Posted orders groups by their newest FYI. Priority orders them by their
 * highest-ranked FYI not yet seen, then their newest FYI; groups with nothing
 * left unseen come last.
 */
function fyiGroups(items: Item[], order: ListOrder, unseen: (item: Item) => boolean): Item[][] {
  const byThread = new Map<string, Item[]>();
  const groups: Item[][] = [];
  for (const item of items) {
    const thread = threadOf(item);
    const held = thread === null ? undefined : byThread.get(thread);
    if (held) held.push(item);
    else {
      const group = [item];
      groups.push(group);
      if (thread !== null) byThread.set(thread, group);
    }
  }
  for (const group of groups) group.sort(byPosted);
  if (order === 'posted') return groups.sort((a, b) => byPosted(a[0], b[0]));
  const top = new Map(groups.map((group) => [group, group.filter(unseen).sort(byRank)[0]]));
  return groups.sort((a, b) => {
    const x = top.get(a), y = top.get(b);
    if (!x || !y) return (x ? 0 : 1) - (y ? 0 : 1) || byPosted(a[0], b[0]);
    return byRank(x, y) || byPosted(a[0], b[0]);
  });
}

export const FyiSummary = memo(function FyiSummary({ tab, items, incomplete, open, split }: { tab: Tab; items: Item[]; incomplete: boolean; open: () => void; split?: boolean | 'viewable' }) {
  // With Seen kept apart from Acknowledged, the count is of FYIs not yet viewed.
  const unseen = items.filter((item) => !(split === 'viewable' ? item.viewed : item.seen)).length;
  const latest = [...items].sort(byPosted)[0]?.message;
  const summary = latest ? body(latest).trim() : '';
  const hasBlocker = items.some(({ message }) => messageType(message.payload) === 'warn');
  const importance = items.some(({ message }) => message.payload.alarm === true) ? 'Alarm'
    : items.some((item) => level(item) === priority.now) ? 'Urgent'
    : items.some((item) => level(item) === priority.high) ? 'High priority' : null;
  return (
    <button class="fyi-summary row" type="button"
      aria-label={tab === 'replied' ? (split ? 'Open acknowledged FYIs' : 'Open seen FYIs') : `Open FYIs, ${incomplete ? 'at least ' : ''}${unseen} ${split && split !== 'viewable' ? 'to acknowledge' : 'unseen'}`}
      aria-describedby={latest ? 'fyi-digest-content' : undefined} onClick={open}>
      <span class="fyi-digest-text">
        <span class="fyi-summary-title">{tab === 'replied' ? (split ? 'Acknowledged FYIs' : 'Seen FYIs') : <>FYI digest · <span class="fyi-count">{unseen}{incomplete ? '+' : ''} {split && split !== 'viewable' ? 'to acknowledge' : 'unseen'}</span></>}</span>
        {latest && <span id="fyi-digest-content">
          {(hasBlocker || importance) && <span class="fyi-importance">
            {hasBlocker && <span class="fyi-marker"><Icon name="warn" /><span aria-hidden="true">Blocker</span><span class="visually-hidden">Includes a blocker.</span></span>}
            {importance && <span class="fyi-marker"><Icon name="flag-fill" /><span aria-hidden="true">{importance}</span><span class="visually-hidden">Includes {importance}.</span></span>}
          </span>}
          <span class="fyi-preview">{summary ? <DigestMarkdown text={withoutDigestLabel(summary)} /> : <Markdown text={title(latest)} links={false} />}</span>
        </span>}
      </span>
    </button>
  );
});

export interface FyiListMemory {
  order: ListOrder;
  opener: { tab: Tab; key: string; scrollTop: number } | null;
}

export const FyiList = memo(function FyiList(p: {
  tab: Tab;
  dismissals: State['dismissals'];
  progressDismissal: boolean;
  items: Item[];
  incomplete: boolean;
  session: ClientSession;
  canWrite: boolean;
  active: boolean;
  memory: FyiListMemory;
  close: () => void;
  /** `keys` is the list as shown, in `order`. */
  openMessage: (key: string, keys: string[], order: ListOrder) => void;
  importance?: {
    line: (key: string, level: 'urgent' | 'high' | null) => ImportanceLine | undefined;
    onMark: (key: string, mark: MarkWrite, keys: string[], order: ListOrder) => void;
  };
  /** Seen (viewed, eye) kept apart from Acknowledged (checkmark). */
  split?: boolean;
  /** The Server keeps Seen: offer the eye and Mark all seen. */
  viewable?: boolean;
}) {
  const dateKey = useDateKey();
  const [order, setOrder] = useState(p.memory.order);
  const [loading, setLoading] = useState(false);
  const [marking, setMarking] = useState(false);
  const [askingSeen, setAskingSeen] = useState<'viewed' | 'acknowledge' | null>(null);
  const bulkOpener = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLElement>(null);
  const lines = useDigestLines(list);

  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [p.tab]);
  useLayoutEffect(() => {
    if (!p.active) return;
    const previous = p.memory.opener;
    let opener: HTMLButtonElement | undefined;
    if (previous?.tab === p.tab && list.current) {
      list.current.scrollTop = previous.scrollTop;
      opener = Array.from(list.current.querySelectorAll<HTMLButtonElement>('button[data-fyi-key]'))
        .find((button) => button.dataset.fyiKey === previous.key);
    }
    // When Seen removed the row, the heading is the next stable focus target.
    (opener ?? heading.current)?.focus({ preventScroll: true });
  }, [p.active]);
  const groups = useMemo(() => fyiGroups(p.items, order, (item) => p.split ? !item.viewed : !item.seen), [p.items, order, p.split]);
  // The list as shown: groups in order, each group's FYIs in order.
  const items = useMemo(() => groups.flat(), [groups]);
  const unseen = useMemo(() => p.tab === 'inbox' ? items.filter((item) => !item.seen) : [], [items, p.tab]);
  const unviewed = useMemo(() => items.filter((item) => !item.viewed), [items]);
  const bulkAction = p.split ? (p.viewable ? 'viewed' : null) : p.tab === 'inbox' ? 'acknowledge' : null;
  const bulkDisabled = p.split && p.viewable
    ? !p.canWrite || marking || !unviewed.length || !p.session.markSeen
    : !p.canWrite || p.incomplete || marking || !unseen.length || unseen.some((item) => item.sending);
  const canConfirmSeen = p.active && !bulkDisabled && askingSeen === bulkAction;
  useLayoutEffect(() => {
    // A pending Seen intent must never turn into Acknowledge after discovery.
    if (askingSeen && !canConfirmSeen) setAskingSeen(null);
  }, [askingSeen, canConfirmSeen]);
  // When a Seen, Acknowledge or Dismiss button disappears, move focus to the
  // next button of the same kind or the heading.
  const focused = useRef<{ key: string; index: number; kind: 'seen' | 'view' | 'dismiss' } | null>(null);
  const open = useEvent((key: string) => {
    focused.current = null;
    p.memory.opener = { tab: p.tab, key, scrollTop: list.current?.scrollTop ?? 0 };
    p.openMessage(key, items.map((item) => item.key), order);
  });
  const onMark = useEvent((key: string, mark: MarkWrite) => p.importance?.onMark(key, mark, items.map((item) => item.key), order));
  const onSeenFocus = useEvent((key: string) => { focused.current = { key, index: unseen.findIndex(item => item.key === key), kind: 'seen' }; });
  const onViewFocus = useEvent((key: string) => { focused.current = { key, index: unviewed.findIndex(item => item.key === key), kind: 'view' }; });
  const onDismissFocus = useEvent((key: string) => { focused.current = { key, index: items.findIndex(item => item.key === key), kind: 'dismiss' }; });
  useLayoutEffect(() => {
    const was = focused.current;
    if (!p.active || !was || { seen: unseen, view: unviewed, dismiss: items }[was.kind].some((item) => item.key === was.key)) return;
    focused.current = null;
    if (document.activeElement && document.activeElement !== document.body) return;
    const row = list.current?.querySelectorAll<HTMLElement>('.fyi-open')[was.index];
    const next = was.kind === 'dismiss'
      ? row?.closest('article')?.querySelector<HTMLElement>('.progress-dismiss button:not(:disabled)') ?? row
      : list.current?.querySelectorAll<HTMLElement>(was.kind === 'view' ? 'button.fyi-view:not(:disabled)' : 'button.fyi-seen:not(.fyi-view):not(:disabled)')[was.index];
    (next ?? heading.current)?.focus();
  });
  const markAll = async (action: 'viewed' | 'acknowledge') => {
    setMarking(true);
    try {
      if (action === 'viewed') await p.session.markSeen?.(unviewed.map((item) => item.message));
      else for (const item of unseen) await p.session.markFyiSeen(item.message);
    } finally {
      setMarking(false);
    }
  };
  const load = async () => {
    setLoading(true);
    try {
      await p.session.loadAllPages();
    } finally {
      setLoading(false);
    }
  };
  return (
    <main class={p.tab === 'inbox' && lines.compressed ? 'fyi-list fyi-list--compressed' : 'fyi-list'} data-screen aria-labelledby="fyi-title" ref={list} hidden={!p.active}>
      <nav class="fyi-toolbar" aria-label="FYI list controls">
        <button type="button" class="fyi-back" aria-label={`Back to ${p.tab === 'inbox' ? 'Inbox' : 'Replied'}`} onClick={p.close}>
          <Icon name="fyi-back" />
        </button>
        <h1 id="fyi-title" tabIndex={-1} ref={heading}>{p.tab === 'inbox' ? 'FYIs' : p.split ? 'Acknowledged FYIs' : 'Seen FYIs'}</h1>
        <SortButton order={order} onOrder={(next) => {
          p.memory.order = next;
          setOrder(next);
        }} />
        {p.tab === 'inbox' && (
          <button type="button" class="fyi-lines" aria-label={`Compress Messages, ${lines.compressed ? 'On' : 'Off'}`}
            aria-pressed={lines.compressed} onClick={lines.toggle}>
            <DigestLinesIcon compressed={lines.compressed} />
          </button>
        )}
        {p.split && p.viewable ? (
          <button type="button" ref={bulkOpener} disabled={bulkDisabled} onClick={() => setAskingSeen('viewed')}>
            <Icon name="eye" />
            Mark all seen
          </button>
        ) : p.tab === 'inbox' && (
          // Without Seen on the Server, today's bulk action stays: it acknowledges.
          <button type="button" ref={bulkOpener} disabled={bulkDisabled} onClick={() => p.split ? void markAll('acknowledge') : setAskingSeen('acknowledge')}>
            {p.split ? <><Icon name="row-check" />Acknowledge all</> : 'Mark All Seen'}
          </button>
        )}
      </nav>
      {((p.split && p.viewable) || (!p.split && p.tab === 'inbox')) && <p class="fyi-unseen" aria-live="polite">{(p.split ? unviewed : unseen).length}{p.incomplete ? '+' : ''} unseen</p>}
      {p.incomplete && <button type="button" class="btn" disabled={loading} onClick={() => void load()}>
        {loading ? 'Loading older FYIs…' : 'Load older FYIs'}
      </button>}
      {!items.length && !p.incomplete && <p class="fyi-empty">{p.tab === 'inbox' ? (p.split ? 'All FYIs are acknowledged' : 'All FYIs are seen') : p.split ? 'No acknowledged FYIs yet' : 'No seen FYIs yet'}</p>}
      <ul class="fyi-entries">
        {groups.map(group => {
          const rows = group.map((item, i) => {
            // Buried carries the High mark, which a ranked Server serves as a score alone.
            const buried = item.message.v2?.importanceMark === 'buried' ? markOf(null, item.message.v2.score) : null;
            const priority = item.message.v2?.level === 'now' ? 'urgent' : item.message.v2?.level === 'high' ? 'high' : buried;
            // Later FYIs in a card drop the sender header when it matches the one above.
            const sameSender = i > 0 && senderHeader(item.message) === senderHeader(group[i - 1].message);
            return <FyiRow sameSender={sameSender} priority={priority} line={p.importance?.line(item.key, priority)} onMark={onMark} {...item} key={item.key} messageKey={item.key} dateKey={dateKey}
            canWrite={p.canWrite} marking={marking} session={p.session} split={!!p.split} viewable={!!p.viewable}
            progressDismissal={p.progressDismissal} dismissal={p.dismissals.get(item.key)}
            onOpen={open} onSeenFocus={onSeenFocus} onViewFocus={onViewFocus} onDismissFocus={onDismissFocus} />;
          });
          // FYIs from one thread share a card.
          return group.length === 1 ? rows[0] : <li class="fyi-group" key={threadOf(group[0])!}><ul>{rows}</ul></li>;
        })}
      </ul>
      {askingSeen && canConfirmSeen && <ConfirmAllSeen
        onCancel={() => setAskingSeen(null)}
        onConfirm={() => {
          setAskingSeen(null);
          if (canConfirmSeen) void markAll(askingSeen);
        }}
        restoreFocus={() => (bulkOpener.current && !bulkOpener.current.disabled ? bulkOpener.current : heading.current)?.focus()}
      />}
    </main>
  );
});

function ConfirmAllSeen(p: { onCancel: () => void; onConfirm: () => void; restoreFocus: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const confirmed = useRef(false);
  useLayoutEffect(() => {
    const d = dialog.current;
    d?.showModal();
    return () => {
      popOut(d ?? null);
      if (d?.open) d.close();
      // The confirmed bulk action can disable its opener or remove every row.
      // Restore focus after the list update, falling back to its heading.
      queueMicrotask(p.restoreFocus);
    };
  }, []);
  return <dialog ref={dialog} class="dialog" aria-labelledby="fyi-confirm-seen-title" aria-describedby="fyi-confirm-seen-text"
    onCancel={(event) => { event.preventDefault(); p.onCancel(); }}>
    <h2 id="fyi-confirm-seen-title" class="dialog-title">Mark all FYIs seen?</h2>
    <p id="fyi-confirm-seen-text" class="dialog-text">This marks all currently unseen FYIs in this list as seen.</p>
    <button type="button" class="btn btn--block" onClick={() => {
      if (confirmed.current) return;
      confirmed.current = true;
      p.onConfirm();
    }}>Mark all seen</button>
    <button type="button" class="btn btn--bordered btn--block" autoFocus onClick={p.onCancel}>Cancel</button>
  </dialog>;
}

/** The sender header as displayed, so a per-message display name counts. */
const senderHeader = (message: Item['message']) =>
  `${senderLabel(message)}${viaSuffix(senderLabel(message), message.v2?.via)}${isProcessNotice(message) ? ' · Automated notice' : ''}`;

const FyiRow = memo(function FyiRow(p: Omit<Item, 'key'> & {
  messageKey: string; sameSender: boolean; dateKey: string; canWrite: boolean; marking: boolean; session: ClientSession; split: boolean; viewable: boolean;
  progressDismissal: boolean; dismissal: Dismissal | undefined;
  priority: 'urgent' | 'high' | null; line: ImportanceLine | undefined; onMark: (key: string, mark: MarkWrite) => void;
  onOpen: (key: string) => void; onSeenFocus: (key: string) => void; onViewFocus: (key: string) => void; onDismissFocus: (key: string) => void;
}) {
  const { messageKey: key, message, seen, viewed, sending, failed } = p;
  const ack = p.split ? 'Acknowledge' : 'Seen';
  const unseen = p.split ? !viewed : !seen;
  const ids = useId();
  return (
    <li>
      <article class={`fyi-item type-${messageType(message.payload)}${unseen ? ' fyi-item--unseen' : ''}`}>
        <div class="fyi-item-heading">
          <RowShell split={!!p.line} label={`${ids}-title`} button={{
            class: 'fyi-open', 'aria-label': unseen ? `${visibleText(title(message))}, Unseen` : visibleText(title(message)), 'data-fyi-key': key,
            onClick: () => p.onOpen(key),
          }}>
            <span class={p.sameSender ? 'row-head row-head--same-sender' : 'row-head'}>
              {!p.sameSender && <>
                <span class="initials" aria-hidden="true">{initials(senderLabel(message))}</span>
                <span class="sender">{senderHeader(message)}</span>
              </>}
              <time class="time">{friendlyTime(postedAt(message))}</time>
            </span>
            <span class="row-title">
              <span class="row-symbol"><Icon name={TYPE_ICON[messageType(message.payload)]} /></span>
              <span class="t" id={`${ids}-title`}><Markdown text={title(message)} links={false} /></span>
              {unseen && <span class="unseen-dot" aria-hidden="true" />}
            </span>
            {(p.priority || p.line) && (
              <span class="row-meta">
                {p.priority === 'urgent' ? 'Urgent' : p.priority === 'high' ? 'High priority' : null}
                {p.line && <>
                  {p.priority && ' · '}
                  <ImportanceWords value={p.line} offer="not_pressing" disabled={!p.canWrite} onMark={(value) => p.onMark(key, value)} />
                </>}
              </span>
            )}
            {body(message) && <span class="row-body"><Markdown text={body(message)} links={false} /></span>}
          </RowShell>
          <div class="fyi-row-actions">
            <DismissProgress message={message} enabled={p.progressDismissal} canWrite={p.canWrite} submission={p.dismissal} session={p.session}
              onFocus={() => p.onDismissFocus(key)} />
            {p.split && p.viewable && !viewed && (
              <button class="btn btn--bordered fyi-seen fyi-view" type="button" aria-label={`Mark seen: ${visibleText(title(message))}`} disabled={!p.canWrite || !p.session.markSeen}
                onFocus={() => p.onViewFocus(key)} onClick={() => void p.session.markSeen?.([message])}>
                <Icon name="eye" />
                Seen
              </button>
            )}
            {seen ? p.split && <span class="fyi-seen"><Icon name="row-check" />Acknowledged</span> : (
              <button class="btn btn--bordered fyi-seen" type="button" aria-label={`${p.split ? 'Acknowledge' : 'Mark seen'}: ${visibleText(title(message))}`} disabled={!p.canWrite || p.marking || sending}
                onFocus={() => p.onSeenFocus(key)} onClick={() => void p.session.markFyiSeen(message)}>
                <Icon name="row-check" />
                {sending ? (p.split ? 'Acknowledging…' : 'Marking…') : failed ? `Retry ${ack}` : ack}
              </button>
            )}
          </div>
        </div>
        {failed && !seen && <p role="status">{p.split ? 'Could not acknowledge this FYI.' : 'Could not mark this FYI seen.'}</p>}
      </article>
    </li>
  );
});
