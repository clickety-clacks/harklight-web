import harklightNavy from '../brand/harklight-navy.svg?no-inline';
import { Markdown, visibleText } from './Markdown';
import harklightMist from '../brand/harklight-mist.svg?no-inline';
import type { VNode } from 'preact';
import { memo } from 'preact/compat';
import { useCallback, useEffect, useId, useLayoutEffect, useRef } from 'preact/hooks';
import type { ClientSession } from '../client';
import type { Entry, ListOrder, ReplyRow, Row, Tab } from '../state/inbox';
import type { Dismissal } from '../state/store';
import { answerForm, body, friendlyTime, initials, isProgress, isProcessNotice, messageType, postedAt, seenKeepsOpen, senderLabel, title, TYPE_ICON, viaSuffix } from '../state/message';
import { DismissProgress } from './DismissProgress';
import type { ImportanceLine } from '../state/importance';
import { ImportanceWords, RowShell, type MarkWrite } from './QuietControl';
import { Icon } from './Icon';
import { SortButton } from './SortButton';
import { useDateKey } from './listHooks';

export const InboxList = memo(function InboxList(props: {
  dismissals: import('../state/store').State['dismissals'];
  progressDismissal: boolean;
  canWrite: boolean;
  session: import('../client').ClientSession;
  tab: Tab;
  order: ListOrder;
  onOrder: (order: ListOrder) => void;
  fyiSummary?: import('preact').ComponentChildren;
  /** The summary stands for no messages: at most the Progress entry with no bars. */
  summaryEmpty?: boolean;
  entries: Entry[];
  selected: string | null;
  /** Thread groups the person opened. */
  expanded: Set<string>;
  onToggleThread: (id: string) => void;
  /** The quoted text of a chat reply, if its turn is held. */
  replyText: (key: string, seq: number) => string | null;
  onOpenReply: (r: ReplyRow) => void;
  morePages: boolean;
  unread: (key: string) => boolean;
  seen: (key: string) => boolean;
  /** Seen kept apart from Acknowledged: rows show unseen and offer both as row actions. */
  split?: {
    viewed: (key: string) => boolean;
    canAcknowledge: (key: string) => boolean;
    onView: (key: string) => void;
    onAcknowledge: (key: string) => void;
    onMarkAllSeen: (() => void) | null;
    /** The Server keeps Seen; without it rows show no eye. */
    viewable: boolean;
  };
  needsAnswer: (key: string) => boolean;
  /** A message's submission in flight or failed, shown on its row. */
  submission: (key: string) => 'sending' | 'failed' | null;
  loaded: boolean;
  /** Not pressing: what a row's priority line carries, and the tap. */
  importance?: {
    line: (key: string, priority: Row['priority']) => ImportanceLine | undefined;
    onMark: (key: string, mark: MarkWrite) => void;
  };
  onTab: (t: Tab) => void;
  onOpen: (key: string) => void;
  onSettings: () => void;
  onQuestions?: () => void;
  onNearEnd: () => void;
  phone: boolean;
}) {
  const id = useId();
  const dateKey = useDateKey();
  // Event handlers stay stable for memoized rows, but always use this render's
  // navigation functions (including the current tab and browser history).
  const actions = useRef(props);
  actions.current = props;
  const openMessage = useCallback((key: string) => actions.current.onOpen(key), []);
  const openReply = useCallback((row: ReplyRow) => actions.current.onOpenReply(row), []);
  const list = useRef<HTMLDivElement>(null);
  // A row whose run was redrawn is a new element: focus goes back to the same
  // control on that row, if the row is still listed. Runs before the
  // dismissal check, which handles a row that left.
  const focused = useRef<{ el: HTMLElement; row: string; control: string | null } | null>(null);
  useLayoutEffect(() => {
    const held = focused.current;
    if (!held || held.el.isConnected) return;
    focused.current = null;
    if (document.activeElement !== document.body && document.activeElement !== null) return;
    const row = [...(list.current?.querySelectorAll<HTMLElement>('[data-row-key]') ?? [])].find((r) => r.dataset.rowKey === held.row);
    const target = held.control ? row?.querySelector<HTMLElement>(held.control) : row;
    target?.focus({ preventScroll: true });
  });
  const onFocusIn = (event: FocusEvent) => {
    const el = event.target as HTMLElement;
    const row = el.closest<HTMLElement>('[data-row-key]');
    if (!row) return void (focused.current = null);
    const control = el === row ? null : el.matches('[data-testid="row"]') ? '[data-testid="row"]'
      : el.matches('.row-hit') ? '.row-hit' : el.matches('.quiet-control') ? '.quiet-control'
      : el.matches('.progress-dismiss button') ? '.progress-dismiss button' : null;
    focused.current = control || el === row ? { el, row: row.dataset.rowKey!, control } : null;
  };
  // Focus moving out of the list forgets the row. A focusout with nowhere to
  // go is either a blur to the page or the element being removed: after the
  // commit (which refocuses a redrawn row first), an element still in the
  // page was blurred, so it is forgotten too.
  const onFocusOut = (event: FocusEvent) => {
    if (event.relatedTarget) {
      if (!list.current?.contains(event.relatedTarget as Node)) focused.current = null;
      return;
    }
    const el = event.target as HTMLElement;
    queueMicrotask(() => {
      if (focused.current?.el === el && el.isConnected) focused.current = null;
    });
  };
  const dismissedFocus = useRef<{ row: HTMLElement; index: number } | null>(null);
  useLayoutEffect(() => {
    const previous = dismissedFocus.current;
    if (!previous || previous.row.isConnected) return;
    dismissedFocus.current = null;
    if (document.activeElement !== document.body) return;
    const next = list.current?.querySelectorAll<HTMLElement>('.row-with-actions')[previous.index];
    (next?.querySelector<HTMLElement>('.progress-dismiss button:not(:disabled)') ?? next?.querySelector<HTMLElement>('[data-testid="row"]')
      ?? list.current?.closest('aside')?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]'))?.focus();
  });
  // Load older pages while the list does not fill its column (an empty or
  // short tab cannot be scrolled to ask for more).
  useEffect(() => {
    const el = list.current;
    if (el && props.morePages && el.scrollHeight - el.clientHeight < 80) props.onNearEnd();
  });
  const onDismissFocus = useCallback((button: HTMLButtonElement) => {
    const row = button.closest<HTMLElement>('.row-with-actions');
    if (row && list.current) dismissedFocus.current = { row, index: [...list.current.querySelectorAll('.row-with-actions')].indexOf(row) };
  }, []);
  // A row's element is reused while the row and what it draws are unchanged,
  // so a live change re-renders only the rows it touched, not the whole list.
  // Only this render's rows are kept, so rows that left hold no detached DOM.
  const drawn = useRef<{ shared: unknown[]; rows: Map<object, Drawn> }>({ shared: [], rows: new Map() });
  const split = props.split;
  const view = useCallback((key: string) => actions.current.split?.onView(key), []);
  const acknowledge = useCallback((key: string) => actions.current.split?.onAcknowledge(key), []);
  const mark = useCallback((key: string, value: MarkWrite) => actions.current.importance?.onMark(key, value), []);
  const shared = [dateKey, props.tab, props.progressDismissal, props.canWrite, props.session, openMessage, openReply, onDismissFocus, !!split];
  const sameShared = shared.every((d, i) => d === drawn.current.shared[i]);
  const previous = sameShared ? drawn.current.rows : new Map<object, Drawn>();
  const now = new Map<object, Drawn>();
  drawn.current = { shared, rows: now };
  const messageRow = (r: Row) => {
    const selected = r.key === props.selected;
    const unread = props.unread(r.key);
    const seen = props.seen(r.key);
    const needsAnswer = props.needsAnswer(r.key);
    const submission = props.submission(r.key);
    const dismissal = isProgress(r.message.payload) ? props.dismissals.get(r.key) : undefined;
    const viewed = split ? split.viewed(r.key) : true;
    const canAck = split ? split.canAcknowledge(r.key) : false;
    const line = props.importance?.line(r.key, r.priority);
    const held = previous.get(r);
    if (held && held.line?.line === line?.line && held.line?.write === line?.write && held.selected === selected && held.unread === unread && held.seen === seen && held.needsAnswer === needsAnswer &&
      held.submission === submission && held.dismissal === dismissal && held.viewed === viewed && held.canAck === canAck) {
      now.set(r, held);
      return held.node;
    }
    const node = (
      <RowWithActions
        key={r.key} row={r} dateKey={dateKey} selected={selected} unread={unread} seen={seen} needsAnswer={needsAnswer}
        line={line} onMark={mark}
        tab={props.tab} submission={submission} onOpen={openMessage} dismissal={dismissal}
        progressDismissal={props.progressDismissal} canWrite={props.canWrite} session={props.session} onDismissFocus={onDismissFocus}
        split={split ? { viewed, canAck, onView: view, onAcknowledge: acknowledge } : undefined}
      />
    );
    now.set(r, { line, selected, unread, seen, needsAnswer, submission, dismissal, viewed, canAck, node });
    return node;
  };
  const replyRow = (e: ReplyRow) => {
    const quote = props.replyText(e.key, e.conversationSeq);
    const held = previous.get(e);
    if (held && held.quote === quote) {
      now.set(e, held);
      return held.node;
    }
    const node = (
      <ReplyRowView
        dateKey={dateKey} {...e} key={`r:${e.key}`} messageKey={e.key}
        quote={quote}
        onOpen={openReply}
      />
    );
    now.set(e, { quote, node });
    return node;
  };
  const heading = (e: Extract<Entry, { type: 'heading' }>) => {
    const held = previous.get(e) ?? { node: <ListHeading key={`h:${e.title}`} title={e.title} note={e.note} /> };
    now.set(e, held);
    return held.node;
  };
  const tabs = (
    <div class={props.phone ? 'tabbar' : 'seg'} role="tablist" aria-label="Messages" onKeyDown={(event) => {
      const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
      const index = buttons.indexOf(event.target as HTMLButtonElement);
      if (index < 0) return;
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
        : event.key === 'ArrowRight' ? (index + 1) % buttons.length
        : event.key === 'ArrowLeft' ? (index + buttons.length - 1) % buttons.length : null;
      if (next === null) return;
      event.preventDefault();
      buttons[next].focus();
      buttons[next].click();
    }}>
      <TabButton id={id} tab="inbox" label="Inbox" icon="mail" current={props.tab} onTab={props.onTab} />
      <TabButton id={id} tab="replied" label="Replied" icon="mail-open" current={props.tab} onTab={props.onTab} />
    </div>
  );
  return (
    <aside class="side" aria-label="Inbox" data-screen={props.phone ? true : undefined}>
      <div class="side-head">
        <picture>
          <source media="(prefers-color-scheme: light)" srcSet={harklightNavy} />
          <img class="brand" src={harklightMist} width="126" height="30" alt="Harklight" />
        </picture>
        <div class="side-actions">
          {split && split.viewable && (
            <button type="button" class="icon-btn" aria-label="Mark all seen" title="Mark all seen"
              disabled={!split.onMarkAllSeen} onClick={() => split.onMarkAllSeen?.()}>
              <Icon name="eye" />
            </button>
          )}
          <SortButton order={props.order} onOrder={props.onOrder} />
          <button type="button" class="icon-btn" aria-label="Settings" onClick={props.onSettings}>
            <Icon name="gear" />
          </button>
        </div>
      </div>
      {props.onQuestions && props.tab === 'inbox' && <button type="button" id="waiting-questions-open" class="btn btn--bordered questions-open" onClick={props.onQuestions}>Answer questions</button>}
      {tabs}
      <div
        class="rows"
        ref={list}
        role="tabpanel"
        id={`${id}-panel-${props.tab}`}
        aria-labelledby={`${id}-tab-${props.tab}`}
        tabIndex={0}
        onFocusIn={onFocusIn}
        onFocusOut={onFocusOut}
        onScroll={(e) => {
          const el = e.currentTarget as HTMLElement;
          if (el.scrollHeight - el.scrollTop - el.clientHeight < 80) props.onNearEnd();
        }}
      >
        {props.fyiSummary}
        {listChildren(props.entries, (e) => {
          if (e.type === 'message') return messageRow(e);
          if (e.type === 'heading') return heading(e);
          if (e.type === 'reply') return replyRow(e);
          if (e.type === 'retracted')
            return (
              <details class="retracted-group" key="retracted">
                <summary>Retracted <span class="retracted-count">{e.members.length}</span></summary>
                {e.members.map(messageRow)}
              </details>
            );
          const open = props.expanded.has(e.id) || e.members.some((m) => m.key === props.selected);
          return (
            <div key={`t:${e.id}`} class="thread">
              <button type="button" class="thread-head" aria-expanded={open} onClick={() => props.onToggleThread(e.id)}>
                <Icon name="chev" class={open ? 'thread-chev thread-chev--open' : 'thread-chev'} />
                {e.label}
              </button>
              {open && e.members.map(messageRow)}
            </div>
          );
        })}
        {props.loaded && props.entries.length === 0 && !props.morePages && (!props.fyiSummary || props.summaryEmpty) && (
          <p class="rows-empty">{props.tab === 'inbox' ? 'No messages' : 'Nothing replied yet'}</p>
        )}
      </div>
      <div role="tabpanel" hidden id={`${id}-panel-${props.tab === 'inbox' ? 'replied' : 'inbox'}`}
        aria-labelledby={`${id}-tab-${props.tab === 'inbox' ? 'replied' : 'inbox'}`} />
    </aside>
  );
});

/** A list entry's identity, stable across renders. */
function entryId(e: Entry): string {
  return e.type === 'message' ? `m:${e.key}` : e.type === 'reply' ? `r:${e.key}` : e.type === 'heading' ? `h:${e.title}`
    : e.type === 'thread' ? `t:${e.id}` : 'retracted';
}

/** The run name a row ends, or null; worked out once per row object. */
const endsRun = new WeakMap<Entry, string | null>();

function boundary(id: string): boolean {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return (h >>> 0) % 32 === 0;
}

/**
 * The list's children. Consecutive message and reply rows are drawn in runs
 * (about 32 rows each), each run painting on its own, so a row arriving or
 * changing does not make the browser revisit every row of a long list, and
 * the page keeps a few hundred painted boxes rather than one per row. Every
 * row stays in the page, so Find and keyboard focus reach all of them.
 * A run ends after a row whose id hashes to a boundary, or before a heading,
 * thread or the retracted group, and is named by that end: a row arriving or
 * leaving inside a run leaves every run's name, and so its rows, in place.
 */
function listChildren(entries: Entry[], draw: (e: Entry) => VNode): VNode[] {
  const out: VNode[] = [];
  let run: VNode[] = [];
  const end = (name: string) => {
    if (run.length) out.push(<div class="row-run" key={`run:${name}`}>{run}</div>);
    run = [];
  };
  for (const e of entries) {
    if (e.type === 'message' || e.type === 'reply') {
      run.push(draw(e));
      let ends = endsRun.get(e);
      if (ends === undefined) {
        const id = entryId(e);
        ends = boundary(id) ? id : null;
        endsRun.set(e, ends);
      }
      if (ends !== null) end(ends);
    } else {
      end(`before:${entryId(e)}`);
      out.push(draw(e));
    }
  }
  end('end');
  return out;
}

interface Drawn {
  node: VNode;
  selected?: boolean;
  unread?: boolean;
  seen?: boolean;
  needsAnswer?: boolean;
  submission?: 'sending' | 'failed' | null;
  dismissal?: Dismissal;
  viewed?: boolean;
  canAck?: boolean;
  quote?: string | null;
  line?: ImportanceLine;
}

function ListHeading(props: { title: string; note?: string }) {
  return (
    <div class="list-heading">
      <span class="label">{props.title}</span>
      {props.note && <span class="list-note">{props.note}</span>}
    </div>
  );
}

function RowWithActions(props: {
  row: Row; dateKey: string; selected: boolean; unread: boolean; seen: boolean; needsAnswer: boolean; tab: Tab;
  submission: 'sending' | 'failed' | null; onOpen: (key: string) => void; dismissal: Dismissal | undefined;
  progressDismissal: boolean; canWrite: boolean; session: ClientSession; onDismissFocus: (button: HTMLButtonElement) => void;
  line: ImportanceLine | undefined; onMark: (key: string, mark: MarkWrite) => void;
  split?: { viewed: boolean; canAck: boolean; onView: (key: string) => void; onAcknowledge: (key: string) => void };
}) {
  const r = props.row;
  const split = props.split;
  return (
    <div class={split ? 'row-with-actions row-with-actions--split' : 'row-with-actions'} data-row-key={`m:${r.key}`}>
      <MessageRow
        dateKey={props.dateKey} message={r.message} messageKey={r.key} priority={r.priority} line={props.line} onMark={props.onMark} canWrite={props.canWrite} history={r.history}
        selected={props.selected} unread={props.unread} seen={props.seen} needsAnswer={props.needsAnswer}
        tab={props.tab} submission={props.submission} onOpen={props.onOpen} ack={!!split}
        unseen={split ? !split.viewed : !props.seen && r.message.terminal === null && (answerForm(r.message.payload).kind === 'seen' || seenKeepsOpen(r.message))}
      />
      {split && (!split.viewed || split.canAck) && (
        <span class="row-actions">
          {!split.viewed && (
            <button type="button" class="row-action" aria-label={`Mark seen: ${visibleText(title(r.message))}`} title="Mark seen"
              disabled={!props.canWrite} onClick={() => split.onView(r.key)}>
              <Icon name="eye" />
            </button>
          )}
          {split.canAck && (
            <button type="button" class="row-action" aria-label={`Acknowledge: ${visibleText(title(r.message))}`} title="Acknowledge"
              disabled={!props.canWrite} onClick={() => split.onAcknowledge(r.key)}>
              <Icon name="check" />
            </button>
          )}
        </span>
      )}
      {isProgress(r.message.payload) && <DismissProgress message={r.message} enabled={props.progressDismissal} canWrite={props.canWrite} submission={props.dismissal} session={props.session} onFocus={props.onDismissFocus} />}
    </div>
  );
}

function TabButton(props: { id: string; tab: Tab; label: string; icon: string; current: Tab; onTab: (t: Tab) => void }) {
  const on = props.tab === props.current;
  return (
    <button
      type="button"
      role="tab"
      id={`${props.id}-tab-${props.tab}`}
      aria-controls={`${props.id}-panel-${props.tab}`}
      tabIndex={on ? 0 : -1}
      aria-selected={on}
      class={on ? 'on' : undefined}
      onClick={() => props.onTab(props.tab)}
    >
      <Icon name={props.icon} />
      {props.label}
    </button>
  );
}

const MessageRow = memo(function MessageRow(props: {
  dateKey: string;
  message: Row['message'];
  messageKey: string;
  priority: Row['priority'];
  history: boolean;
  selected: boolean;
  unread: boolean;
  seen: boolean;
  needsAnswer: boolean;
  tab: Tab;
  submission: 'sending' | 'failed' | null;
  onOpen: (key: string) => void;
  /** Not yet viewed (Seen kept apart from Acknowledged). */
  unseen?: boolean;
  /** The checkmark reads Acknowledged. */
  ack?: boolean;
  line?: ImportanceLine;
  onMark: (key: string, mark: MarkWrite) => void;
  canWrite: boolean;
}) {
  const ids = useId();
  const m = props.message;
  const type = messageType(m.payload);
  const sender = senderLabel(m);
  const replied = props.tab === 'replied';
  const request = type === 'request';
  const rowIcon = replied ? 'row-check' : request ? 'row-reply' : TYPE_ICON[type];
  const tile = replied ? 'check' : request ? 'request' : null;
  const cls = ['row', `type-${type}`];
  if (props.priority === 'alarm' || props.priority === 'urgent') cls.push('row--urgent');
  else if (props.priority === 'high') cls.push('row--high');
  if (props.selected) cls.push('row--selected');
  if (props.history) cls.push('row--history');
  if (props.unseen) cls.push('row--unseen');
  const meta: string[] = [];
  if (props.priority === 'alarm') meta.push('Alarm');
  else if (props.priority === 'urgent') meta.push('Urgent');
  if (props.priority === 'high') meta.push('High priority');
  const labels = meta.length;
  if (props.priority && props.needsAnswer) meta.push('Needs an answer');
  if (m.terminal?.retracted) meta.push('Retracted');
  else if (m.terminal?.state === 'expired') meta.push('Expired');
  else if (m.terminal?.state === 'cleared') meta.push('Cleared');
  return (
    <RowShell split={!!props.line} // The row's name is what it would be without the control.
    label={['head', 'title', 'label', 'marked', 'rest', 'body'].map((part) => `${ids}-${part}`).join(' ')} button={{
      class: cls.join(' '),
      'aria-current': props.selected ? 'true' : undefined,
      onClick: () => props.onOpen(props.messageKey),
      'data-testid': 'row',
    }}>
      <span class="row-head" id={`${ids}-head`}>
        <span class="initials" aria-hidden="true">
          {initials(sender)}
        </span>
        <span class="sender">{sender}{viaSuffix(sender, m.v2?.via)}{isProcessNotice(m) && ' · Automated notice'}</span>
        <span class="time">{friendlyTime(postedAt(m))}</span>
      </span>
      <span class="row-title" id={`${ids}-title`}>
        <span class={tile ? `row-symbol row-tile row-tile--${tile}` : 'row-symbol'}>
          <Icon name={rowIcon} />
        </span>
        <span class="t"><Markdown text={title(m)} links={false} /></span>
        {(props.unseen || props.unread) && <span class="unseen-dot" aria-hidden="true" />}
        {props.seen && props.ack && <Icon name="check" class="seen" />}
        {props.submission === 'sending' && <span class="spinner row-spinner" role="img" aria-label="Sending" />}
        {props.submission === 'failed' && (
          <span class="row-failed" role="img" aria-label="Couldn't send">
            <Icon name="alert" />
          </span>
        )}
        {props.unread && <span class="visually-hidden">Unread chat reply</span>}
        {props.seen && props.ack && <span class="visually-hidden">Acknowledged</span>}
        {props.unseen && <span class="visually-hidden">Unseen</span>}
      </span>
      {!props.line ? meta.length > 0 && <span class="row-meta">{meta.join(' · ')}</span> : (
        // The control sits right after the priority label, so both stay on its line.
        <span class="row-meta">
          {labels > 0 && <><span id={`${ids}-label`}>{meta[0]}</span>{' · '}</>}
          <ImportanceWords value={props.line} offer="not_pressing" markedId={`${ids}-marked`} disabled={!props.canWrite}
            onMark={(value) => props.onMark(props.messageKey, value)} />
          {meta.length > labels && <span id={`${ids}-rest`}> · {meta.slice(labels).join(' · ')}</span>}
        </span>
      )}
      {body(m) && <span class="row-body" id={`${ids}-body`}><Markdown text={body(m)} links={false} /></span>}
    </RowShell>
  );
});

/** A chat reply row: the agent answered in a message's chat. */
const ReplyRowView = memo(function ReplyRowView(p: Omit<ReplyRow, 'key'> & {
  dateKey: string; messageKey: string; quote: string | null; onOpen: (row: ReplyRow) => void;
}) {
  const row: ReplyRow = { ...p, key: p.messageKey };
  const m = row.message;
  const sender = m ? senderLabel(m) : row.key.split('\u0000')[0];
  const parent = m ? title(m) : row.key.split('\u0000')[1];
  const type = m ? messageType(m.payload) : 'request';
  const cls = ['row', 'row--reply', `type-${type}`];
  if (row.priority === 'urgent') cls.push('row--urgent');
  else if (row.priority === 'high') cls.push('row--high');
  if (row.history) cls.push('row--history');
  const meta: string[] = [];
  if (row.unseen > 1) meta.push(`${row.unseen} new`);
  const prio = row.priority === 'urgent' ? 'Urgent' : row.priority === 'high' ? 'High priority' : null;
  if (prio) meta.push(row.historical ? `Previous priority: ${prio}` : prio);
  return (
    <button type="button" class={cls.join(' ')} onClick={() => p.onOpen(row)} data-testid="reply-row" data-row-key={`r:${row.key}`}>
      <span class="row-head">
        <Icon name="row-reply" class="reply-ic" />
        <span class="sender">
          Reply · {row.speakerName ?? `${sender}${m ? viaSuffix(sender, m.v2?.via) : ''}`} · <Markdown text={parent} links={false} />
        </span>
        {row.unseen > 0 && <span class="unseen-dot" aria-hidden="true" />}
        {row.postedAt !== null && <time class="time">{friendlyTime(row.postedAt)}</time>}
      </span>
      <span class="row-body reply-quote"><Markdown text={p.quote ?? ''} links={false} /></span>
      {row.unseen > 0 && <span class="visually-hidden">Unseen</span>}
      {meta.length > 0 && <span class="row-meta">{meta.join(' · ')}</span>}
    </button>
  );
});
