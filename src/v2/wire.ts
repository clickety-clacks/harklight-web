// Client API v2 resources, as the accepted field contract names them
// (docs/client-api-v2.md in the Server repository). Clients ignore members
// they do not know; these readers take only what the web client uses and
// drop anything malformed rather than guessing.

import { parse, RawNumber } from '../state/json';
import type { Json, JsonObject } from '../state/types';
import { SEEN_VERSION } from './version';

export interface FileRef {
  file_id: string;
  name: string;
  size: number;
  sha256: string;
  content_type?: string;
}

export type AvailabilityState = 'listening' | 'not_listening' | 'gone' | 'unsupported';
export type TerminalState = 'answered' | 'cleared' | 'expired' | 'superseded' | 'retracted';

/** The answer as the person sees it (today's answer outcome). `value` only for `default`. */
export interface Answer {
  kind: 'seen' | 'reply' | 'default' | 'no_comment' | 'choice' | 'result' | 'groups';
  text?: string;
  value?: Json;
  /** kind choice: the matched answer_ui action. */
  id?: string;
  label?: string;
  note?: string;
  /** kind groups: one answer per question of a grouped request. */
  groups?: { id: string; answer: Answer }[];
}

/** The priority scale of Rank.level, Chat.reply_priority.level and Entry.priority.level. */
export type Level = 'now' | 'high' | 'normal' | 'low';
const LEVELS: Level[] = ['now', 'high', 'normal', 'low'];

function readLevel(v: unknown): Level | undefined {
  return LEVELS.includes(v as Level) ? (v as Level) : undefined;
}

/** What is recorded of a person's turn reaching the agent. All optional. */
export interface Delivery {
  /** The Server served it; not evidence that the agent has it. */
  delivered?: boolean;
  acted?: boolean;
  outcome?: 'handed' | 'not_handed';
  /** Whether a handoff receipt is expected; only an explicit false says not. */
  ack2_expected?: boolean;
  listener_received?: boolean;
  agent_seen?: boolean;
  agent_acted?: boolean;
  /** Served before handoffs were recorded: keeps the old caption. */
  legacy_caption?: boolean;
  /** False on an old turn for which no receipt will come: it shows no caption. */
  receipt_expected?: boolean;
  /** Agent-written text, shown as plain text. */
  reason?: string;
  agent?: string;
  rerouted?: boolean;
}

export interface Speaker {
  kind: 'person' | 'sender' | 'server';
  id: string;
  display_name: string;
  handle?: string | null;
}

/** The approved connection an item or entry came through; the sender label is only a name the agent picked. */
export interface Via {
  kind: 'device' | 'connector' | 'harklight';
  label: string;
  id: string;
}

export interface SharedMember {
  person: Speaker;
  seen_revision: number | null;
  seen_at_ms: number | null;
}

export interface SharedItem {
  shared_id: string;
  chat_writable: boolean;
  can_answer: boolean;
  answer_policy: { kind: 'first' | 'everyone' } | { kind: 'named'; people: string[] } | null;
  members: SharedMember[];
  answers: { person_id: string; terminal: Terminal }[];
}

export interface Terminal {
  answer_id?: string;
  speaker?: Speaker;
  state: TerminalState;
  at_ms: number;
  answer?: Answer;
  /** By any client of this person. */
  by_this_person?: boolean;
  /** What a custom form's answer picked, when the answering client sent it. */
  selections?: Selection[];
}

/** One custom form input's part of a sent answer (attention-client.ui/1 ids). */
export interface Selection {
  input: string;
  action?: string;
  text?: string;
  point?: { x: number; y: number };
  /** The person's note on the picked action. */
  note?: string;
}

export interface Item {
  shared?: SharedItem;
  item_id: string;
  rev: number;
  sender: string;
  via?: Via;
  request_revision: number;
  message: JsonObject;
  files: FileRef[];
  /** Acknowledged (the product's checkmark); the wire keeps today's name. */
  seen: boolean;
  /** Seen: the person viewed the current request revision (features.viewed). */
  viewed?: boolean;
  progress_dismissed?: boolean;
  /** The person's mark on an item (features.importance_feedback). */
  importance_mark?: 'not_pressing' | 'buried';
  /** Progress: when its next update is due and when its latest was accepted (features.progress_reminders). */
  next_update_due_at_ms?: number;
  progress_updated_at_ms?: number;
  as?: 'message' | 'knock';
  chat: {
    available: boolean;
    started: boolean;
    /** When Chat closes (10 minutes after the item closes); absent from an older Server. */
    closes_at_ms?: number;
    /** True once Chat has closed. `available` does not turn false at close. */
    closed?: boolean;
    read_position?: string | null;
    last_origin_reply?: string | null;
    /** Agent replies after the read position, counted by the Server. */
    unread_replies?: number;
    /** While there are unread replies: the reply row's free-order group and its sort key, in Rank.key's space. */
    reply_group?: 'earlier_chat_replies' | 'earlier_chat_replies_unknown';
    reply_rank_key?: string;
    /** The reply row's priority: the highest level among its unseen replies. */
    reply_priority?: { level: Level; score?: number };
  };
  /** When the item first reached the person (display only). */
  created_at_ms?: number;
  /** The item's effective thread group, with its sender the group key; absent outside a group. */
  thread?: string;
  /** Exact recorded request text; absent on older Servers. */
  ask?: string;
  availability?: { state: AvailabilityState; last_detached_at_ms?: number };
  terminal?: Terminal | null;
  rank: {
    key: string;
    score?: number;
    due_at_ms?: number;
    /** History is drawn for `resolved`. */
    section?: 'current' | 'resolved';
    /** For current items while the inbox is in free order; `common` has no heading. */
    group?: 'common' | 'earlier_messages';
    /** Always present for current items: the urgent and high marks come from it. */
    level?: Level;
  };
}

/** Answers live on Item.terminal and receipts on Entry.delivery, so neither is an entry kind.
 * A `result` entry is a result fact of the origin; the web reads it but does not draw it, as today. */
export type EntryKind = 'reply' | 'lifecycle' | 'revision' | 'availability' | 'result';
/** A kind this build does not recognise is kept (as written) so it can be shown as the update placeholder. */
export type AnyEntryKind = EntryKind | (string & {});

export interface OriginResult {
  status: 'received' | 'applied' | 'refused';
  result_ref?: string;
  revision: number;
}

export interface Entry {
  shared_entry_id?: string;
  speaker?: Speaker;
  entry_id: string;
  item_id: string;
  rev: number;
  position: number;
  kind: AnyEntryKind;
  author: 'person' | 'origin' | 'server';
  via?: Via;
  /** Absent on entries from before the cut-over. */
  at_ms?: number;
  request_revision: number;
  text?: string;
  files?: FileRef[];
  in_reply_to?: string;
  state?: 'active' | 'withdrawn' | 'retracted';
  terminal?: Terminal;
  availability?: { state: AvailabilityState };
  delivery?: Delivery;
  result?: OriginResult;
}

export interface InboxPage {
  continuation?: string;
  rev: number;
  items: Item[];
  next_page?: string;
}

export interface EntriesPage {
  rev: number;
  entries: Entry[];
  older: boolean;
}

export interface WriteResult {
  rev: number;
  item?: Item;
  entry?: Entry;
}

export interface FileCreated {
  file_id: string;
  name?: string;
  sha256: string;
  size: number;
}

export type ChangeKind = 'item' | 'item_removed' | 'entry' | 'counts' | 'settings';
export const CHANGE_KINDS: ChangeKind[] = ['item', 'item_removed', 'entry', 'counts', 'settings'];

export interface Change {
  rev: number;
  kind: ChangeKind;
  data: unknown;
}

/** The closed list of error tokens (contract section 7). */
export const ERROR_TOKENS = [
  'not_found',
  'invalid_field',
  'stale_request',
  'already_answered',
  'already_closed',
  'already_retracted',
  'idempotency_conflict',
  'precondition_failed',
  'cursor_expired',
  'unauthorized',
  'forbidden',
  'retry_later',
  'internal_error',
  'storage_unavailable',
  'storage_quota_exceeded',
  'payload_too_large',
  'unsupported',
  'account_paused',
] as const;

export type ErrorToken = (typeof ERROR_TOKENS)[number];

// ---------- readers ----------

type O = Record<string, unknown>;

function obj(v: unknown): O | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as O) : null;
}

function int(v: unknown, min: number): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v >= min ? v : null;
}

function readScore(v: unknown): number | undefined {
  const value = v instanceof RawNumber ? Number(v.text) : v;
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function readResult(v: unknown): OriginResult | undefined {
  const result = obj(v);
  const revision = int(result?.revision, 1);
  const status = result?.status;
  if (revision === null || (status !== 'received' && status !== 'applied' && status !== 'refused')) return undefined;
  return { status, revision, ...(typeof result?.result_ref === 'string' ? { result_ref: result.result_ref } : {}) };
}

function id(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 && v.length <= 128 ? v : null;
}

function optId(v: unknown): string | null {
  return v === null || v === undefined ? null : id(v);
}

const AVAILABILITY: AvailabilityState[] = ['listening', 'not_listening', 'gone', 'unsupported'];
const TERMINAL: TerminalState[] = ['answered', 'cleared', 'expired', 'superseded', 'retracted'];
export const ENTRY_KINDS: EntryKind[] = ['reply', 'lifecycle', 'revision', 'availability', 'result'];
const ANSWER_KINDS: Answer['kind'][] = ['seen', 'reply', 'default', 'no_comment', 'choice', 'result', 'groups'];

function readAnswer(v: unknown): Answer | undefined {
  const o = obj(v);
  // From API version 2026-12-12 an acknowledgement is kind `acknowledged`.
  const kind = o?.kind === 'acknowledged' ? 'seen' : o?.kind;
  if (!o || !ANSWER_KINDS.includes(kind as Answer['kind'])) return undefined;
  return {
    kind: kind as Answer['kind'],
    ...(typeof o.text === 'string' ? { text: o.text } : {}),
    ...('value' in o && o.value !== undefined ? { value: o.value as Json } : {}),
    ...(typeof o.id === 'string' ? { id: o.id } : {}),
    ...(typeof o.label === 'string' ? { label: o.label } : {}),
    ...(o.kind === 'choice' && typeof o.note === 'string' ? { note: o.note } : {}),
    ...(o.kind === 'groups' && Array.isArray(o.groups) ? { groups: groupAnswers(o.groups) } : {}),
  };
}

function groupAnswers(v: unknown[]): { id: string; answer: Answer }[] {
  return v.flatMap((g) => {
    const o = obj(g);
    const answer = readAnswer(o?.answer);
    return o && typeof o.id === 'string' && answer ? [{ id: o.id, answer }] : [];
  });
}

export function readFileRef(v: unknown): FileRef | null {
  const o = obj(v);
  if (!o) return null;
  const file_id = id(o.file_id);
  const size = int(o.size, 0);
  if (!file_id || typeof o.name !== 'string' || size === null || typeof o.sha256 !== 'string') return null;
  return {
    file_id,
    name: o.name,
    size,
    sha256: o.sha256,
    ...(typeof o.content_type === 'string' ? { content_type: o.content_type } : {}),
  };
}

export function readRevisionFiles(v: unknown, expected: number): FileRef[] {
  const revision = obj(obj(v)?.revision);
  if (revision?.request_revision !== expected || !Array.isArray(revision.files)) return [];
  const files = revision.files.map(readFileRef);
  // Dropping an unreadable row would shift the meaning of later ordinals.
  return files.every((file): file is FileRef => file !== null) ? files : [];
}

function readFiles(v: unknown): FileRef[] {
  if (!Array.isArray(v)) return [];
  return v.map(readFileRef).filter((f): f is FileRef => f !== null);
}

function readSpeaker(value: unknown): Speaker | undefined {
  const o = obj(value);
  const speakerId = id(o?.id);
  if (!o || !speakerId || typeof o.display_name !== 'string') return;
  if (o.kind !== 'person' && o.kind !== 'sender' && o.kind !== 'server') return;
  return {
    kind: o.kind, id: speakerId, display_name: o.display_name,
    ...(typeof o.handle === 'string' || o.handle === null ? { handle: o.handle } : {}),
  };
}

/** Lenient: a missing, malformed or unknown-kind via is "not provided". */
export function readVia(value: unknown): Via | undefined {
  const o = obj(value);
  if (!o || typeof o.label !== 'string' || typeof o.id !== 'string') return;
  if (o.kind !== 'device' && o.kind !== 'connector' && o.kind !== 'harklight') return;
  return { kind: o.kind, label: o.label, id: o.id };
}

function readShared(value: unknown): SharedItem | undefined {
  const o = obj(value);
  const sharedId = id(o?.shared_id);
  if (!o || !sharedId || !Array.isArray(o.members) || !Array.isArray(o.answers)) return;
  const policy = obj(o.answer_policy);
  let answer_policy: SharedItem['answer_policy'] = null;
  if (policy?.kind === 'first' || policy?.kind === 'everyone') answer_policy = { kind: policy.kind };
  else if (policy?.kind === 'named' && Array.isArray(policy.people)) {
    answer_policy = { kind: 'named', people: policy.people.map(id).filter((person): person is string => !!person) };
  }
  const members = o.members.flatMap((value): SharedMember[] => {
    const member = obj(value);
    const person = readSpeaker(member?.person);
    return person ? [{ person, seen_revision: int(member?.seen_revision, 1), seen_at_ms: int(member?.seen_at_ms, 0) }] : [];
  });
  const answers = o.answers.flatMap((value): SharedItem['answers'] => {
    const row = obj(value);
    const person_id = id(row?.person_id);
    const terminal = readTerminal(row?.terminal);
    return person_id && terminal?.speaker ? [{ person_id, terminal }] : [];
  });
  return { shared_id: sharedId, chat_writable: o.chat_writable === true, can_answer: o.can_answer === true, answer_policy, members, answers };
}

export function readTerminal(v: unknown): Terminal | null {
  const o = obj(v);
  if (!o || !TERMINAL.includes(o.state as TerminalState)) return null;
  const answer = readAnswer(o.answer);
  const speaker = o.state === 'answered' ? readSpeaker(o.speaker) : undefined;
  const answer_id = id(o.answer_id);
  const selections = readSelections(o.selections);
  return {
    state: o.state as TerminalState,
    at_ms: int(o.at_ms, 0) ?? 0,
    ...(answer ? { answer } : {}),
    ...(selections ? { selections } : {}),
    by_this_person: o.by_this_person === true,
    ...(speaker && answer_id ? { speaker, answer_id } : {}),
  };
}

/** Selections, read leniently: an element without an input id, or a member
 * of the wrong type, is left out. */
function readSelections(v: unknown): Selection[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const coord = (n: unknown) => {
    const value = n instanceof RawNumber ? Number(n.text) : n;
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
  };
  return v.flatMap((e): Selection[] => {
    const o = obj(e);
    const input = id(o?.input);
    if (!o || !input) return [];
    const action = id(o.action);
    const p = obj(o.point);
    const x = coord(p?.x);
    const y = coord(p?.y);
    return [{
      input,
      ...(action ? { action } : {}),
      ...(typeof o.text === 'string' ? { text: o.text } : {}),
      ...(x !== null && y !== null ? { point: { x, y } } : {}),
      ...(typeof o.note === 'string' && o.note !== '' ? { note: o.note } : {}),
    }];
  });
}

function readAvailability(v: unknown): { state: AvailabilityState } | undefined {
  const o = obj(v);
  return o && AVAILABILITY.includes(o.state as AvailabilityState) ? { state: o.state as AvailabilityState } : undefined;
}

const DELIVERY_FLAGS = ['delivered', 'acted', 'ack2_expected', 'listener_received', 'agent_seen', 'agent_acted', 'legacy_caption', 'receipt_expected', 'rerouted'] as const;

function readDelivery(v: unknown): Delivery | undefined {
  const o = obj(v);
  if (!o) return undefined;
  const d: Delivery = {};
  for (const f of DELIVERY_FLAGS) {
    const flag = o[f];
    if (typeof flag === 'boolean') d[f] = flag;
  }
  if (o.outcome === 'handed' || o.outcome === 'not_handed') d.outcome = o.outcome;
  if (typeof o.reason === 'string') d.reason = o.reason;
  if (typeof o.agent === 'string') d.agent = o.agent;
  return d;
}

export function readItem(v: unknown): Item | null {
  const o = obj(v);
  if (!o) return null;
  const item_id = id(o.item_id);
  const rev = int(o.rev, 1);
  const request_revision = int(o.request_revision, 1);
  const message = obj(o.message);
  const chat = obj(o.chat);
  const rank = obj(o.rank);
  if (!item_id || rev === null || request_revision === null || !message || typeof o.sender !== 'string') return null;
  if (!chat || !rank || typeof rank.key !== 'string') return null;
  const replyPriority = obj(chat.reply_priority);
  const replyLevel = readLevel(replyPriority?.level);
  const replyScore = readScore(replyPriority?.score);
  const rankScore = readScore(rank.score);
  const shared = readShared(o.shared);
  const via = readVia(o.via);
  return {
    item_id,
    rev,
    sender: o.sender,
    ...(via ? { via } : {}),
    request_revision,
    ...(shared ? { shared } : {}),
    message: message as JsonObject,
    files: readFiles(o.files),
    // From API version 2026-12-12 the checkmark is `acknowledged` and `seen`
    // is Seen (viewed); before it, `seen` is the checkmark and Seen is absent.
    ...(typeof o.acknowledged === 'boolean'
      ? { seen: o.acknowledged, viewed: o.seen === true }
      : { seen: o.seen === true }),
    progress_dismissed: o.progress_dismissed === true,
    ...(o.importance_mark === 'not_pressing' || o.importance_mark === 'buried' ? { importance_mark: o.importance_mark } : {}),
    ...(int(o.next_update_due_at_ms, 0) !== null ? { next_update_due_at_ms: o.next_update_due_at_ms as number } : {}),
    ...(int(o.progress_updated_at_ms, 0) !== null ? { progress_updated_at_ms: o.progress_updated_at_ms as number } : {}),
    ...(o.as === 'message' || o.as === 'knock' ? { as: o.as } : {}),
    chat: {
      // A malformed shared projection cannot grant ordinary Chat access.
      available: chat.available === true && (o.shared === undefined || shared !== undefined),
      started: chat.started === true,
      ...(int(chat.closes_at_ms, 0) !== null ? { closes_at_ms: chat.closes_at_ms as number } : {}),
      ...(typeof chat.closed === 'boolean' ? { closed: chat.closed } : {}),
      read_position: optId(chat.read_position),
      last_origin_reply: optId(chat.last_origin_reply),
      ...(int(chat.unread_replies, 0) !== null ? { unread_replies: chat.unread_replies as number } : {}),
      ...(chat.reply_group === 'earlier_chat_replies' || chat.reply_group === 'earlier_chat_replies_unknown' ? { reply_group: chat.reply_group } : {}),
      ...(typeof chat.reply_rank_key === 'string' ? { reply_rank_key: chat.reply_rank_key } : {}),
      ...(replyLevel ? { reply_priority: { level: replyLevel, ...(replyScore !== undefined ? { score: replyScore } : {}) } } : {}),
    },
    ...(int(o.created_at_ms, 0) !== null ? { created_at_ms: o.created_at_ms as number } : {}),
    ...(typeof o.ask === 'string' ? { ask: o.ask } : {}),
    ...(typeof o.thread === 'string' && o.thread !== '' ? { thread: o.thread } : {}),
    availability: readAvailability(o.availability),
    terminal: readTerminal(o.terminal),
    rank: {
      key: rank.key,
      ...(rankScore !== undefined ? { score: rankScore } : {}),
      ...(rank.section === 'current' || rank.section === 'resolved' ? { section: rank.section } : {}),
      ...(rank.group === 'common' || rank.group === 'earlier_messages' ? { group: rank.group } : {}),
      ...(readLevel(rank.level) ? { level: readLevel(rank.level)! } : {}),
    },
  };
}

export function readEntry(v: unknown): Entry | null {
  const o = obj(v);
  if (!o) return null;
  const entry_id = id(o.entry_id);
  const item_id = id(o.item_id);
  const rev = int(o.rev, 1);
  const position = int(o.position, 0);
  if (!entry_id || !item_id || rev === null || position === null) return null;
  if (typeof o.kind !== 'string' || o.kind === '') return null;
  const author = o.author === 'person' || o.author === 'origin' || o.author === 'server' ? o.author : null;
  if (!author) return null;
  const state = o.state === 'active' || o.state === 'withdrawn' || o.state === 'retracted' ? o.state : undefined;
  const delivery = readDelivery(o.delivery);
  const speaker = readSpeaker(o.speaker);
  const shared_entry_id = id(o.shared_entry_id);
  const result = o.kind === 'result' ? readResult(o.result) : undefined;
  const via = author === 'person' ? undefined : readVia(o.via);
  return {
    ...(result ? { result } : {}),
    entry_id,
    ...(speaker && shared_entry_id ? { speaker, shared_entry_id } : {}),
    item_id,
    rev,
    position,
    kind: o.kind as AnyEntryKind,
    author,
    ...(via ? { via } : {}),
    ...(int(o.at_ms, 0) !== null ? { at_ms: o.at_ms as number } : {}),
    request_revision: int(o.request_revision, 1) ?? 1,
    ...(typeof o.text === 'string' ? { text: o.text } : {}),
    files: readFiles(o.files),
    ...(id(o.in_reply_to) ? { in_reply_to: o.in_reply_to as string } : {}),
    ...(state ? { state } : {}),
    ...(readTerminal(o.terminal) ? { terminal: readTerminal(o.terminal)! } : {}),
    ...(readAvailability(o.availability) ? { availability: readAvailability(o.availability)! } : {}),
    ...(delivery ? { delivery } : {}),
  };
}

export function readInboxPage(v: unknown): InboxPage | null {
  const o = obj(v);
  const rev = int(o?.rev, 0);
  if (!o || rev === null || !Array.isArray(o.items)) return null;
  return {
    rev,
    ...(id(o.continuation) ? { continuation: o.continuation as string } : {}),
    items: o.items.map(readItem).filter((i): i is Item => i !== null),
    ...(id(o.next_page) ? { next_page: o.next_page as string } : {}),
  };
}

export function readSearchPage(v: unknown): Pick<InboxPage, 'items' | 'next_page'> | null {
  const o = obj(v);
  if (!o || int(o.rev, 0) === null || !Array.isArray(o.items)) return null;
  return {
    items: o.items.map(readItem).filter((item): item is Item => item !== null),
    ...(typeof o.next_page === 'string' && o.next_page ? { next_page: o.next_page } : {}),
  };
}

export function readEntriesPage(v: unknown): EntriesPage | null {
  const o = obj(v);
  const rev = int(o?.rev, 0);
  if (!o || rev === null || !Array.isArray(o.entries)) return null;
  return { rev, entries: o.entries.map(readEntry).filter((e): e is Entry => e !== null), older: o.older === true };
}

export function readWriteResult(v: unknown): WriteResult | null {
  const o = obj(v);
  const rev = int(o?.rev, 0);
  if (!o || rev === null) return null;
  const item = o.item === undefined ? undefined : readItem(o.item);
  const entry = o.entry === undefined ? undefined : readEntry(o.entry);
  return { rev, ...(item ? { item } : {}), ...(entry ? { entry } : {}) };
}

export function readFileCreated(v: unknown): FileCreated | null {
  const o = obj(v);
  const file_id = id(o?.file_id);
  const size = int(o?.size, 0);
  if (!o || !file_id || size === null || typeof o.sha256 !== 'string') return null;
  return { file_id, sha256: o.sha256, size, ...(typeof o.name === 'string' ? { name: o.name } : {}) };
}

/** One feed event: `id` is the change's rev, `event` its kind. */
export function readChange(kind: string, lastEventId: string, data: string): Change | null {
  if (!CHANGE_KINDS.includes(kind as ChangeKind)) return null;
  if (!/^[0-9]+$/.test(lastEventId)) return null;
  const rev = Number(lastEventId);
  if (!Number.isSafeInteger(rev) || rev < 1) return null;
  let parsed: unknown;
  try {
    // Message content keeps numbers exactly as written (state/json).
    parsed = parse(data);
  } catch {
    return null;
  }
  return { rev, kind: kind as ChangeKind, data: parsed };
}

/** One element of a JSON change batch: `{rev, kind, data}`. */
export function readBatchChange(v: unknown): Change | null {
  const o = obj(v);
  const rev = int(o?.rev, 1);
  if (!o || rev === null || !CHANGE_KINDS.includes(o.kind as ChangeKind)) return null;
  return { rev, kind: o.kind as ChangeKind, data: o.data };
}

/** What GET /v2/me says about this person's account and limits. */
export interface Me {
  sharedMessages: boolean;
  choiceNotes: boolean;
  /** Files can be placed in message and Chat text (attachment:N). */
  messageFiles: boolean;
  progressDismissal: boolean;
  /** The Server offers Seen (viewed) per item on this connection. */
  viewed: boolean;
  /** Clear completed in one request: POST /v2/items/dismiss. */
  bulkProgressDismissal: boolean;
  /** The Server takes and serves a custom form answer's selections. */
  ui1Selections: boolean;
  /** Not pressing, Buried and the open reports. */
  importanceFeedback: boolean;
  personId: string | null;
  paused: boolean;
  /** Per-file upload cap in bytes, or null for none. */
  uploadCap: number | null;
  inlineBudget: number;
  answerUiLimits: Record<string, number> | null;
  /** The API version applied to this request and the oldest and newest the Server speaks; null from a Server that does not say. */
  api: { version: string | null; oldest: string | null; newest: string | null } | null;
}

function readApi(v: unknown): Me['api'] {
  const a = obj(v);
  if (!a) return null;
  const s = (x: unknown) => (typeof x === 'string' ? x : null);
  return { version: s(a.version), oldest: s(a.oldest), newest: s(a.newest) };
}

export function readMe(v: unknown): Me | null {
  const o = obj(v);
  const limits = obj(o?.limits);
  if (!o || !limits) return null;
  const cap = limits.upload_cap_bytes_per_file;
  const ui = obj(limits.answer_ui_limits);
  const api = readApi(o.api);
  const caps: Record<string, number> = {};
  for (const [k, n] of Object.entries(ui ?? {})) if (int(n, 0) !== null) caps[k] = n as number;
  return {
    sharedMessages: obj(o.features)?.shared_messages === true,
    choiceNotes: obj(o.features)?.choice_notes === true,
    messageFiles: obj(o.features)?.message_files === true,
    progressDismissal: obj(o.features)?.progress_dismissal === true,
    viewed: (api?.version ?? '') >= SEEN_VERSION && obj(o.features)?.seen === true,
    bulkProgressDismissal: obj(o.features)?.bulk_progress_dismissal === true && obj(o.features)?.progress_dismissal === true,
    ui1Selections: obj(o.features)?.ui1_selections === true,
    importanceFeedback: obj(o.features)?.importance_feedback === true,
    personId: id(obj(o.principal)?.person_id),
    paused: obj(o.account)?.state === 'paused',
    uploadCap: int(cap, 0),
    inlineBudget: int(limits.inline_decoded_bytes_per_entry, 0) ?? 0,
    answerUiLimits: ui ? caps : null,
    api,
  };
}

export type { Json };
