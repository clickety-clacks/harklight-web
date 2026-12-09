// Which rows show in each tab, and in what order. With the Server's view held
// the list follows its list_items in Server order, with chat reply rows,
// free-order section headings and thread groups, as the iPhone app draws it.
// Without a view it falls back to open messages first, newest first.

import { belongsToReplied, fyiSeen, progressDismissed, isFyi, isProgress, postedAt, progressFinished, senderLabel, viaSuffix, type Priority } from './message';
import type { Speaker, Via } from '../v2/wire';
import type { State } from './store';
import type { HeldMessage } from './types';
import { keyOf } from './types';
import { viewIndex, type FreeSection, type ListItem, type ServerView, type ViewEntry } from './view';

export type Tab = 'inbox' | 'replied';

/** With the Progress page on, Progress leaves the message and FYI lists for it. */
let progressPage = false;
export function setProgressPage(on: boolean) {
  progressPage = on;
}
export type ListOrder = 'priority' | 'posted';

export interface MessageRow {
  type: 'message';
  key: string;
  message: HeldMessage;
  priority: Priority;
  history: boolean;
}

export interface ReplyRow {
  type: 'reply';
  /** The parent message's key. */
  key: string;
  message: HeldMessage | undefined;
  conversationSeq: number;
  openAt: number;
  postedAt: number | null;
  speakerName?: string;
  unseen: number;
  priority: Priority;
  historical: boolean;
  history: boolean;
}

export interface Heading {
  type: 'heading';
  title: string;
  note?: string;
}

export interface ThreadGroup {
  type: 'thread';
  id: string;
  label: string;
  members: MessageRow[];
}

interface RetractedGroup {
  type: 'retracted';
  members: MessageRow[];
}

export type Entry = MessageRow | ReplyRow | Heading | ThreadGroup | RetractedGroup;

/** Kept for code that only needs message rows. */
export type Row = MessageRow;

/** Only a confirmed answer moves a message: while sending, or after a failed
 * send, its row stays where it is and shows that state. */
function localAnswered(s: State, key: string): boolean {
  const a = s.answers.get(key);
  return !!a && !a.seen && a.state === 'accepted';
}

/** What a message's lists depend on that its own revision decides. Held
 * messages are never edited in place, so this is worked out once per revision. */
interface Placement {
  visible: boolean;
  fyi: boolean;
  progress: boolean;
  /** Progress still under way: its FYI stays in Inbox. */
  progressOpen: boolean;
  fyiSeen: boolean;
  /** In Replied without a local answer. */
  replied: boolean;
}
const placementOf = new WeakMap<HeldMessage, Placement>();

function placement(m: HeldMessage): Placement {
  let p = placementOf.get(m);
  if (!p) {
    p = {
      visible: visible(m),
      fyi: isFyi(m.payload),
      progress: isProgress(m.payload),
      progressOpen: !m.terminal && isProgress(m.payload) && !progressFinished(m.payload),
      fyiSeen: fyiSeen(m),
      replied: belongsToReplied(m, false),
    };
    placementOf.set(m, p);
  }
  return p;
}

export function inReplied(s: State, key: string): boolean {
  const m = s.messages.get(key);
  if (!m) return false;
  return placement(m).replied || localAnswered(s, key);
}

/**
 * The FYI list that holds this message: Replied's once marked Seen, Inbox's
 * while it waits for that. Null for one that is not an FYI, or that ended or
 * was answered some other way, which is an ordinary row.
 */
export function fyiTab(s: State, key: string): Tab | null {
  const m = s.messages.get(key);
  if (!m) return null;
  const p = placement(m);
  if (!p.visible || !p.fyi || (progressPage && p.progress)) return null;
  if (p.progressOpen) return 'inbox';
  if (p.fyiSeen) return 'replied';
  return m.terminal || inReplied(s, key) ? null : 'inbox';
}

/** Whether a message is on a tab: in its list, its FYI list, or a chat reply row there.
 * `list` is that tab's entries when the caller already has them, in either order. */
export function onTab(s: State, key: string, tab: Tab, groupFyi: boolean, list?: Entry[]): boolean {
  const m = progressPage ? s.messages.get(key) : undefined;
  // A bar is reached from the Progress page, whose entry is on Inbox.
  if (m && placement(m).progress) return tab === 'inbox' && placement(m).visible && !m.terminal?.retracted;
  if (groupFyi && fyiTab(s, key) === tab) return true;
  return (list ?? entries(s, tab, groupFyi)).some((e) =>
    e.type === 'thread' || e.type === 'retracted'
      ? e.members.some((m) => m.key === key)
      : e.type !== 'heading' && e.key === key,
  );
}

/** Superseded revisions and dismissed Progress leave the lists; cached detail stays readable. */
function visible(m: HeldMessage): boolean {
  return m.terminal?.state !== 'superseded' && !progressDismissed(m);
}

type RowDetails = { priority: (key: string) => Priority | undefined; thread: (key: string) => string | null | undefined };
const NO_DETAILS: RowDetails = { priority: () => undefined, thread: () => undefined };
const detailsOf = new WeakMap<ServerView, RowDetails>();

function rowDetails(s: State): RowDetails {
  if (!s.view) return NO_DETAILS;
  const held = detailsOf.get(s.view);
  if (held) return held;
  let entry = viewIndex.get(s.view);
  if (!entry) {
    const index = new Map<string, ViewEntry>();
    for (const e of s.view.entries) if (!index.has(e.key)) index.set(e.key, e);
    entry = (key) => index.get(key);
  }
  const lookup = entry;
  const details = { priority: (key: string) => lookup(key)?.priority, thread: (key: string) => lookup(key)?.thread };
  detailsOf.set(s.view, details);
  return details;
}

// Rows keep their identity while what they show is unchanged, so the list
// redraws only the rows a live change touched.
const messageRowsOf = new WeakMap<HeldMessage, MessageRow[]>();
const replyRowsOf = new WeakMap<ListItem, ReplyRow>();
// The groups the last projection drew, and those this one draws: only groups
// still drawn are kept.
let groupsBefore = new Map<string, ThreadGroup>();
let groupsNow = new Map<string, ThreadGroup>();
let retractedGroup: RetractedGroup | null = null;
const headingsOf = new Map<string, Heading>();

function sameMembers(a: MessageRow[], b: MessageRow[]): boolean {
  return a.length === b.length && a.every((row, i) => row === b[i]);
}

function stableMessageRow(row: MessageRow): MessageRow {
  const held = messageRowsOf.get(row.message);
  const same = held?.find((r) => r.key === row.key && r.priority === row.priority && r.history === row.history);
  if (same) return same;
  messageRowsOf.set(row.message, [...(held ?? []).slice(-3), row]);
  return row;
}

function stableReplyRow(item: ListItem, row: ReplyRow): ReplyRow {
  const held = replyRowsOf.get(item);
  if (held && (Object.keys(row) as (keyof ReplyRow)[]).every((k) => held[k] === row[k]) && Object.keys(held).length === Object.keys(row).length) return held;
  replyRowsOf.set(item, row);
  return row;
}

function stableGroup(group: ThreadGroup): ThreadGroup {
  const held = groupsNow.get(group.id) ?? groupsBefore.get(group.id);
  const kept = held && held.label === group.label && sameMembers(held.members, group.members) ? held : group;
  groupsNow.set(group.id, kept);
  return kept;
}

function stableHeading(heading: Heading): Heading {
  const id = `${heading.title}\u0000${heading.note ?? ''}`;
  const held = headingsOf.get(id);
  if (held) return held;
  headingsOf.set(id, heading);
  return heading;
}

/** Every row of a tab, flattened: the messages the detail can step through. */
export function rows(s: State, tab: Tab, groupFyi = false): MessageRow[] {
  return messageRows(entries(s, tab, groupFyi));
}

export function messageRows(list: Entry[]): MessageRow[] {
  const out: MessageRow[] = [];
  for (const e of list) {
    if (e.type === 'message') out.push(e);
    if (e.type === 'thread' || e.type === 'retracted') out.push(...e.members);
  }
  return out;
}

export function entries(s: State, tab: Tab, groupFyi = false, order: ListOrder = 'priority'): Entry[] {
  const items = s.view?.listItems;
  const priority = items
    ? fromListItems(s, tab, items, s.view!.freeOrder && tab === 'inbox', groupFyi)
    : fallback(s, tab, groupFyi);
  const ordered = order === 'priority' ? priority : byDate(priority);
  if (tab !== 'inbox') return ordered;
  const current: Entry[] = [];
  const retracted: MessageRow[] = [];
  for (const entry of ordered) {
    if (entry.type === 'message' && entry.message.terminal?.retracted) retracted.push(entry);
    else current.push(entry);
  }
  if (retracted.length) {
    if (!retractedGroup || !sameMembers(retractedGroup.members, retracted)) retractedGroup = { type: 'retracted', members: retracted };
    current.push(retractedGroup);
  }
  return current;
}

function byDate(priority: Entry[]): Entry[] {
  // Chronological order spans the whole projection. Headings and thread
  // groups belong to Priority; equal and undated rows stay in Server order.
  const chronological = [];
  for (const entry of priority) {
    if (entry.type === 'heading') continue;
    if (entry.type === 'thread' || entry.type === 'retracted') {
      for (const row of entry.members) chronological.push({ row, at: postedAt(row.message) });
    } else {
      const at = entry.type === 'message' ? postedAt(entry.message) : entry.postedAt;
      chronological.push({ row: entry, at });
    }
  }
  return chronological
    .sort((a, b) => (b.at ?? -Infinity) - (a.at ?? -Infinity))
    .map(({ row }) => row);
}

function messageRow(s: State, key: string, m: HeldMessage, sc: ReturnType<typeof rowDetails>, history: boolean): MessageRow {
  const open = m.terminal === null && !inReplied(s, key);
  const mark = m.payload.alarm === true ? 'alarm' : sc.priority(key) ?? null;
  return stableMessageRow({ type: 'message', key, message: m, priority: open ? mark : null, history });
}

function fromListItems(s: State, tab: Tab, items: ListItem[], freeOrder: boolean, groupFyi: boolean): Entry[] {
  const sc = rowDetails(s);
  const { thread } = sc;
  const flat: (MessageRow | ReplyRow | Heading)[] = [];
  const withdrawn: MessageRow[] = [];
  const headed = new Set<string>();
  let lastSection: FreeSection | null = null;
  const heading = (title: string, note?: string) => {
    if (headed.has(title)) return;
    headed.add(title);
    flat.push(stableHeading({ type: 'heading', title, note }));
  };

  for (const it of items) {
    if (it.kind === 'message') {
      const m = s.messages.get(it.key);
      if (!m || !placement(m).visible || (progressPage && placement(m).progress) || (groupFyi && fyiTab(s, it.key) !== null)) continue;
      // Shared settlements and FYIs answered some other way belong to Replied,
      // even when the Server's free-order Inbox includes resolved items.
      if (tab === 'inbox' && (m.v2?.shared || (groupFyi && placement(m).fyi)) && inReplied(s, it.key)) continue;
      if (!freeOrder && (tab === 'replied') !== inReplied(s, it.key)) continue;
      if (tab === 'inbox' && m.terminal?.retracted) {
        withdrawn.push(messageRow(s, it.key, m, sc, false));
        continue;
      }
    } else {
      if (it.unseen === null) continue;
      if (!freeOrder && (tab === 'inbox') !== it.unseen > 0) continue;
    }
    if (freeOrder && it.section && (lastSection === null || it.section.state !== lastSection.state || it.section.group !== lastSection.group)) {
      const sec = it.section;
      if (sec.state === 'history') heading('History');
      if (sec.group !== 'common') {
        heading(
          'Earlier activity',
          'Earlier messages and chat replies are grouped separately; their combined arrival order is unavailable.',
        );
      }
      if (sec.group === 'earlier_messages') heading('Earlier messages');
      if (sec.group === 'earlier_chat_replies') heading('Earlier chat replies');
      if (sec.group === 'earlier_chat_replies_unknown') {
        heading('Earlier chat replies');
        heading(
          'Arrival order unavailable',
          'These chat replies have no verified arrival order. Their position here does not mean they are older than the replies above.',
        );
      }
      lastSection = sec;
    }
    const history = it.section?.state === 'history';
    if (it.kind === 'message') {
      flat.push(messageRow(s, it.key, s.messages.get(it.key)!, sc, history));
    } else {
      const message = s.messages.get(it.key);
      const reply = s.threads.get(it.key)?.turns.find((turn) =>
        it.conversationSeq > 0 ? turn.seq === it.conversationSeq : turn.id === message?.v2?.lastOriginReply
      );
      flat.push(stableReplyRow(it, {
        type: 'reply',
        key: it.key,
        message,
        conversationSeq: it.conversationSeq,
        openAt: it.openAt,
        postedAt: reply?.postedAt ?? null,
        ...(reply?.speaker ? { speakerName: speakerLine(reply.speaker, reply.via) } : {}),
        unseen: it.unseen ?? 0,
        priority: it.priority,
        historical: it.historical,
        history,
      }));
    }
  }
  return [...groupThreads(s, flat, thread), ...withdrawn];
}

/** A reply's speaker, with the connection an agent, connector or Harklight entry came through. */
function speakerLine(speaker: Speaker, via: Via | undefined): string {
  return speaker.kind === 'person' ? speaker.display_name : `${speaker.display_name}${viaSuffix(speaker.display_name, via)}`;
}

/**
 * Adjacent open Inbox messages from one sender in the same thread collapse
 * into one group, as on the phone. Never inside History.
 */
function groupThreads(s: State, flat: (MessageRow | ReplyRow | Heading)[], thread: RowDetails['thread']): Entry[] {
  if (groupsNow.size) {
    groupsBefore = groupsNow;
    groupsNow = new Map();
  }
  const out: Entry[] = [];
  let run: MessageRow[] = [];
  const groupable = (e: MessageRow | ReplyRow | Heading): e is MessageRow =>
    e.type === 'message' &&
    !e.history &&
    e.message.terminal === null &&
    !inReplied(s, e.key) &&
    !!thread(e.key);
  const flush = () => {
    if (run.length >= 2) {
      const first = run[0];
      out.push(stableGroup({
        type: 'thread',
        id: `${first.message.sender_id}\u0000${thread(first.key)}`,
        label: `${run.length} messages from ${senderLabel(first.message)}${viaSuffix(senderLabel(first.message), first.message.v2?.via)}`,
        members: run,
      }));
    } else out.push(...run);
    run = [];
  };
  for (const e of flat) {
    if (groupable(e)) {
      const prev = run[run.length - 1];
      if (prev && (prev.message.sender_id !== e.message.sender_id || thread(prev.key) !== thread(e.key))) flush();
      run.push(e);
    } else {
      flush();
      out.push(e);
    }
  }
  flush();
  return out;
}

/** Without a view: open messages first, newest first; finished ones after. */
function fallback(s: State, tab: Tab, groupFyi: boolean): Entry[] {
  const sc = rowDetails(s);
  const out: MessageRow[] = [];
  for (const m of s.messages.values()) {
    const key = keyOf(m);
    if (!placement(m).visible || (progressPage && placement(m).progress) || (groupFyi && fyiTab(s, key) !== null)) continue;
    if ((tab === 'replied') !== inReplied(s, key)) continue;
    out.push(messageRow(s, key, m, sc, false));
  }
  const rank = new Map<string, number>();
  (s.view?.entries ?? []).forEach((e, i) => rank.has(e.key) || rank.set(e.key, i));
  const isOpen = (r: MessageRow) => r.message.terminal === null && !inReplied(s, r.key);
  out.sort((a, b) => {
    const oa = isOpen(a);
    const ob = isOpen(b);
    if (oa !== ob) return oa ? -1 : 1;
    if (oa) {
      const ra = rank.get(a.key) ?? Infinity;
      const rb = rank.get(b.key) ?? Infinity;
      if (ra !== rb) return ra - rb;
    }
    if (a.message.acceptedSeq !== b.message.acceptedSeq) return b.message.acceptedSeq - a.message.acceptedSeq;
    return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
  });
  return out;
}
