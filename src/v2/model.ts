// Applying client API v2 resources to the tab's store. One rule makes every
// order of reads, writes and feed events converge: a resource is applied only
// if its `rev` is newer than the one held (spec section 1). Removed items
// leave a tombstone, gated the same way.
//
// A message key is the item's sender plus its item_id.

import { priorityOf } from '../state/message';
import type { State } from '../state/store';
import type { AnswerOutcome, HeldMessage, Terminal as HeldTerminal, Thread, Turn, WireFile } from '../state/types';
import { keyOf, splitKey } from '../state/types';
import { freeOrderValid, viewIndex, type FreeSection, type ListItem, type ServerView, type ViewEntry } from '../state/view';
import type { Answer, Entry, FileRef, Item, Terminal } from './wire';

/** Bookkeeping the store does not draw: tombstones and which threads are wanted. */
export class Model {
  personId: string | null = null;
  /** item_id -> rev of its removal. */
  readonly tombstones = new Map<string, number>();
  /** item_id -> message key, for entries and removals, which carry only the item_id. */
  readonly keys = new Map<string, string>();

  keyFor(itemId: string): string | undefined {
    return this.keys.get(itemId);
  }
}

export function keyOfItem(item: Pick<Item, 'sender' | 'item_id'>): string {
  return keyOf({ sender_id: item.sender, message_id: item.item_id });
}

/** The item_id inside a message key. */
export function itemIdOf(key: string): string {
  return splitKey(key).message_id;
}

export function toWireFile(f: FileRef): WireFile {
  return { name: f.name, size: f.size, sha256: f.sha256, file_id: f.file_id, ...(f.content_type ? { content_type: f.content_type } : {}) };
}

function outcomeOf(a: Answer): AnswerOutcome {
  return {
    kind: a.kind,
    text: a.text,
    value: a.value,
    ...(a.kind === 'choice' && a.note !== undefined ? { note: a.note } : {}),
    ...(a.kind === 'choice' && a.id !== undefined ? { choice: { id: a.id, label: a.label ?? a.id } } : {}),
    ...(a.kind === 'groups' && a.groups ? { groups: a.groups.map((g) => ({ id: g.id, answer: outcomeOf(g.answer) })) } : {}),
  };
}

/** Today's terminal state from the item's. The answer is Terminal.answer, as the person sees it. */
function terminalOf(t: Terminal | null | undefined, rev: number): HeldTerminal | null {
  if (!t) return null;
  if (t.state === 'retracted') return { state: 'cleared', seq: rev, retracted: true, outcome: null };
  const outcome: AnswerOutcome | null = t.answer ? outcomeOf(t.answer) : null;
  if (t.state !== 'answered') return { state: t.state, seq: rev, retracted: false, outcome };
  return {
    state: outcome?.kind === 'no_comment' ? 'no_comment' : 'answered',
    seq: rev, retracted: false, outcome,
    ...(t.files ? { files: t.files.map(toWireFile) } : {}),
    ...(t.selections ? { selections: t.selections } : {}),
    ...(t.speaker && t.answer_id ? { speaker: t.speaker, answerId: t.answer_id } : {}),
  };
}

export function toHeld(item: Item, personId: string | null): HeldMessage {
  const files = item.files.map(toWireFile);
  return {
    sender_id: item.sender,
    message_id: item.item_id,
    payload: item.message,
    revision: item.request_revision,
    // Arrival order, newest highest, where the store sorts by it.
    acceptedSeq: item.created_at_ms ?? item.rev,
    terminal: terminalOf(item.terminal, item.rev),
    files,
    // Item.files holds every file the current answer screen names, so
    // custom forms are checked against it alone.
    firstFiles: files,
    chat: item.chat.available,
    v2: {
      item_id: item.item_id,
      ...(item.via ? { via: item.via } : {}),
      ...(item.shared ? { shared: { ...item.shared, members: item.shared.members.filter((member) => member.person.id !== personId) } } : {}),
      rev: item.rev,
      rankKey: item.rank.key,
      createdAt: item.created_at_ms,
      ...(item.thread !== undefined ? { thread: item.thread } : {}),
      ...(item.ask !== undefined ? { ask: item.ask } : {}),
      score: item.rank.score ?? null,
      seen: item.seen,
      ...(item.viewed !== undefined ? { viewed: item.viewed } : {}),
      progressDismissed: item.progress_dismissed === true,
      ...(item.importance_mark ? { importanceMark: item.importance_mark } : {}),
      ...(item.next_update_due_at_ms !== undefined ? { progressDueAt: item.next_update_due_at_ms } : {}),
      ...(item.progress_updated_at_ms !== undefined ? { progressUpdatedAt: item.progress_updated_at_ms } : {}),
      ...(item.chat.closes_at_ms !== undefined ? { chatClosesAt: item.chat.closes_at_ms } : {}),
      ...(item.chat.closed === true ? { chatClosed: true } : {}),
      readPosition: item.chat.read_position ?? null,
      lastOriginReply: item.chat.last_origin_reply ?? null,
      availability: item.availability?.state ?? null,
      as: item.as ?? null,
      unreadReplies: item.chat.unread_replies ?? null,
      section: item.rank.section ?? null,
      group: item.rank.group ?? null,
      replyGroup: item.chat.reply_group ?? null,
      replyRankKey: item.chat.reply_rank_key ?? null,
      level: item.rank.level ?? null,
      replyScore: item.chat.reply_priority?.score ?? null,
      replyLevel: item.chat.reply_priority?.level ?? null,
    },
  };
}

/** Apply one Item. Returns true when it was newer than what the tab held. */
export function applyItem(s: State, model: Model, item: Item): boolean {
  const tomb = model.tombstones.get(item.item_id);
  if (tomb !== undefined) {
    if (item.rev <= tomb) return false;
    model.tombstones.delete(item.item_id);
  }
  const key = keyOfItem(item);
  const prev = s.messages.get(key);
  if (prev?.v2 && prev.v2.rev >= item.rev) return false;
  model.keys.set(item.item_id, key);
  const thread = s.threads.get(key);
  const held = toHeld(item, model.personId);
  s.messages.set(key, held);
  // A mark that changes settles what a lost answer left unsaid.
  if (prev && prev.v2?.importanceMark !== held.v2!.importanceMark && s.markWrites.get(key) === 'failed') {
    s.markWrites = new Map(s.markWrites);
    s.markWrites.delete(key);
  }
  if (thread) {
    const retracted = item.terminal?.state === 'retracted';
    const availability = held.v2!.availability ?? thread.availability;
    if (retracted !== thread.retracted || availability !== thread.availability) s.threads.set(key, { ...thread, retracted, availability });
  }
  return true;
}

export function applyRemoved(s: State, model: Model, itemId: string, rev: number): void {
  const key = model.keyFor(itemId);
  if (key) {
    const held = s.messages.get(key);
    if (held?.v2 && held.v2.rev >= rev) return;
    s.messages.delete(key);
    s.threads.delete(key);
  }
  model.tombstones.set(itemId, Math.max(rev, model.tombstones.get(itemId) ?? 0));
}

export function isOwnEntry(e: Entry, personId: string | null): boolean {
  return e.speaker ? e.speaker.kind === 'person' && e.speaker.id === personId : e.author === 'person';
}

export function isOwnTurn(t: Turn): boolean {
  return t.mine ?? t.author === 'person';
}

export function isIncomingReply(t: Turn): boolean {
  return t.kind === 'reply' && !isOwnTurn(t) && t.speaker?.kind !== 'server';
}

function toTurn(e: Entry, personId: string | null): Turn {
  const mine = isOwnEntry(e, personId);
  const kind = e.kind === 'reply' && mine ? 'discussion' : e.kind;
  return {
    id: e.entry_id,
    seq: e.position,
    ...(e.at_ms !== undefined ? { postedAt: e.at_ms } : {}),
    kind,
    author: e.author,
    ...(e.via && !mine ? { via: e.via } : {}),
    ...(e.speaker ? { speaker: e.speaker, mine } : {}),
    text: e.text ?? '',
    files: (e.files ?? []).map(toWireFile),
    revision: e.request_revision,
    ...(e.in_reply_to ? { in_reply_to: e.in_reply_to } : {}),
    rev: e.rev,
    ...(mine && e.delivery ? { delivery: e.delivery } : {}),
    ...(e.state ? { state: e.state } : {}),
    ...(e.result ? { result: e.result } : {}),
  };
}

/** Start holding an item's conversation (the person opened it). */
export function wantThread(s: State, key: string): void {
  if (s.threads.has(key)) return;
  const m = s.messages.get(key);
  s.threads.set(key, {
    key,
    turns: [],
    availability: m?.v2?.availability ?? null,
    retracted: m?.terminal?.retracted ?? false,
    applied: new Set(),
  });
}

/**
 * Apply one Entry. Entries of items whose conversation the tab does not hold
 * are dropped; the conversation is read when the person opens the item.
 */
export function applyEntry(s: State, model: Model, e: Entry): boolean {
  const key = model.keyFor(e.item_id);
  if (!key) return false;
  const held = s.threads.get(key);
  if (!held) return false;
  const i = held.turns.findIndex((t) => t.id === e.entry_id);
  if (i >= 0 && (held.turns[i].rev ?? 0) >= e.rev) return false;
  const t: Thread = { ...held, turns: [...held.turns] };
  const turn = toTurn(e, model.personId);
  if (i >= 0) t.turns[i] = turn;
  else {
    // Entries sort by position, their creation order, which never changes.
    let at = t.turns.length;
    while (at > 0 && (t.turns[at - 1].seq ?? 0) > e.position) at--;
    t.turns.splice(at, 0, turn);
  }
  if (e.kind === 'availability' && e.availability) t.availability = e.availability.state;
  s.threads.set(key, t);
  return true;
}

// ---------- inbox order ----------

/** Compare by Unicode code point, which is UTF-8 byte order. */
export function compareCodePoints(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; ) {
    const ca = a.codePointAt(i)!;
    const cb = b.codePointAt(i)!;
    if (ca !== cb) return ca - cb;
    i += ca > 0xffff ? 2 : 1;
  }
  return a.length - b.length;
}

type ViewRow = { sort: string; tie: number; key: string; item: ListItem };
type MessageRows = { turns: Turn[] | undefined; rows: ViewRow[]; entry: ViewEntry; grouped: boolean };

/** Each held message's rows, kept while the message and its turns are the same objects. */
const rowsOf = new WeakMap<HeldMessage, MessageRows>();
/** A view's rows in order, so the next view can keep that order when no rank key moved. */
const orderOf = new WeakMap<ServerView, ViewRow[]>();

function messageRows(key: string, m: HeldMessage, turns: Turn[] | undefined): MessageRows {
  const cached = rowsOf.get(m);
  if (cached && cached.turns === turns) return cached;
  const v = m.v2!;
  const section: FreeSection = { state: v.section === 'resolved' ? 'history' : 'active', group: v.group ?? 'common' };
  const rows: ViewRow[] = [{ sort: v.rankKey, tie: 1, key, item: { kind: 'message', key, section } }];
  const reply = turns?.find((t) => t.id === v.lastOriginReply);
  const read = turns?.find((t) => t.id === v.readPosition)?.seq;
  const originUnread = !v.shared || v.readPosition === null ||
    (read != null && reply?.seq != null ? reply.seq > read : v.replyRankKey !== null);
  if ((v.unreadReplies ?? 0) > 0 && v.lastOriginReply && originUnread) {
    const seq = reply?.seq ?? 0;
    rows.push({
      sort: v.replyRankKey ?? v.rankKey,
      tie: 0,
      key,
      item: {
        kind: 'reply',
        key,
        section: { state: 'active', group: v.replyGroup ?? 'common' },
        conversationSeq: seq,
        openAt: seq,
        unseen: v.unreadReplies!,
        historical: false,
        priority: markOf(v.replyLevel, v.replyScore),
      },
    });
  }
  const entry: ViewEntry = { key, priority: markOf(v.level, v.score) };
  const out = { turns, rows, entry, grouped: !!v.group };
  rowsOf.set(m, out);
  return out;
}

const compareRows = (a: ViewRow, b: ViewRow) => compareCodePoints(a.sort, b.sort) || a.tie - b.tie || compareCodePoints(a.key, b.key);

/**
 * The inbox as the store's view: every item, ascending by rank key, with
 * today's sections. History is drawn for resolved items and the free-order
 * groups where they change. An item with unread agent chat replies also gets
 * a reply row, sorted by its own key in the same space (else just before the
 * item), drawn from Chat.unread_replies and the newest origin reply.
 *
 * A live change usually touches one item, so rows are rebuilt only for
 * messages that changed, and the previous view's order is kept unless a row
 * came, went or moved its rank key.
 */
export function viewOf(s: State): ServerView {
  const byKey = new Map<string, MessageRows>();
  let grouped = false;
  let count = 0;
  for (const [key, m] of s.messages) {
    if (!m.v2) continue;
    const r = messageRows(key, m, s.threads.get(key)?.turns);
    byKey.set(key, r);
    if (r.grouped) grouped = true;
    count += r.rows.length;
  }
  const previous = s.view ? orderOf.get(s.view) : undefined;
  let rows: ViewRow[] | null = null;
  if (previous && previous.length === count) {
    rows = new Array<ViewRow>(count);
    for (let i = 0; i < count; i++) {
      const old = previous[i];
      const held = byKey.get(old.key)?.rows;
      const row = held && (held[0].tie === old.tie ? held[0] : held[1]?.tie === old.tie ? held[1] : undefined);
      if (!row || row.sort !== old.sort) {
        rows = null;
        break;
      }
      rows[i] = row;
    }
  }
  if (!rows) {
    rows = [];
    for (const r of byKey.values()) rows.push(...r.rows);
    rows.sort(compareRows);
  }
  const listItems = rows.map((r) => r.item);
  const entries = rows.filter((r) => r.item.kind === 'message').map((r) => byKey.get(r.key)!.entry);
  // Free order (the groups and their headings) applies only when the Server
  // sends groups and they come in today's order.
  const view = { entries, listItems, freeOrder: grouped && freeOrderValid(1, listItems) };
  orderOf.set(view, rows);
  viewIndex.set(view, (key) => byKey.get(key)?.entry);
  return view;
}

/**
 * The urgent and high marks, by today's web display rule: from the score when
 * there is one, at today's thresholds (urgent from 0.9, high from 0.7);
 * otherwise from the Server's level (now is urgent, high is high); with
 * neither, no mark (as for progress messages). Settings levels play no part.
 */
export function markOf(level: 'now' | 'high' | 'normal' | 'low' | null, score: number | null = null): 'urgent' | 'high' | null {
  if (score !== null && Number.isFinite(score)) return priorityOf(score);
  if (level !== null) return level === 'now' ? 'urgent' : level === 'high' ? 'high' : null;
  return null;
}

/** Unread chat: the newest agent reply is past the read position. */
export function v2Unread(m: HeldMessage, t: Thread | undefined): boolean {
  const v = m.v2;
  if (!v) return false;
  // The Server's count wins when it sends one.
  if (v.unreadReplies !== null) return v.unreadReplies > 0;
  if (!v.lastOriginReply) return false;
  if (v.readPosition === v.lastOriginReply) return false;
  if (v.readPosition && t) {
    const read = t.turns.find((x) => x.id === v.readPosition)?.seq;
    const last = t.turns.find((x) => x.id === v.lastOriginReply)?.seq;
    if (typeof read === 'number' && typeof last === 'number') return last > read;
  }
  return true;
}
