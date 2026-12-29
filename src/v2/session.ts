import { removeRefs } from '../state/attachmentRefs';
import { answerForm, canReplyToChat, canStartChatSend, fyiSeen, isProgress, seenKeepsOpen } from '../state/message';
// The tab's session with Harklight Server over client API v2, behind the
// store and the actions the UI calls:
//
// - Snapshot Reader: GET /v2/inbox, /v2/items/{id} and /entries, by fetch.
// - Sync: one EventSource on GET /v2/changes. The cursor is the rev of the
//   last applied change; every resource is applied only if newer than held.
// - Actions: writes with an Idempotency-Key minted at the person's intent and
//   kept with the frozen request, resent with the same key after an unknown
//   outcome. Ordered per item, parallel across items. The write's response is
//   applied at once, by rev.
// - Error Log: Request-Id, status, token and closing reason.
//
// Writes never wait for the feed: the person can answer and chat while the
// feed reconnects.

import { withAccount } from '../accounts';
import type { MessageSearchPage, ShowDestination } from '../client';
import type { Config } from '../config';
import { parse } from '../state/json';
import type { LocalAnswer, Store } from '../state/store';
import type { ChatSend, HeldMessage, Json } from '../state/types';
import { selectionsOf, type Draft } from '../ui1/form';
import { keepSubmission, ui1Doc } from '../ui1/submissions';
import { parseUi1Limits } from '../ui1/validate';
import type { OpenContext } from '../state/importance';
import { ErrorLog, type ErrorDetails } from './errorLog';
import { browserDeviceName, FocusReporter, type FocusScreen } from './focus';
import { ApiError, call, NetworkError, newKey, seg, type ApiDeps, type Response2 } from './http';
import type { NotificationOpenResult } from './browserPush';
import { applyEntry, applyItem, applyRemoved, isOwnEntry, itemIdOf, keyOfItem, Model, toHeld, toWireFile, viewOf, wantThread } from './model';
import { readShow } from './show';
import { API_VERSION, SEEN_VERSION } from './version';
import {
  CHANGE_KINDS,
  readBatchChange,
  readChange,
  readEntriesPage,
  readEntry,
  readFileCreated,
  readInboxPage,
  readItem,
  readItemResponse,
  readMe,
  readRevisionFiles,
  readSearchPage,
  readWriteResult,
  type Change,
  type InboxPage,
  type Me,
  type WriteResult,
} from './wire';

/** The part of the browser's EventSource the session uses. */
export interface EventSourceLike {
  /** 0 connecting, 1 open, 2 closed. */
  readonly readyState: number;
  onopen: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  addEventListener(type: string, listener: (ev: { data: string; lastEventId: string }) => void): void;
  close(): void;
}

export type EventSourceFactory = (url: string) => EventSourceLike;

export interface V2Deps {
  config: Config;
  store: Store;
  /** The account this session is for, where the site holds several. `fetch` must name it too. */
  account?: string | null;
  fetch: typeof fetch;
  eventSource: EventSourceFactory;
  /** The sign-in ended; the tab must leave for sign-in. */
  onSessionEnded: () => void;
  /** Scheme, host and port, for tests outside a browser. Empty in the page. */
  origin?: string;
  setTimer?: (fn: () => void, ms: number) => unknown;
  log?: ErrorLog;
  /** A feed silent this long (no change, no heartbeat) is treated as dead. Default 60 s. */
  livenessMs?: number;
}

/** Retry delays: from 1 s, doubling, capped at 60 s (spec section 6.1). */
export const BACKOFF_MS = [1000, 2000, 4000, 8000, 16000, 32000, 60000];
/** A 503 is resent this many times, after its Retry-After, before it shows as failed. */
const BUSY_RESENDS = 2;
/** At most this many older pages of one conversation are read. */
const ENTRY_PAGES = 20;
/** How often a paused tab asks whether the pause is lifted. */
const PAUSE_POLL_MS = 60_000;

/** A write as frozen at the person's intent: resent unchanged, with the same key. */
export interface FrozenWrite {
  type: 'v2';
  op: string;
  method: 'POST' | 'PUT';
  path: string;
  body: unknown;
  key: string;
  explicit?: boolean;
}

class Ended extends Error {}

/**
 * The feed can bring the person's own chat turn before the reply's response
 * arrives. A person turn that looks like the oldest pending send hides it, so
 * the chat never shows it twice. It does not settle it: the turn may be the
 * same text from another device, so only the send's own response, replay or
 * failure does.
 */
function markLookalike(s: import('../state/store').State, key: string | undefined, e: import('./wire').Entry, personId: string | null): void {
  if (!key || e.kind !== 'reply' || !isOwnEntry(e, personId)) return;
  if (s.chatSends.some((c) => c.lookalike === e.entry_id)) return;
  const i = s.chatSends.findIndex(
    (c) => c.key === key && c.state === 'sending' && !c.lookalike && c.text === (e.text ?? '') && c.files.length === (e.files?.length ?? 0),
  );
  if (i >= 0) s.chatSends = s.chatSends.map((c, j) => (j === i ? { ...c, lookalike: e.entry_id } : c));
}

/** One question's answer in a grouped request: a choice (with its note) or the Other text alone. */
export interface GroupAnswer {
  id: string;
  choice?: string;
  comment?: string;
}

export class V2Session {
  readonly log: ErrorLog;
  private model = new Model();
  private api: ApiDeps;
  private focus?: FocusReporter;
  private showNavigation?: (destination: ShowDestination) => void;
  /** The rev of the last change applied from the feed. */
  private cursor = 0;
  private sharedMessages = false;
  private acknowledgeRoute = 'seen';
  private continuation: string | null = null;
  private scopeGeneration = 0;
  private feed: EventSourceLike | null = null;
  private nextPage: string | null = null;
  private paging: Promise<boolean> | null = null;
  private stopped = false;
  private attempt = 0;
  private retry: (() => void) | null = null;
  private recovering = false;
  private baselining = false;
  private discovering = false;
  private pendingUpgrade: Me | null = null;
  private feedFault = false;
  private internalFaults = new Map<string, ApiError>();
  private requestErrors = new Map<string, ErrorDetails>();
  private failedEntryReads = new Set<string>();
  private readsInFlight = new Set<string>();
  /** Conversations read or being read: whole (`full`) or just the newest page, for a reply row. */
  private entriesGeneration = 0;
  private entriesLoading = new Map<string, { run: Promise<void>; full: boolean }>();
  /** The person left (sign-out): nothing restarts, not even a lifted pause. */
  private left = false;
  /** A GET /v2/me poll for the end of a pause is scheduled. */
  private pausePolling = false;
  private queues = new Map<string, Promise<void>>();
  /** Pre-submit uploads shared by draft editors across remounts. */
  private stagedFiles = new Map<string, { promise: Promise<string>; handle?: string; used: boolean; discarded: boolean }>();
  /** Files of a chat send: their upload keys and, once uploaded, their ids. */
  private chatFiles = new Map<string, { keys: Map<string, string>; ids: Map<string, string> }>();
  /** Chat sends with no response yet, resent with the same key once the feed is back. */
  private chatWaiting = new Set<string>();
  /** Answers resent once already after an unknown outcome (by key). */
  private autoResent = new Set<string>();
  private answerWaiting = new Set<string>();
  /** Whether GET /v2/me has been read: until then it is not known if opens are reported. */
  private meRead = false;
  private heldOpens: (() => void)[] = [];

  constructor(private deps: V2Deps) {
    this.log = deps.log ?? new ErrorLog();
    this.api = {
      base: `${deps.origin ?? ''}${deps.config.apiPath}`,
      fetch: (input, init) => deps.fetch(input, this.sharedMessages
        ? { ...init, headers: { ...init?.headers, 'harklight-features': 'shared_messages' } }
        : init),
      log: this.log,
      internalFaults: this.internalFaults,
      onInternalError: (key, details) => {
        this.requestErrors.delete(key);
        this.requestErrors.set(key, details);
        if (!this.feedFault || details.op === 'changes') {
          this.store.update((s) => { s.internalError = details; });
        }
      },
      onSuccess: (key) => {
        this.internalFaults.delete(key);
        const previous = this.requestErrors.get(key);
        this.requestErrors.delete(key);
        if (previous && this.store.state.internalError === previous && !this.feedFault) {
          this.store.update((s) => { s.internalError = this.latestRequestError(); });
        }
      },
    };
  }

  private latestRequestError(): ErrorDetails | null {
    return [...this.requestErrors.values()].at(-1) ?? null;
  }

  private get store(): Store {
    return this.deps.store;
  }

  private timer(fn: () => void, ms: number): void {
    (this.deps.setTimer ?? setTimeout)(fn, ms);
  }

  /**
   * Writes never wait for the feed: the person can answer and chat while it
   * reconnects. Only a sign-in that ended, a paused account or a failure that
   * a retry will not fix stops them.
   */
  canWrite(s: { connection: string; loaded: boolean }): boolean {
    return s.loaded && (s.connection === 'connected' || s.connection === 'reconnecting' || s.connection === 'connecting');
  }

  async pictureBytes(id: string): Promise<ArrayBuffer> {
    const result = await call(this.api, `/files/${seg(id)}`, {
      op: 'file_preview', responseBytes: true, automatic: true,
    });
    return result.body as ArrayBuffer;
  }

  async revisionFiles(itemId: string, revision: number) {
    const result = await call(this.api, `/items/${seg(itemId)}/revisions/${revision}`, {
      op: 'revision_files', automatic: true,
    });
    return readRevisionFiles(result.body, revision).map(toWireFile);
  }

  /** Native download links cannot carry the feature header. */
  downloadBytes(id: string): Promise<ArrayBuffer> {
    return call(this.api, `/files/${seg(id)}`, { op: 'download_file', responseBytes: true }).then((result) => result.body as ArrayBuffer);
  }

  /** Where a file is read from. */
  fileHref(fileId: string, shared = false): string | null {
    if (shared) return null;
    return withAccount(`${this.deps.config.apiPath}/files/${seg(fileId)}`, this.deps.account);
  }

  // ---------- starting and stopping ----------

  start(): void {
    this.stopped = false;
    this.left = false;
    void this.baseline(false);
  }

  stop(): void | Promise<void> {
    for (const [key, file] of this.stagedFiles) if (!file.used) this.discardFile(key);
    this.stopped = true;
    this.left = true;
    this.closeFeed();
    return this.focus?.signOut();
  }

  /**
   * The tab shows another account now. The feed stops; what the tab holds and
   * sends already under way stay, and finish as this account.
   */
  pause(): void {
    this.stopped = true;
    this.left = true;
    this.retry = null;
    this.closeFeed();
    void this.focus?.leave('not_in_front');
    this.focus = undefined;
  }

  /** The tab shows this account again: carry on from the cursor. */
  resume(): void {
    this.left = false;
    if (this.store.state.connection === 'inactive') return this.nudge(true);
    this.stopped = false;
    this.attempt = 0;
    if (this.store.state.connection === 'failed') return this.tryAgain();
    if (this.store.state.loaded) void this.recover();
    else void this.baseline(false);
  }

  reportFocus(screen: FocusScreen): void {
    if (!this.deps.config.flags.webClient || this.stopped || !this.store.state.loaded) return;
    // Focus failures use the same private log without affecting the UI or feed.
    const { base, fetch, log } = this.api;
    this.focus ??= new FocusReporter({ base, fetch, log }, browserDeviceName(navigator.userAgent),
      async (show, owns) => {
        if (show.target !== 'url') return this.prepareShow(show.item_id, show.target, owns);
        const navigate = this.showNavigation;
        if (navigate && owns() && !this.stopped) return () => navigate({ target: 'url', url: show.url });
      }, this.deps.account);
    this.focus.update(screen);
  }

  opened(): void { this.focus?.opened(); }

  onShow(navigate: (destination: ShowDestination) => void): () => void {
    this.showNavigation = navigate;
    return () => { if (this.showNavigation === navigate) this.showNavigation = undefined; };
  }

  async openNotification(intent: string, owns: () => boolean): Promise<NotificationOpenResult> {
    if (!this.deps.config.flags.browserPush || !owns() || this.stopped) return 'unavailable';
    const generation = this.scopeGeneration;
    const current = () => owns() && !this.stopped && generation === this.scopeGeneration;
    try {
      const response = await this.get(`/browser-push/intents/${seg(intent)}`, 'notification_intent');
      if (!current()) return 'unavailable';
      const { item_id: id } = (response.body ?? {}) as { item_id?: unknown };
      if (typeof id !== 'string' || !id) return 'unavailable';
      const navigate = await this.prepareShow(id, 'message', current, true, 'notification');
      if (!navigate || !current()) return 'unavailable';
      navigate();
      return 'opened';
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return 'sign-in-required';
      if (error instanceof ApiError && error.status === 404) return 'unavailable';
      return 'failed';
    }
  }

  /** Prepare navigation without holding the Focus PUT lock across the item read. */
  private async prepareShow(itemId: string, target: 'message' | 'chat' | 'thread', owns: () => boolean,
    freshQuestion = false, from?: 'notification'): Promise<(() => void) | undefined> {
    if (!owns() || !this.showNavigation || this.stopped) return;
    const generation = this.scopeGeneration;
    let key = this.model.keyFor(itemId);
    if (freshQuestion || !key || !this.store.state.messages.has(key)) {
      try {
        const r = await this.get(`/items/${seg(itemId)}`, 'item');
        if (!owns() || this.stopped || generation !== this.scopeGeneration) return;
        const item = readItemResponse(r.body);
        if (!item || item.item_id !== itemId) return;
        if (freshQuestion && (item.terminal || item.shared?.can_answer === false)) return;
        this.applyResources({ item });
        key = this.model.keyFor(itemId);
      } catch (error) {
        if (freshQuestion) throw error;
        // An unavailable item has no destination, just as in the normal item read.
        return;
      }
    }
    const navigate = this.showNavigation;
    if (key && navigate && owns() && !this.stopped) {
      const selected = key;
      return () => navigate({ target, key: selected, ...(from ? { from } : {}) });
    }
  }

  /** Try now instead of waiting, for example when the network comes back. */
  nudge(foreground = false): void {
    // The switch can be turned off while the tab is away.
    if (foreground && !this.stopped && this.store.state.importanceFeedback) void this.readMe();
    if (foreground && this.feedFault) return this.tryAgain();
    if (foreground && !this.stopped && this.internalFaults.size > 0) this.retryAutomaticRequests();
    if (foreground && this.store.state.connection === 'inactive' && !this.pausePolling && !this.left) {
      this.pausePolling = true;
      void this.pollPause();
    }
    if (this.stopped || !this.retry) return;
    const run = this.retry;
    this.retry = null;
    this.attempt = 0;
    run();
  }

  /** After a failure a retry will not fix: start again, keeping what the tab holds. */
  tryAgain(): void {
    if (this.stopped) return;
    if (this.store.state.connection !== 'failed') {
      const op = this.store.state.internalError?.op;
      if (op) this.retryAutomaticRequests(op);
      return;
    }
    this.attempt = 0;
    if (this.feedFault) {
      this.feedFault = false;
      this.internalFaults.clear();
      this.store.update((s) => {
        s.internalError = null;
        s.connection = s.loaded ? 'reconnecting' : 'connecting';
      });
    }
    // Resume from the cursor when the tab holds an inbox, so nothing between
    // it and now is skipped; only a tab that never loaded starts afresh.
    if (this.store.state.loaded) void this.recover();
    else void this.baseline(false);
  }

  private retryAutomaticRequests(op?: string): void {
    const operations = new Set<string>();
    for (const key of this.internalFaults.keys()) {
      const operation = key.slice(0, key.indexOf(':'));
      if (op && operation !== op) continue;
      operations.add(operation);
      this.internalFaults.delete(key);
    }
    if (operations.size === 0) return;
    this.store.update((s) => {
      if (operations.has('file_preview')) s.pictureRetry++;
    });
    if (operations.has('inbox')) void this.loadMore();
    if (operations.has('entries')) {
      for (const key of this.failedEntryReads) {
        const full = this.entriesLoading.get(key)?.full;
        this.entriesLoading.delete(key);
        if (this.store.state.messages.has(key)) void this.loadEntries(key, { full });
      }
      this.failedEntryReads.clear();
    }
    if (operations.has('me')) {
      if (this.sharedMessages) void this.readMe();
      else void this.discoverLegacy();
    }
  }

  private later(run: () => void): void {
    const delay = BACKOFF_MS[Math.min(this.attempt, BACKOFF_MS.length - 1)];
    this.attempt++;
    this.retry = run;
    this.timer(() => {
      if (this.retry !== run) return;
      this.retry = null;
      run();
    }, delay);
  }

  private ended(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.focus?.dispose();
    this.closeFeed();
    this.store.update((s) => {
      s.connection = 'ended';
    });
    this.deps.onSessionEnded();
  }

  /**
   * The account is paused (403 account_paused): what the tab holds stays
   * readable, nothing is sent, and the notice says messages are paused.
   */
  private inactive(): void {
    this.stopped = true;
    this.closeFeed();
    this.store.update((s) => {
      s.connection = 'inactive';
    });
    // One poller, however many reads, writes or feeds reported the pause.
    if (this.pausePolling) return;
    this.pausePolling = true;
    this.timer(() => void this.pollPause(), PAUSE_POLL_MS);
  }

  /** GET /v2/me stays answerable while paused: ask it until the pause is lifted, then carry on from the cursor. */
  private async pollPause(): Promise<void> {
    if (this.left || this.store.state.connection !== 'inactive') {
      this.pausePolling = false;
      return;
    }
    try {
      const me = await this.readMe();
      if (this.left) {
        this.pausePolling = false;
        return;
      }
      if (me && !me.paused) {
        this.pausePolling = false;
        this.stopped = false;
        this.attempt = 0;
        this.store.update((s) => {
          s.connection = 'reconnecting';
        });
        if (this.store.state.loaded) void this.recover();
        else void this.baseline(false);
        return;
      }
    } catch (e) {
      if (e instanceof ApiError && e.token === 'internal_error') {
        this.pausePolling = false;
        return;
      }
    }
    this.timer(() => void this.pollPause(), PAUSE_POLL_MS);
  }

  private pauseForFeedError(): void {
    this.feedFault = true;
    this.retry = null;
    this.closeFeed();
    this.store.update((s) => { s.connection = 'failed'; });
  }

  private handleAccountError(e: ApiError): boolean {
    if (e.status === 401) this.ended();
    else if (e.token === 'account_paused') this.inactive();
    else return false;
    return true;
  }

  /** A read failed: what the tab does next. */
  private readFailed(e: unknown, again: () => void): void {
    if (this.stopped) return;
    if (e instanceof Ended) return;
    if (e instanceof ApiError) {
      if (this.handleAccountError(e)) return;
      if (e.token === 'internal_error') return this.pauseForFeedError();
      if (!e.retryable && e.status !== 410) {
        this.store.update((s) => {
          s.connection = 'failed';
        });
        return;
      }
    }
    this.store.update((s) => {
      s.connection = s.loaded ? 'reconnecting' : 'connecting';
    });
    this.later(again);
  }

  // ---------- snapshot ----------

  private async get(path: string, op: string): Promise<Response2> {
    return call(this.api, path, { op, automatic: true, continuation: op === 'changes' ? this.continuation ?? undefined : undefined });
  }

  private async inboxPage(page: string | null): Promise<InboxPage> {
    const r = await this.get(page ? `/inbox?page=${encodeURIComponent(page)}` : '/inbox', 'inbox');
    const p = readInboxPage(r.body);
    if (!p) throw new ApiError(r.status, 'unknown', r.requestId, false, null, null);
    return p;
  }

  /**
   * Read the inbox and open the feed from its rev. A full baseline reads every
   * page, drops what no page holds, and reads the held conversations again
   * (after the cursor expired, spec section 5.1).
   */
  private async baseline(full: boolean, discovered?: Me): Promise<void> {
    if (this.stopped || this.baselining) return;
    this.baselining = true;
    this.nextPage = null;
    this.closeFeed();
    try {
      const me = discovered ?? (this.sharedMessages ? await this.readMe() : null);
      if (this.stopped) return;
      if (this.sharedMessages && !me) throw new NetworkError('me');
      if (me && me.sharedMessages !== this.sharedMessages) {
        this.sharedMessages = me.sharedMessages;
        this.retry = null;
        this.scopeGeneration++;
        this.cursor = 0;
        this.continuation = null;
        this.nextPage = null;
        this.entriesGeneration++;
        this.internalFaults.clear();
        if (this.store.state.loaded) {
          full = true;
          this.store.update((s) => {
            for (const [key, message] of s.messages) {
              if (!message.v2?.shared) continue;
              s.messages.delete(key);
              s.threads.delete(key);
              s.answers.delete(key);
              s.chatSends = s.chatSends.filter((send) => send.key !== key);
              this.answerWaiting.delete(key);
            }
            s.view = viewOf(s);
            s.morePages = false;
          });
        }
      }
      if (me) this.model.personId = me.personId;
      const first = await this.inboxPage(null);
      if (this.sharedMessages && !first.continuation) {
        throw new ApiError(200, 'unknown', null, false, null, null);
      }
      const pages = [first];
      if (full) {
        let next = first.next_page ?? null;
        while (next) {
          const p = await this.inboxPage(next);
          pages.push(p);
          next = p.next_page ?? null;
        }
      }
      if (this.stopped) return;
      const reloadThreads = new Map<string, boolean>();
      if (full) {
        for (const key of this.store.state.threads.keys()) {
          reloadThreads.set(key, this.entriesLoading.get(key)?.full ?? true);
        }
        this.entriesGeneration++;
        this.entriesLoading.clear();
        this.failedEntryReads.clear();
      }
      this.store.update((s) => {
        if (full) {
          const keep = new Set(pages.flatMap((p) => p.items.map((i) => keyOfItem(i))));
          for (const [key, m] of s.messages) {
            if (m.v2 && !keep.has(key)) {
              s.messages.delete(key);
              s.threads.delete(key);
            }
          }
        }
        for (const p of pages) for (const item of p.items) applyItem(s, this.model, item);
        if (full) {
          s.threads.clear();
          for (const key of reloadThreads.keys()) if (s.messages.has(key)) wantThread(s, key);
        }
        s.view = viewOf(s);
        s.loaded = true;
        s.chatAvailable = true;
        s.morePages = !full && first.next_page !== undefined;
      });
      this.nextPage = full ? null : (first.next_page ?? null);
      // Anything that changed between pages has a change after the first
      // page's rev, so the feed delivers it.
      this.continuation = this.sharedMessages ? first.continuation! : null;
      this.cursor = first.rev;
      if (full) {
        for (const [key, reloadFull] of reloadThreads) {
          if (this.store.state.messages.has(key)) void this.loadEntries(key, { full: reloadFull });
        }
      }
      this.loadReplyThreads();
      this.openFeed();
      if (!this.sharedMessages && !me && !this.store.state.fileLimits) void this.discoverLegacy();
    } catch (e) {
      this.readFailed(e, () => void this.baseline(full));
    } finally {
      this.baselining = false;
      this.upgradeIfReady();
    }
  }

  /** Legacy startup and reconnect do not depend on the discovery request. */
  private async discoverLegacy(): Promise<void> {
    if (this.discovering) return;
    this.discovering = true;
    try {
      const me = await this.readMe();
      if (!this.stopped && !this.sharedMessages && me?.sharedMessages) {
        this.pendingUpgrade = me;
        this.upgradeIfReady();
      }
    } finally {
      this.discovering = false;
    }
  }

  private upgradeIfReady(): void {
    if (this.stopped || this.baselining || !this.pendingUpgrade) return;
    const me = this.pendingUpgrade;
    this.pendingUpgrade = null;
    void this.baseline(true, me);
  }

  /** File limits for the chat's pre-check; 413 stays the authority. */
  private async readMe(): Promise<Me | null> {
    try {
      let response: Response2;
      try {
        response = await this.get('/me', 'me');
      } catch (e) {
        if (!this.sharedMessages || !(e instanceof ApiError) || e.token !== 'unsupported') throw e;
        // An upgraded server may refuse the old opt-in after losing eligibility.
        response = await call({ ...this.api, fetch: this.deps.fetch }, '/me', { op: 'me', automatic: true });
      }
      const me = readMe(response.body);
      if (!me) return null;
      this.acknowledgeRoute = (me.api?.version ?? '') >= SEEN_VERSION ? 'acknowledge' : 'seen';
      this.store.update((s) => {
        // The answer-screen limits the Server publishes; the web's own generous set otherwise.
        const ui1 = parseUi1Limits(me.answerUiLimits);
        s.choiceNotes = me.choiceNotes;
        s.messageFiles = me.messageFiles;
        s.ui1Selections = me.ui1Selections;
        s.progressDismissal = me.progressDismissal;
        s.personSeen = me.viewed;
        s.bulkProgressDismissal = me.bulkProgressDismissal;
        s.importanceFeedback = me.importanceFeedback;
        s.fileLimits = { inline: me.inlineBudget, cap: me.uploadCap, ...(ui1 ? { ui1 } : {}) };
      });
      this.meRead = true;
      for (const report of this.heldOpens.splice(0)) report();
      return me;
    } catch {
      return null;
    }
  }

  /** Load the next inbox page, if the Server has one. */
  async loadMore(): Promise<boolean> {
    if (this.paging) return this.paging;
    const page = this.nextPage;
    if (!page || this.stopped || this.baselining) return false;
    const generation = this.scopeGeneration;
    this.paging = (async () => {
      try {
        const p = await this.inboxPage(page);
        if (generation !== this.scopeGeneration || this.nextPage !== page) return false;
        this.nextPage = p.next_page ?? null;
        this.store.update((s) => {
          for (const item of p.items) applyItem(s, this.model, item);
          s.view = viewOf(s);
          s.morePages = this.nextPage !== null;
        });
        return this.nextPage !== page;
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) this.ended();
        if (e instanceof ApiError && e.status === 410 && this.sharedMessages && generation === this.scopeGeneration) void this.baseline(true);
        // Otherwise the next scroll or explicit retry asks again.
        return false;
      } finally {
        this.paging = null;
      }
    })();
    return this.paging;
  }

  /** Complete the paged snapshot for an exact FYI count and bulk action. */
  async loadAllPages(): Promise<void> {
    while (this.nextPage && !this.stopped && (await this.loadMore())) {
      // A failed page stops this pass. The user can retry from the FYI list.
    }
  }

  private async searchRead(path: string, op: string, signal: AbortSignal): Promise<Response2> {
    const generation = this.scopeGeneration;
    const current = () => !signal.aborted && !this.stopped && generation === this.scopeGeneration;
    if (!current()) throw new Ended();
    try {
      // A person can retry a search failure directly.
      const response = await call(this.api, path, { op, signal });
      if (!current()) throw new Ended();
      return response;
    } catch (error) {
      if (current() && error instanceof ApiError && error.status === 401) this.ended();
      throw error;
    }
  }

  async searchMessages(query: string, page: string | undefined, signal: AbortSignal): Promise<MessageSearchPage> {
    const params = new URLSearchParams({ q: query });
    if (page !== undefined) params.set('page', page);
    const response = await this.searchRead(`/search?${params}`, 'search', signal);
    const result = readSearchPage(response.body);
    if (!result) throw new ApiError(response.status, 'unknown', response.requestId, false, null, null);
    return { messages: result.items.map(item => toHeld(item, this.model.personId)), nextPage: result.next_page };
  }

  async openSearchResult(itemId: string, signal: AbortSignal): Promise<string> {
    const generation = this.scopeGeneration;
    const response = await this.searchRead(`/items/${seg(itemId)}`, 'item', signal);
    const item = readItemResponse(response.body);
    if (!item || item.item_id !== itemId || signal.aborted || this.stopped || generation !== this.scopeGeneration) throw new Ended();
    // Only a hit the person opens enters the normal item and conversation store.
    this.applyResources({ item });
    const key = keyOfItem(item);
    if (!this.store.state.messages.has(key)) throw new Ended();
    return key;
  }

  /**
   * Read an item's conversation, newest page first, then older pages. A reply
   * row needs only the newest page (`full: false`); opening the item reads it
   * whole.
   */
  private loadEntries(key: string, opts: { full?: boolean } = {}): Promise<void> {
    const full = opts.full ?? true;
    const held = this.entriesLoading.get(key);
    if (held && (held.full || !full)) return held.run;
    const itemId = itemIdOf(key);
    const generation = this.entriesGeneration;
    const run = (async () => {
      this.store.update((s) => wantThread(s, key));
      let before: string | null = null;
      for (let i = 0; i < (full ? ENTRY_PAGES : 1); i++) {
        const q: string = before ? `?before=${encodeURIComponent(before)}` : '';
        const r = await this.get(`/items/${seg(itemId)}/entries${q}`, 'entries');
        if (generation !== this.entriesGeneration) return;
        const page = readEntriesPage(r.body);
        if (!page) return;
        this.failedEntryReads.delete(key);
        this.store.update((s) => {
          // Only the newest page can hold a turn a pending send looks like.
          for (const e of page.entries) if (applyEntry(s, this.model, e) && before === null) markLookalike(s, key, e, this.model.personId);
          const held = s.threads.get(key);
          if (held && before === null && !held.entriesLoaded) s.threads.set(key, { ...held, entriesLoaded: true });
          s.view = viewOf(s);
        });
        if (!page.older || page.entries.length === 0) return;
        before = page.entries.reduce((a, b) => (b.position < a.position ? b : a)).entry_id;
      }
    })().catch((e) => {
      if (generation !== this.entriesGeneration) return;
      if (e instanceof ApiError && e.token === 'internal_error') {
        this.failedEntryReads.add(key);
        return;
      }
      this.entriesLoading.delete(key);
      if (e instanceof ApiError && e.status === 401) this.ended();
    });
    this.entriesLoading.set(key, { run, full });
    return run;
  }

  private async refreshItem(key: string): Promise<void> {
    const generation = this.scopeGeneration;
    try {
      const r = await this.get(`/items/${seg(itemIdOf(key))}`, 'item');
      if (generation !== this.scopeGeneration) return;
      const item = readItemResponse(r.body);
      if (item) this.applyResources({ item });
    } catch {
      // The feed brings the change anyway.
    }
  }

  /** Unread agent replies show as inbox rows with their text: read those conversations. */
  private loadReplyThreads(): void {
    for (const [key, m] of this.store.state.messages) {
      if ((m.v2?.unreadReplies ?? 0) > 0 && !this.entriesLoading.has(key)) void this.loadEntries(key, { full: false });
    }
  }

  private applyResources(w: Pick<WriteResult, 'item' | 'entry'> | null): void {
    if (!w) return;
    this.store.update((s) => {
      if (w.item) applyItem(s, this.model, w.item);
      if (w.entry && applyEntry(s, this.model, w.entry)) markLookalike(s, this.model.keyFor(w.entry.item_id), w.entry, this.model.personId);
      s.view = viewOf(s);
    });
  }

  // ---------- the change feed ----------

  private closeFeed(): void {
    const f = this.feed;
    this.feed = null;
    f?.close();
  }

  private feedUrl(): string {
    const params = new URLSearchParams({ after: String(this.cursor), api_version: API_VERSION });
    if (this.continuation) {
      params.set('features', 'shared_messages');
      params.set('continuation', this.continuation);
    }
    return withAccount(`${this.api.base}/changes?${params}`, this.deps.account);
  }

  private openFeed(): void {
    if (this.stopped || this.feedFault) return;
    this.closeFeed();
    const es = this.deps.eventSource(this.feedUrl());
    this.feed = es;
    this.watchLiveness(es);
    es.onopen = () => {
      if (es !== this.feed) return;
      if (this.store.state.importanceFeedback && this.store.state.connection === 'reconnecting') void this.readMe();
      this.heard = Date.now();
      this.attempt = 0;
      this.store.update((s) => {
        s.connection = 'connected';
        s.internalError = this.latestRequestError();
      });
      this.flushWaiting();
    };
    es.onerror = () => {
      if (es !== this.feed) return;
      if (es.readyState === 2) {
        // A fatal close: the browser will not reconnect, and hides why.
        this.log.record({ op: 'feed', status: null, token: 'unknown', requestId: null, closing: 'fatal' });
        this.feed = null;
        this.store.update((s) => {
          s.connection = 'reconnecting';
        });
        this.later(() => void this.recover());
        return;
      }
      // The browser reconnects by itself, with Last-Event-ID.
      this.log.record({ op: 'feed', status: null, token: 'network', requestId: null, closing: 'os_network' });
      this.store.update((s) => {
        s.connection = 'reconnecting';
      });
    };
    for (const kind of CHANGE_KINDS) {
      es.addEventListener(kind, (ev) => {
        if (es !== this.feed) return;
        this.heard = Date.now();
        const c = readChange(kind, ev.lastEventId, ev.data);
        if (c) this.applyChanges([c]);
      });
    }
    es.addEventListener('show', (ev) => {
      if (es !== this.feed) return;
      this.heard = Date.now();
      try {
        const show = readShow(JSON.parse(ev.data));
        if (show) this.focus?.receiveShow(show);
      } catch { /* An unreadable optional frame changes neither navigation nor cursor. */ }
    });
    // The heartbeat carries no id: it only shows the feed is alive.
    es.addEventListener('heartbeat', () => {
      if (es === this.feed) this.heard = Date.now();
    });
    es.addEventListener('closing', (ev) => {
      if (es !== this.feed) return;
      let reason = 'unknown';
      try {
        const o = parse(ev.data) as { reason?: unknown };
        if (typeof o?.reason === 'string') reason = o.reason;
      } catch {
        // An unreadable closing still ends the feed.
      }
      // A closing event has no id: it never moves the cursor. Native
      // EventSource hides response headers, including the Server Request-Id.
      if (reason === 'internal_error') {
        const details = { op: 'feed', status: null, token: reason, requestId: null };
        this.log.record(details);
        this.store.update((s) => { s.internalError = details; });
        return this.pauseForFeedError();
      }
      this.log.record({ op: 'feed', status: null, token: 'closing', requestId: null, closing: reason });
      this.closeFeed();
      // The sign-in ended, as a 401 says.
      if (reason === 'revoked') return this.ended();
      // The account is paused: what the tab holds stays readable.
      if (reason === 'account_paused') return this.inactive();
      this.store.update((s) => {
        s.connection = 'reconnecting';
      });
      // The cursor is past retention: read every inbox page and start again
      // from the first page's rev. This is the one case for a full re-read.
      if (reason === 'cursor_expired') return void this.baseline(true);
      // server_shutdown, storage_unavailable (and any other): reopen from the
      // cursor after a backoff; nothing is re-read.
      this.later(() => this.continuation ? void this.recover() : this.openFeed());
    });
  }

  private heard = 0;

  /**
   * The Server sends a heartbeat event at least every 25 s. A feed that says
   * nothing for the liveness window is dead even if the browser has not
   * noticed: it is closed and reopened from the cursor.
   */
  private watchLiveness(es: EventSourceLike): void {
    const window = this.deps.livenessMs ?? 60_000;
    this.heard = Date.now();
    const check = () => {
      if (es !== this.feed || this.stopped) return;
      const quiet = Date.now() - this.heard;
      if (quiet < window) return void this.timer(check, window - quiet);
      this.log.record({ op: 'feed', status: null, token: 'network', requestId: null, closing: 'silent' });
      this.store.update((s) => {
        s.connection = 'reconnecting';
      });
      if (this.continuation) {
        this.closeFeed();
        void this.recover();
      } else this.openFeed();
    };
    this.timer(check, window);
  }

  private applyChanges(changes: Change[]): void {
    const fresh = changes.filter((c) => c.rev > this.cursor);
    if (fresh.length === 0) return;
    this.cursor = fresh[fresh.length - 1].rev;
    this.store.update((s) => {
      for (const c of fresh) {
        if (c.kind === 'item') {
          const item = readItem(c.data);
          if (item) applyItem(s, this.model, item);
        } else if (c.kind === 'item_removed') {
          const id = (c.data as { item_id?: unknown } | null)?.item_id;
          if (typeof id === 'string') {
            applyRemoved(s, this.model, id, c.rev);
            // If the item comes back, its conversation is read afresh.
            const key = this.model.keyFor(id);
            if (key && !s.messages.has(key)) this.entriesLoading.delete(key);
          }
        } else if (c.kind === 'entry') {
          const e = readEntry(c.data);
          if (e && applyEntry(s, this.model, e)) markLookalike(s, this.model.keyFor(e.item_id), e, this.model.personId);
        }
        // counts and settings: nothing the web client draws.
      }
      s.view = viewOf(s);
    });
    this.loadReplyThreads();
  }

  /**
   * After the feed closed for good. EventSource hides the status, so ask with
   * fetch: the change batch from the cursor answers 401 when the sign-in
   * ended and 410 when the cursor expired (then the inbox is read again in
   * full). Otherwise its changes are applied and the feed reopens after them.
   */
  private async recover(): Promise<void> {
    if (this.stopped || this.feedFault || this.recovering || this.baselining) return;
    this.recovering = true;
    const generation = this.scopeGeneration;
    try {
      if (this.sharedMessages) {
        const me = await this.readMe();
        if (this.stopped) return;
        if (!me) {
          // The batch can still tell us if the browser session has ended.
          if (!this.continuation) return void this.baseline(true);
        } else if (!me.sharedMessages || !this.continuation) {
          return void this.baseline(true, me);
        }
      }
      const r = await this.get(`/changes?after=${this.cursor}`, 'changes');
      if (generation !== this.scopeGeneration || this.stopped) return;
      const b = r.body as { changes?: unknown; rev?: unknown } | null;
      const list = (Array.isArray(b?.changes) ? b!.changes : []).map(readBatchChange).filter((c): c is Change => c !== null);
      this.applyChanges(list);
      // The batch's rev is the position it is complete through, which can be
      // past its last change (rows with nothing to send): the cursor goes there.
      if (typeof b?.rev === 'number' && Number.isSafeInteger(b.rev) && b.rev > this.cursor) this.cursor = b.rev;
      this.openFeed();
    } catch (e) {
      if (generation !== this.scopeGeneration) return;
      if (e instanceof ApiError && e.status === 410) {
        this.recovering = false;
        return void this.baseline(true);
      }
      this.readFailed(e, () => void this.recover());
    } finally {
      this.recovering = false;
    }
  }

  private dismissWaiting = new Set<string>();

  private waitForFeed(waiting: Set<string>, id: string): void {
    waiting.add(id);
    if (this.store.state.connection === 'connected') this.timer(() => this.flushWaiting(), BACKOFF_MS[0]);
  }

  /** The feed is open again: resend what had no response. */
  private flushWaiting(): void {
    for (const key of [...this.dismissWaiting]) {
      this.dismissWaiting.delete(key);
      const a = this.store.state.dismissals.get(key);
      if (a?.state === 'failed' && a.resend) void this.sendDismissal(key, a.resend);
    }
    for (const op of [...this.chatWaiting]) {
      this.chatWaiting.delete(op);
      const c = this.store.state.chatSends.find((x) => x.op_id === op && x.state === 'sending');
      if (c) void this.sendReply(c);
    }
    for (const key of [...this.answerWaiting]) {
      this.answerWaiting.delete(key);
      const a = this.store.state.answers.get(key);
      // Nobody pressed again: exactly the same request, never a new answer.
      if (a?.state === 'failed' && a.reason === 'connection' && a.resend) void this.resendAnswer(key, a.resend);
    }
  }

  // ---------- writes ----------

  /**
   * Seen (viewed): the person looked at these items, at the revisions shown.
   * Agents are never told. One item is one write; several (Mark all seen) are
   * the displayed snapshot in one request, whose items arrive by the feed. A
   * repeat converges, so there is no Idempotency-Key; nothing is shown on
   * failure, and the next open or Mark all seen writes again.
   */
  async markSeen(ms: HeldMessage[]): Promise<void> {
    const s = this.store.state;
    if (!s.personSeen || !this.canWrite(s)) return;
    const rows = ms.filter((m) => m.v2 && !m.v2.shared && m.v2.viewed !== true)
      .map((m) => ({ item_id: m.v2!.item_id, request_revision: m.revision }));
    if (!rows.length) return;
    if (rows.length > 1) {
      await this.bulkRows('/items/seen', 'viewed', rows);
      return;
    }
    try {
      const r = await call(this.api, `/items/${seg(rows[0].item_id)}/seen`, {
        op: 'viewed', method: 'POST', automatic: true, json: { request_revision: rows[0].request_revision },
      });
      this.applyResources(readWriteResult(r.body));
    } catch (e) {
      if (e instanceof ApiError) this.handleAccountError(e);
    }
  }

  /**
   * A bulk write of a displayed snapshot. Per the contract: a lost response
   * resends the exact snapshot; after a valid response only the rows marked
   * `retryable` are sent again, unchanged. Items arrive by the feed. True when
   * nothing is left unconfirmed (stale and ineligible rows are settled by sync).
   */
  private async bulkRows(path: string, op: string, rows: { item_id: string; request_revision: number }[]): Promise<boolean> {
    let pending = rows;
    for (let attempt = 0; attempt < 2 && pending.length; attempt++) {
      try {
        const r = await call(this.api, path, { op, method: 'POST', json: { items: pending } });
        const results = (r.body as { results?: { outcome?: string }[] } | null)?.results;
        pending = Array.isArray(results) ? pending.filter((_, i) => results[i]?.outcome === 'retryable') : [];
      } catch (e) {
        if (e instanceof ApiError) this.handleAccountError(e);
        if (!(e instanceof NetworkError) && !(e instanceof ApiError && e.retryable)) return false;
      }
    }
    return pending.length === 0;
  }

  /** Clear completed: every given bar in one request where the Server takes it, else one by one. */
  async dismissProgressAll(ms: HeldMessage[]): Promise<boolean> {
    const s = this.store.state;
    if (!s.bulkProgressDismissal) {
      for (const m of ms) await this.dismissProgress(m);
      return true;
    }
    if (!s.progressDismissal || !this.canWrite(s)) return true;
    const rows = ms.filter((m) => m.v2 && isProgress(m.payload) && !m.v2.progressDismissed)
      .map((m) => ({ item_id: m.v2!.item_id, request_revision: m.revision }));
    if (!rows.length) return true;
    return this.bulkRows('/items/dismiss', 'dismiss', rows);
  }

  /** Dismissal has its own submission state: it never answers or marks Seen. */
  async dismissProgress(m: HeldMessage): Promise<void> {
    if (!m.v2 || !isProgress(m.payload) || !this.store.state.progressDismissal || !this.canWrite(this.store.state)) return;
    const key = keyOfItem({ sender: m.sender_id, item_id: m.v2.item_id });
    const prior = this.store.state.dismissals.get(key);
    if (prior?.state === 'sending') return;
    const w = prior?.state === 'failed' && prior.resend ? prior.resend : {
      type: 'v2' as const, op: 'dismiss', method: 'POST' as const,
      path: `/items/${seg(m.v2.item_id)}/dismiss`, body: { request_revision: m.revision }, key: newKey(),
    };
    await this.sendDismissal(key, w);
  }

  private sendDismissal(key: string, w: FrozenWrite): Promise<void> {
    this.store.update((s) => s.dismissals.set(key, { state: 'sending', resend: w }));
    return this.enqueue(key, async () => {
      try {
        const response = await this.write(w);
        this.applyResources(readWriteResult(response.body));
        this.store.update((s) => void s.dismissals.delete(key));
      } catch (e) {
        if (e instanceof Ended) return;
        if (!(e instanceof NetworkError) && !(e instanceof ApiError)) throw e;
        const stale = e instanceof ApiError && e.token === 'stale_request';
        this.store.update((s) => s.dismissals.set(key, {
          state: 'failed',
          reason: stale ? 'stale_revision' : e instanceof NetworkError ? 'connection' : e.token,
          ...(e instanceof NetworkError || (e instanceof ApiError && e.retryable) ? { resend: w } : {}),
        }));
        if (stale) await this.refreshItem(key);
        if (e instanceof NetworkError && !this.autoResent.has(w.key)) {
          this.autoResent.add(w.key);
          this.waitForFeed(this.dismissWaiting, key);
        }
      }
    });
  }

  /** Run writes for one item in order; different items run in parallel. */
  private enqueue(key: string, fn: () => Promise<void>): Promise<void> {
    const prev = this.queues.get(key) ?? Promise.resolve();
    const next = prev.then(fn, fn).catch(() => undefined);
    this.queues.set(key, next);
    void next.finally(() => {
      if (this.queues.get(key) === next) this.queues.delete(key);
    });
    return next;
  }

  /** Send a frozen write, resending after 503 as Retry-After says. */
  private async write(w: FrozenWrite, file?: { bytes: Blob; name: string }, chatKey?: string): Promise<Response2> {
    for (let busy = 0; ; busy++) {
      if (chatKey && !canReplyToChat(this.store.state.messages.get(chatKey))) {
        throw new ApiError(400, 'unsupported', null, false, null, null);
      }
      try {
        const generation = this.sharedMessages ? this.scopeGeneration : null;
        const response = await call(this.api, w.path, {
          op: w.op,
          method: w.method,
          automatic: (w.op === 'seen' && !w.explicit) || w.op === 'read_position',
          ...(file ? { bytes: file.bytes, fileName: file.name } : { json: w.body }),
          idempotencyKey: w.key,
        });
        if (generation !== null && generation !== this.scopeGeneration) throw new Ended();
        return response;
      } catch (e) {
        if (e instanceof ApiError && this.handleAccountError(e)) {
          if (e.status === 401) throw new Ended();
          throw e;
        }
        if (e instanceof ApiError && e.retryable && !e.quota && busy < BUSY_RESENDS) {
          await new Promise<void>((r) => this.timer(r, Math.min(e.retryAfterMs ?? 1000, 60_000)));
          continue;
        }
        throw e;
      }
    }
  }

  /** The person opened a message's own view. Recorded only; nothing is shown on failure. */
  reportOpened(m: HeldMessage, context: OpenContext): void {
    if (!this.meRead) {
      this.heldOpens.push(() => this.reportOpened(m, context));
      return;
    }
    if (!m.v2 || !this.store.state.importanceFeedback || this.stopped) return;
    // Silent: a failure raises no banner and holds nothing back from the next open.
    void call({ ...this.api, internalFaults: undefined, onInternalError: undefined }, `/items/${seg(m.v2.item_id)}/opened`, {
      op: 'opened', method: 'POST', json: { request_revision: m.revision, context },
    }).catch((e) => this.importanceFailed(e));
  }

  /** Not pressing, Buried, or `none` to undo. Nothing moves until the Server answers with the item. */
  async setImportance(m: HeldMessage, mark: 'not_pressing' | 'buried' | 'none', context: OpenContext): Promise<void> {
    if (!m.v2 || !this.store.state.importanceFeedback || !this.canWrite(this.store.state)) return;
    const key = keyOfItem({ sender: m.sender_id, item_id: m.v2.item_id });
    if (this.store.state.markWrites.get(key) === 'sending') return;
    const w: FrozenWrite = {
      type: 'v2', op: 'importance_mark', method: 'POST', path: `/items/${seg(m.v2.item_id)}/importance-mark`,
      // The route takes no Idempotency-Key: a repeated mark converges.
      body: { mark, request_revision: m.revision, context }, key: '',
    };
    const markNow = () => this.store.state.messages.get(key)?.v2?.importanceMark;
    const had = markNow();
    const set = (s: import('../state/store').State, state?: 'sending' | 'failed') => {
      s.markWrites = new Map(s.markWrites);
      if (state) s.markWrites.set(key, state);
      else s.markWrites.delete(key);
    };
    this.store.update((s) => set(s, 'sending'));
    await this.enqueue(key, async () => {
      try {
        const r = await this.write(w);
        this.applyResources(readWriteResult(r.body));
        this.store.update((s) => set(s));
      } catch (e) {
        if (e instanceof Ended) return;
        // A changed message is read again; the tap is not replayed.
        const stale = e instanceof ApiError && e.token === 'stale_request';
        if (stale) await this.refreshItem(key);
        // A lost answer whose mark has arrived anyway did not fail.
        this.store.update((s) => set(s, stale || markNow() !== had ? undefined : 'failed'));
        this.importanceFailed(e);
      }
    });
  }

  private importanceFailed(e: unknown): void {
    if (!(e instanceof ApiError)) return;
    if (this.handleAccountError(e)) return;
    // Switched off, the routes are unknown ones: ask again what is offered.
    if (e.status === 404) void this.readMe();
  }

  /** Read conversation history independently of a Seen write. */
  readConversation(m: HeldMessage): void {
    if (!m.v2 || this.stopped) return;
    void this.loadEntries(keyOfItem({ sender: m.sender_id, item_id: m.v2.item_id }));
  }

  /** Answer with a choice, typed text, a custom form's result, each question of a grouped request, or Seen. */
  async answer(
    m: HeldMessage,
    value: Json,
    label: string | null,
    opts: { seen?: boolean; control: string; text?: string; note?: string; fileIds?: string[]; files?: ChatSend['files']; draft?: unknown; groups?: GroupAnswer[] } = { control: 'choice' },
  ): Promise<void> {
    const body: Record<string, unknown> = { request_revision: m.revision };
    // The Seen action's id is `seen` (state/message seenValue).
    if (opts.seen) body.choice = 'seen';
    // A grouped request: one answer per question, sent alone.
    else if (opts.groups) body.groups = opts.groups;
    else if (opts.control === 'form') {
      body.result = value;
      // Only a Server that takes selections gets them; older ones refuse the member.
      const doc = ui1Doc(m);
      if (this.store.state.ui1Selections && doc && opts.draft) body.selections = selectionsOf(doc, opts.draft as Draft);
    }
    else if (opts.text !== undefined) body.comment = opts.text;
    else {
      body.choice = opts.control;
      if (this.store.state.choiceNotes && opts.note?.trim()) body.comment = opts.note.trim();
    }
    if (opts.fileIds?.length) body.file_ids = opts.fileIds;
    for (const file of opts.files ?? []) { const staged = this.stagedFiles.get(file.id); if (staged) staged.used = true; }
    await this.sendAnswer(m, body, { label, seen: opts.seen ?? false, noComment: false, control: opts.control, text: opts.text, note: opts.note?.trim(), draft: opts.draft, files: opts.files });
  }

  /** Seen on this message, as it is now, is its answer and ends it. */
  private seenIsAnswer(m: HeldMessage): boolean {
    return !m.terminal && answerForm(m.payload).kind === 'seen' && !seenKeepsOpen(m);
  }

  async markFyiSeen(m: HeldMessage): Promise<void> {
    if (!m.v2 || !this.canWrite(this.store.state)) return;
    const key = keyOfItem({ sender: m.sender_id, item_id: m.v2.item_id });
    const current = this.store.state.messages.get(key);
    const pending = this.store.state.answers.get(key);
    if (!current?.v2 || current.revision !== m.revision || pending?.state === 'sending') return;
    // It may have ended since it was listed, while others were being marked.
    if (current.terminal || fyiSeen(current)) return;
    if (pending?.seen && pending.state === 'failed' && pending.resend) {
      await this.retryHeld(key, pending.resend);
      return;
    }
    if (this.seenIsAnswer(current)) {
      await this.answer(current, null, null, { seen: true, control: 'seen' });
      return;
    }
    const w: FrozenWrite = {
      type: 'v2', op: 'seen', method: 'POST', path: `/items/${seg(current.v2.item_id)}/${this.acknowledgeRoute}`,
      body: current.v2.shared ? { request_revision: current.revision } : {}, key: newKey(), explicit: true,
    };
    this.store.update((s) => {
      s.answers.set(key, { state: 'sending', label: null, seen: true, noComment: false, control: 'seen', resend: w });
    });
    await this.resendAnswer(key, w);
  }

  async noComment(m: HeldMessage): Promise<void> {
    await this.sendAnswer(m, { request_revision: m.revision }, { label: null, seen: false, noComment: true, control: 'no_comment' });
  }

  private async sendAnswer(
    m: HeldMessage,
    body: Record<string, unknown>,
    what: { label: string | null; seen: boolean; noComment: boolean; control: string; text?: string; note?: string; draft?: unknown; files?: ChatSend['files'] },
  ): Promise<void> {
    if (!m.v2 || m.v2.shared?.can_answer === false) return;
    const key = keyOfItem({ sender: m.sender_id, item_id: m.v2.item_id });
    const w: FrozenWrite = { type: 'v2', op: 'answer', method: 'POST', path: `/items/${seg(m.v2.item_id)}/answer`, body, key: newKey() };
    this.store.update((s) => {
      s.answers.set(key, { state: 'sending', ...what, resend: w, operationKey: w.key, requestRevision: m.revision });
    });
    await this.resendAnswer(key, w);
  }

  /** Edit a failed answer: its frozen request is dropped; the next send is a new answer with a new key. */
  editFailedAnswer(key: string): void {
    if (this.store.state.answers.get(key)?.state !== 'failed') return;
    this.store.update((s) => {
      s.answers.delete(key);
    });
  }

  /** Retry a failed answer: the same request and key, so it can never apply twice. */
  retryAnswer(key: string): void | Promise<void> {
    const a = this.store.state.answers.get(key);
    if (a?.state === 'failed' && a.resend) return this.retryHeld(key, a.resend);
  }

  /** A failed Seen that was not an answer becomes one if the Progress has finished since. */
  private retryHeld(key: string, w: FrozenWrite): Promise<void> {
    const m = this.store.state.messages.get(key);
    if (w.op === 'seen' && m && this.seenIsAnswer(m)) return this.answer(m, null, null, { seen: true, control: 'seen' });
    return this.resendAnswer(key, w);
  }

  /** An accepted custom form answer is kept in this browser, so the answered
   * card can show what was picked after a reload or in another tab. */
  private keepFormSubmission(key: string, w: FrozenWrite): void {
    const a = this.store.state.answers.get(key);
    const m = this.store.state.messages.get(key);
    if (w.op !== 'answer' || a?.resend !== w || a.control !== 'form' || !a.draft || !m) return;
    const doc = ui1Doc(m);
    const revision = (w.body as { request_revision?: unknown }).request_revision;
    if (!doc || typeof revision !== 'number') return;
    keepSubmission(m.message_id, revision, doc, a.draft as Draft, this.deps.account);
  }

  /** Update an answer's state, unless it was edited into a new answer meanwhile. */
  private setAnswer(key: string, patch: Partial<LocalAnswer>, w: FrozenWrite): void {
    this.store.update((s) => {
      const a = s.answers.get(key);
      if (a && a.resend === w) s.answers.set(key, { ...a, ...patch });
    });
  }

  private resendAnswer(key: string, w: FrozenWrite): Promise<void> {
    this.setAnswer(key, { state: 'sending', reason: undefined }, w);
    return this.enqueue(key, async () => {
      if (this.store.state.answers.get(key)?.resend !== w) return; // edited meanwhile
      try {
        const r = await this.write(w);
        // A replayed response is the original's: the answer went through.
        this.applyResources(readWriteResult(r.body));
        // Progress keeps its Seen on the item, which the agent may change again.
        const m = this.store.state.messages.get(key);
        if (w.op === 'seen' && m && (m.v2?.shared?.answer_policy === null || isProgress(m.payload))) this.store.update((s) => void (s.answers.get(key)?.resend === w && s.answers.delete(key)));
        else {
          this.keepFormSubmission(key, w);
          this.setAnswer(key, { state: 'accepted', resend: undefined }, w);
        }
      } catch (e) {
        if (e instanceof Ended) return;
        if (e instanceof NetworkError) {
          // Unknown outcome: shown as failed with Retry, and resent once with
          // the same key when the feed is open again.
          this.setAnswer(key, { state: 'failed', reason: 'connection' }, w);
          if (!this.autoResent.has(w.key)) {
            this.autoResent.add(w.key);
            this.waitForFeed(this.answerWaiting, key);
          }
          return;
        }
        if (!(e instanceof ApiError)) throw e;
        const refused: Record<string, string> = { stale_request: 'stale_revision', already_answered: 'closed', already_retracted: 'retracted' };
        if (refused[e.token]) {
          // Not something Retry fixes: show it on the item and read the item again.
          this.setAnswer(key, { state: 'refused', reason: refused[e.token], resend: undefined }, w);
          void this.refreshItem(key);
          return;
        }
        if (e.token === 'account_paused') {
          this.setAnswer(key, { state: 'inactive', reason: 'inactive_account', resend: undefined }, w);
          return;
        }
        if (e.token === 'idempotency_conflict') {
          // A client defect: recorded, and never resent under a new key.
          this.setAnswer(key, { state: 'failed', reason: e.token, resend: undefined }, w);
          return;
        }
        this.setAnswer(key, { state: 'failed', reason: e.token }, w);
      }
    });
  }

  // ---------- chat ----------

  /** Stage bytes using the same upload protocol for answers and Chat. */
  stageFile(file: Blob, name: string, key: string, chatKey?: string): Promise<string> {
    const held = this.stagedFiles.get(key);
    if (held) return held.promise;
    const entry: { promise: Promise<string>; handle?: string; used: boolean; discarded: boolean } = {
      promise: Promise.resolve(''), used: !!chatKey, discarded: false,
    };
    entry.promise = this.uploadFile(file, name, key, chatKey).then(handle => {
      entry.handle = handle;
      if (entry.discarded) this.discardUpload(handle);
      return handle;
    }).catch(error => { this.stagedFiles.delete(key); throw error; });
    this.stagedFiles.set(key, entry);
    return entry.promise;
  }

  /** Removing a pending file also discards its handle if the upload finishes later. */
  discardFile(key: string): void {
    const staged = this.stagedFiles.get(key);
    if (!staged || staged.discarded) return;
    staged.discarded = true;
    if (staged.handle) this.discardUpload(staged.handle);
  }

  private async uploadFile(file: Blob, name: string, key: string, chatKey?: string): Promise<string> {
    const up: FrozenWrite = { type: 'v2', op: 'file', method: 'POST', path: '/files', body: null, key };
    const r = await this.write(up, { bytes: file, name }, chatKey);
    const created = readFileCreated(r.body);
    if (!created) throw new ApiError(r.status, 'unknown', r.requestId, false, null, null);
    return created.file_id;
  }

  /** Send a chat reply. Files go up first with POST /v2/files, then the reply names them. */
  async chat(m: HeldMessage, text: string, files: ChatSend['files']): Promise<void> {
    if (!m.v2) return;
    const key = keyOfItem({ sender: m.sender_id, item_id: m.v2.item_id });
    if (!canStartChatSend(this.store.state.messages.get(key))) return;
    const send: ChatSend = { op_id: newKey(), key, revision: m.revision, text, files, state: 'sending' };
    for (const file of files) { const staged = this.stagedFiles.get(file.id); if (staged) staged.used = true; }
    this.chatFiles.set(send.op_id, { keys: new Map(files.map((f) => [f.id, f.staged ? f.id : newKey()])), ids: new Map() });
    this.store.update((s) => {
      s.chatSends.push(send);
      wantThread(s, key);
    });
    await this.sendReply(send);
  }

  retryChat(opId: string): void {
    const c = this.store.state.chatSends.find((x) => x.op_id === opId);
    if (c?.state !== 'failed' || !canStartChatSend(this.store.state.messages.get(c.key))) return;
    this.updateSend(opId, { state: 'sending', reason: undefined, quota: undefined });
    void this.sendReply({ ...c, state: 'sending' });
  }

  private discardUpload(handle: string): void {
    // Cleanup is best effort, including 409 already_closed if a send landed.
    void call(this.api, `/files/${seg(handle)}`, { method: 'DELETE', op: 'discard_file', idempotencyKey: newKey() })
      .catch(() => undefined);
  }

  discardChat(opId: string): void {
    const files = this.chatFiles.get(opId);
    this.chatFiles.delete(opId);
    for (const handle of files?.ids.values() ?? []) this.discardUpload(handle);
    this.chatWaiting.delete(opId);
    this.store.update((s) => {
      s.chatSends = s.chatSends.filter((x) => x.op_id !== opId);
    });
  }

  removeChatFile(opId: string, fileId: string): void {
    const send = this.store.state.chatSends.find((c) => c.op_id === opId && c.state === 'failed');
    if (!send || !send.files.some((f) => f.id === fileId)) return;
    const remaining = send.files.filter((f) => f.id !== fileId);
    // Later files move down, and the text's references with them.
    const text = this.store.state.messageFiles && this.deps.config.flags.inlineFiles
      ? removeRefs(send.text, send.files.findIndex((f) => f.id === fileId) + 1) : send.text;
    if (remaining.length === 0 && text.trim() === '') {
      this.discardChat(opId);
      return;
    }
    const files = this.chatFiles.get(opId);
    const handle = files?.ids.get(fileId);
    files?.ids.delete(fileId);
    files?.keys.delete(fileId);
    if (handle) this.discardUpload(handle);
    this.chatFiles.delete(opId);
    this.chatWaiting.delete(opId);
    // Changing the reply body creates a new intent. Retain the other uploads.
    const replacement = newKey();
    if (files) this.chatFiles.set(replacement, files);
    this.updateSend(opId, { op_id: replacement, text, files: remaining, lookalike: undefined });
  }

  private updateSend(opId: string, patch: Partial<ChatSend>): void {
    this.store.update((s) => {
      s.chatSends = s.chatSends.map((c) => (c.op_id === opId ? { ...c, ...patch } : c));
    });
  }

  private sendReply(send: ChatSend): Promise<void> {
    const itemId = itemIdOf(send.key);
    return this.enqueue(send.key, async () => {
      if (!this.store.state.chatSends.some((c) => c.op_id === send.op_id)) return; // discarded
      const files = this.chatFiles.get(send.op_id) ?? { keys: new Map<string, string>(), ids: new Map<string, string>() };
      this.chatFiles.set(send.op_id, files);
      try {
        for (const f of send.files) {
          if (files.ids.has(f.id)) continue;
          let k = files.keys.get(f.id);
          if (!k) files.keys.set(f.id, (k = f.staged ? f.id : newKey()));
          const handle = f.file_id ?? await this.stageFile(f.file, f.name, k, send.key);
          if (!this.chatFiles.has(send.op_id)) {
            this.discardUpload(handle);
            return;
          }
          files.ids.set(f.id, handle);
        }
        const body: Record<string, unknown> = { text: send.text };
        if (send.files.length > 0) body.file_ids = send.files.map((f) => files.ids.get(f.id)!);
        const w: FrozenWrite = { type: 'v2', op: 'reply', method: 'POST', path: `/items/${seg(itemId)}/replies`, body, key: send.op_id };
        const r = await this.write(w, undefined, send.key);
        this.chatFiles.delete(send.op_id);
        this.store.update((s) => {
          s.chatSends = s.chatSends.filter((c) => c.op_id !== send.op_id);
        });
        this.applyResources(readWriteResult(r.body));
      } catch (e) {
        if (e instanceof Ended) return;
        if (e instanceof NetworkError) {
          // Still sending: resent with the same keys once the feed is back.
          this.waitForFeed(this.chatWaiting, send.op_id);
          return;
        }
        if (!(e instanceof ApiError)) throw e;
        if (e.token === 'unsupported') {
          // The item has no conversation: not possible, and never retried.
          this.updateSend(send.op_id, { state: 'closed', reason: 'unsupported', lookalike: undefined });
          return;
        }
        if (e.token === 'already_closed') {
          // The Server's clock closed Chat: show it closed, not a retryable failure.
          this.store.update((s) => {
            const m = s.messages.get(send.key);
            if (m?.v2) s.messages.set(send.key, { ...m, v2: { ...m.v2, chatClosed: true } });
          });
          this.updateSend(send.op_id, { state: 'closed', reason: 'already_closed', lookalike: undefined });
          return;
        }
        const reason = e.token === 'payload_too_large' ? 'upload_cap_exceeded' : e.token === 'account_paused' ? 'inactive_account' : e.token;
        this.updateSend(send.op_id, { state: 'failed', reason, quota: e.quota, lookalike: undefined });
      }
    });
  }

  /** Advance the chat read position to this agent reply (by its position). */
  markRead(key: string, position: number): void {
    const m = this.store.state.messages.get(key);
    const t = this.store.state.threads.get(key);
    if (!m?.v2 || !t || this.stopped) return;
    const turn = t.turns.find((x) => x.seq === position && x.kind === 'reply');
    if (!turn) return;
    const read = m.v2.readPosition ? t.turns.find((x) => x.id === m.v2!.readPosition)?.seq : undefined;
    if (m.v2.readPosition === turn.id || (typeof read === 'number' && read >= position)) return;
    const id = `${key}\u0000${turn.id}`;
    if (this.readsInFlight.has(id)) return;
    this.readsInFlight.add(id);
    const w: FrozenWrite = {
      type: 'v2',
      op: 'read_position',
      method: 'PUT',
      path: `/items/${seg(m.v2.item_id)}/read-position`,
      body: { entry_id: turn.id },
      key: newKey(),
    };
    void this.enqueue(key, async () => {
      try {
        const r = await this.write(w);
        this.applyResources(readWriteResult(r.body));
      } catch {
        // Read again the next time the reply is on screen.
      } finally {
        this.readsInFlight.delete(id);
      }
    });
  }
}
