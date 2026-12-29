// The tab's in-memory state and the small subscription the UI reads it with.
// The client API v2 session writes it; components only read it and call actions.

import type { Ui1Limits } from '../ui1/validate';
import { isProcessNotice, seenWithoutAnswer } from './message';
import type { ChatSend, ConnectionState, HeldMessage, Thread } from './types';
import type { ServerView } from './view';
import type { ErrorDetails } from '../v2/errorLog';
import type { FrozenWrite } from '../v2/session';
import { v2Unread } from '../v2/model';

/**
 * A submission's state, carried by the control the person tapped: sending
 * (a spinner), accepted (it becomes the answered card or the Seen check) or
 * failed (the failure mark, with Retry). Refused means the message closed or
 * was retracted first: no Retry, a short reason line instead. A refusal
 * because the message changed clears it, and the current message shows.
 */
export type AnswerSendState = 'sending' | 'accepted' | 'failed' | 'refused' | 'inactive';

export interface LocalAnswer {
  files?: ChatSend['files'];
  /** Identifies the exact per-item intent even after its frozen body is released. */
  operationKey?: string;
  /** Revision captured by this answer, including an ordinary Detail intent. */
  requestRevision?: number;
  state: AnswerSendState;
  /** What the person picked, for the answered card. */
  label: string | null;
  seen: boolean;
  noComment: boolean;
  /** The control that was tapped: a choice id, 'no_comment', 'form' or 'seen'. */
  control: string;
  /** Typed text, kept so a failed reply can be retried as written. */
  text?: string;
  note?: string;
  /** A custom form's draft, kept so a failed form shows what Retry sends. */
  draft?: unknown;
  reason?: string;
  /** The frozen request, sent again unchanged (same Idempotency-Key) by Retry. */
  resend?: FrozenWrite;
}

export interface Dismissal {
  state: 'sending' | 'failed';
  reason?: string;
  /** Unknown outcomes retain exactly the original intent for replay. */
  resend?: FrozenWrite;
}

export interface State {
  connection: ConnectionState;
  internalError: ErrorDetails | null;
  pictureRetry: number;
  displayName: string | null;
  messages: Map<string, HeldMessage>;
  threads: Map<string, Thread>;
  /** The inbox order, sections and reply rows, built from the held items. */
  view: ServerView | null;
  answers: Map<string, LocalAnswer>;
  chatSends: ChatSend[];
  progressDismissal: boolean;
  /** The Server keeps Seen (viewed) per item, apart from Acknowledged. */
  personSeen: boolean;
  /** Clear completed goes in one request. */
  bulkProgressDismissal: boolean;
  dismissals: Map<string, Dismissal>;
  /** GET /v2/me offers Not pressing and Buried, and takes open reports. */
  importanceFeedback: boolean;
  /** Marks and Undos on their way, or that the Server did not take, by message key. */
  markWrites: Map<string, 'sending' | 'failed'>;
  /** True while older inbox pages remain on the Server. */
  morePages: boolean;
  /** The first inbox page has arrived. */
  loaded: boolean;
  chatAvailable: boolean;
  choiceNotes: boolean;
  /** The Server's features.message_files. */
  messageFiles?: boolean;
  /** Send a custom form answer's selections (the Server takes them). */
  ui1Selections: boolean;
  fileLimits: { inline: number; cap: number | null; ui1?: Ui1Limits } | null;
}

export function initialState(): State {
  return {
    connection: 'connecting',
    internalError: null,
    pictureRetry: 0,
    displayName: null,
    messages: new Map(),
    threads: new Map(),
    view: null,
    answers: new Map(),
    chatSends: [],
    progressDismissal: false,
    personSeen: false,
    bulkProgressDismissal: false,
    dismissals: new Map(),
    importanceFeedback: false,
    markWrites: new Map(),
    morePages: false,
    loaded: false,
    chatAvailable: true,
    fileLimits: null,
    choiceNotes: false,
    ui1Selections: false,
  };
}

type Listener = () => void;

/** A transaction-local Map: reads share the source; the first write copies it.
 * Only the native source or copy escapes into published state. Values remain
 * immutable: callers replace a changed message/thread/answer, never edit it.
 */
function draftMap<K, V>(source: Map<K, V>) {
  let copy: Map<K, V> | undefined;
  const writable = () => copy ??= new Map(source);
  const draft: Map<K, V> = new Proxy(source, {
    get(_target, property) {
      if (property === 'set') return (key: K, value: V) => {
        if (!(copy ?? source).has(key) || (copy ?? source).get(key) !== value) writable().set(key, value);
        return draft;
      };
      if (property === 'delete') return (key: K) => (copy ?? source).has(key) ? writable().delete(key) : false;
      if (property === 'clear') return () => { if ((copy ?? source).size) writable().clear(); };
      if (property === 'forEach') return (visit: (value: V, key: K, map: Map<K, V>) => void, context?: unknown) =>
        (copy ?? source).forEach((value, key) => visit.call(context, value, key, draft));
      const current = copy ?? source;
      const value = Reflect.get(current, property, current);
      return typeof value === 'function' ? value.bind(current) : value;
    },
  });
  return { draft, finish: () => copy ?? source };
}

export class Store {
  state: State = initialState();
  private listeners = new Set<Listener>();
  private scheduled = false;

  subscribe(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  /** Replace the state object so readers see a change, and notify once per tick. */
  update(fn: (s: State) => void): void {
    const messages = draftMap(this.state.messages);
    const threads = draftMap(this.state.threads);
    const answers = draftMap(this.state.answers);
    const dismissals = draftMap(this.state.dismissals);
    const next: State = {
      ...this.state,
      messages: messages.draft,
      threads: threads.draft,
      answers: answers.draft,
      dismissals: dismissals.draft,
      chatSends: [...this.state.chatSends],
    };
    fn(next);
    if (next.messages === messages.draft) next.messages = messages.finish();
    if (next.threads === threads.draft) next.threads = threads.finish();
    if (next.answers === answers.draft) next.answers = answers.finish();
    if (next.dismissals === dismissals.draft) next.dismissals = dismissals.finish();
    if (next.chatSends.length === this.state.chatSends.length &&
      next.chatSends.every((send, i) => send === this.state.chatSends[i])) next.chatSends = this.state.chatSends;
    this.state = next;
    if (!this.scheduled) {
      this.scheduled = true;
      queueMicrotask(() => {
        this.scheduled = false;
        for (const l of this.listeners) l();
      });
    }
  }
}

export function acknowledged(m: HeldMessage | undefined, local: LocalAnswer | undefined): boolean {
  return m?.terminal?.outcome?.kind === 'seen' || (!!local?.seen && local.state === 'accepted') || (!!m && seenWithoutAnswer(m));
}

// ---------- chat ----------

/** Items with a conversation accept replies in every message state. */
export function chatOpen(_t: Thread | undefined, m: HeldMessage | undefined): boolean {
  return !!m?.chat && !isProcessNotice(m);
}

/** Unread chat: the Server's count of agent replies after the read position. */
export function hasUnread(s: State, key: string): boolean {
  const held = s.messages.get(key);
  return held ? v2Unread(held, s.threads.get(key)) : false;
}
